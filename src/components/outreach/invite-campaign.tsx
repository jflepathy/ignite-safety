'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { formatDate } from '@/lib/format-date';
import { anyE164, bookingUrl, inviteText } from '@/lib/outreach-messages';

type Invite = {
  id: string;
  token: string;
  clientName: string;
  customerId: string | null;
  phone: string | null;
  email: string | null;
  extinguishers: number;
  emailSentAt: string | null;
  smsSentAt: string | null;
  whatsappSentAt: string | null;
  openedAt: string | null;
  bookedAt: string | null;
  lastError: string | null;
  review: string | null;
  hasMobile: boolean;
  hasEmail: boolean;
  workOrder: { id: string; woNumber: string; scheduledDate: string | null; serviceType: string } | null;
};
type Data = { company: { name: string; phone: string | null }; smsGateway: boolean; emailReady: boolean; invites: Invite[] };

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * Outreach > Servicing batches > a month: invite that month's clients to book
 * their servicing online (email in bulk, SMS through the phone gateway, or
 * one-tap WhatsApp / email links), and follow who opened and booked.
 */
export default function InviteCampaign({ month0, eligible }: { month0: number; eligible: number }) {
  const now = new Date();
  const defaultYear = month0 >= now.getMonth() ? now.getFullYear() : now.getFullYear() + 1;
  const [year, setYear] = useState(defaultYear);
  const campaign = `${year}-${String(month0 + 1).padStart(2, '0')}`;
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [filter, setFilter] = useState<'all' | 'todo' | 'booked'>('all');

  useEffect(() => setYear(defaultYear), [month0, defaultYear]);

  // Every time a month is opened the list is synced with who is actually due:
  // new clients added, clients already serviced this cycle taken out (if no
  // message was sent yet), unclear ones flagged for you to check.
  const [sync, setSync] = useState<{ alreadyServiced: number; toCheck: number; removed: number } | null>(null);
  const load = useCallback(async () => {
    const r = await fetch('/api/outreach/invites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ campaign }) });
    if (r.ok) setSync(await r.json());
    const res = await fetch(`/api/outreach/invites?campaign=${campaign}`);
    if (res.ok) setData(await res.json());
  }, [campaign]);
  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  async function create() {
    setBusy('create');
    setMsg('');
    await load();
    setBusy('');
  }

  async function answer(inv: Invite, review: 'keep' | 'remove') {
    await fetch(`/api/outreach/invites/${inv.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ review }) });
    const res = await fetch(`/api/outreach/invites?campaign=${campaign}`);
    if (res.ok) setData(await res.json());
  }

  async function send(channel: 'email' | 'sms') {
    setBusy(channel);
    setMsg('');
    let total = 0;
    try {
      for (let round = 0; round < 40; round++) {
        const res = await fetch('/api/outreach/invites/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ campaign, channel }),
        });
        const b = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(b.error || 'Sending failed');
        total += b.sent;
        setMsg(`${channel === 'email' ? 'Emails' : 'SMS'} sent: ${total}…`);
        if (b.failed && !b.sent) throw new Error(b.error || 'Sending failed');
        if (!b.remaining || !b.sent) break;
      }
      setMsg(`${channel === 'email' ? 'Emails' : 'SMS'} sent: ${total}.${channel === 'sms' ? ' Your phone sends them one by one with the delay set in the SMS Gate app.' : ''}`);
    } catch (e: any) {
      setMsg(`${total ? `${total} sent, then: ` : ''}${e.message}`);
    } finally {
      setBusy('');
      load();
    }
  }

  async function oneTap(inv: Invite, via: 'whatsapp' | 'email') {
    if (!data) return;
    const link = bookingUrl(inv.token, window.location.origin);
    if (via === 'whatsapp') {
      const num = anyE164(inv.phone);
      const text = inviteText(inv.clientName, link, data.company.name, data.company.phone, inv.customerId ? 'customer' : 'prospect');
      window.open(`https://wa.me/${num ? num.slice(1) : ''}?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
    } else {
      // Same as "Draft in Outlook" on invoices: the ready email goes into the mailbox's Drafts folder.
      setBusy(`draft:${inv.id}`);
      try {
        const res = await fetch(`/api/outreach/invites/${inv.id}/draft`, { method: 'POST' });
        const b = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(b.error || 'Could not create the draft.');
        setMsg(`Email for ${inv.clientName} saved in Outlook › ${b.folder}${b.to ? ` (to ${b.to})` : ' — no email on file, add the recipient in Outlook'}. Open it and press Send.`);
      } catch (e: any) {
        setMsg(e.message);
      } finally {
        setBusy('');
      }
      load();
      return;
    }
    await fetch(`/api/outreach/invites/${inv.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sent: via }) });
    load();
  }

  /** Draft the invite email in Outlook for every client with an email address not drafted yet. */
  async function draftAll() {
    setBusy('email');
    setMsg('');
    const todo = inv.filter((i) => i.hasEmail && !i.emailSentAt && !i.bookedAt && !i.review);
    let done = 0;
    try {
      for (const i of todo) {
        const res = await fetch(`/api/outreach/invites/${i.id}/draft`, { method: 'POST' });
        const b = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(b.error || 'Could not create the draft.');
        done++;
        setMsg(`Drafts saved: ${done} of ${todo.length}…`);
      }
      setMsg(`${done} email${done === 1 ? '' : 's'} saved in your Outlook Drafts. Open Drafts in Outlook, check them and press Send.`);
    } catch (e: any) {
      setMsg(`${done ? `${done} saved, then: ` : ''}${e.message}`);
    } finally {
      setBusy('');
      load();
    }
  }

  async function remove(inv: Invite) {
    await fetch(`/api/outreach/invites/${inv.id}`, { method: 'DELETE' });
    load();
  }

  const inv = data?.invites ?? [];
  const toEmail = inv.filter((i) => i.hasEmail && !i.emailSentAt && !i.bookedAt && !i.review).length;
  const toSms = inv.filter((i) => i.hasMobile && !i.smsSentAt && !i.bookedAt && !i.review).length;
  const toCheck = inv.filter((i) => i.review && !i.bookedAt).length;
  const stat = (label: string, n: number) => (
    <div className="rounded-lg bg-slate-50 px-3 py-2 text-center">
      <div className="text-lg font-semibold text-ink-900">{n}</div>
      <div className="text-[11px] uppercase text-slate-500">{label}</div>
    </div>
  );
  const shown = inv.filter((i) => (filter === 'booked' ? !!i.bookedAt : filter === 'todo' ? !i.bookedAt : true));

  return (
    <div className="card space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold text-ink-900">
            Booking invites for{' '}
            <select className="input inline-block h-8 w-auto py-0" value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {[defaultYear, defaultYear + 1].map((y) => (
                <option key={y} value={y}>
                  {MONTHS[month0]} {y}
                </option>
              ))}
            </select>
          </h3>
          <p className="text-xs text-slate-500">
            Clients whose {MONTHS[month0]} servicing is due (not already done this cycle) get a link to book it. Bookings go straight into Work Orders as “Client booked”.
          </p>
        </div>
        <button className="btn-secondary" disabled={!!busy} onClick={create}>
          {busy === 'create' ? 'Refreshing…' : 'Refresh list'}
        </button>
      </div>
      {!data && <p className="text-sm text-slate-400">Checking who is due…</p>}
      {sync && (sync.alreadyServiced > 0 || toCheck > 0) && (
        <p className="text-xs text-slate-500">
          {sync.alreadyServiced > 0 && `${sync.alreadyServiced} client${sync.alreadyServiced === 1 ? ' was' : 's were'} already serviced this cycle and left out. `}
          {toCheck > 0 && <span className="font-medium text-amber-700">{toCheck} need your check (marked below) before they get a message.</span>}
        </p>
      )}

      {inv.length > 0 && (
        <>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-7">
            {stat('Invited', inv.length)}
            {stat('Email', inv.filter((i) => i.emailSentAt).length)}
            {stat('SMS', inv.filter((i) => i.smsSentAt).length)}
            {stat('WhatsApp', inv.filter((i) => i.whatsappSentAt).length)}
            {stat('Opened', inv.filter((i) => i.openedAt).length)}
            {stat('Booked', inv.filter((i) => i.bookedAt).length)}
            {stat('No contact', inv.filter((i) => !i.hasEmail && !i.phone).length)}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-primary" disabled={!!busy || !toEmail} onClick={draftAll} title="Saves a ready email for each client with an email address in your Outlook Drafts">
              {busy === 'email' ? 'Saving drafts…' : `Draft emails for ${toEmail} client${toEmail === 1 ? '' : 's'}`}
            </button>
            <button
              className="btn-primary"
              disabled={!!busy || !toSms || !data?.smsGateway}
              title={data?.smsGateway ? undefined : 'Set up the SMS Gate app on your Android phone first; until then use the WhatsApp / Email buttons per client.'}
              onClick={() => send('sms')}
            >
              {busy === 'sms' ? 'Sending…' : `SMS ${toSms} client${toSms === 1 ? '' : 's'} from my phone`}
            </button>
            {!data?.smsGateway && <span className="text-xs text-slate-400">Bulk SMS needs the SMS Gate phone app; use the per-client buttons meanwhile.</span>}
            <span className="ml-auto flex gap-1">
              {(['all', 'todo', 'booked'] as const).map((k) => (
                <button
                  key={k}
                  onClick={() => setFilter(k)}
                  className={`rounded-full border px-3 py-1 text-xs ${filter === k ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-600'}`}
                >
                  {k === 'all' ? 'All' : k === 'todo' ? 'Not booked' : 'Booked'}
                </button>
              ))}
            </span>
          </div>
        </>
      )}
      {msg && <p className="text-sm text-slate-600">{msg}</p>}

      {inv.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs uppercase text-slate-500">
                <th className="px-3 py-2">Client</th>
                <th className="px-3 py-2">Contact</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-right">Send</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((i) => (
                <tr key={i.id} className="border-b border-slate-50 align-top">
                  <td className="px-3 py-2">
                    <div className="font-medium text-ink-900">{i.clientName}</div>
                    <div className="text-xs text-slate-400">
                      {i.extinguishers} F/Ext last time{!i.customerId && ' · prospect'}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-500">
                    <div>{i.phone ?? '—'}</div>
                    <div>{i.email ?? ''}</div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {i.bookedAt && i.workOrder ? (
                        <Link href={`/work-orders/${i.workOrder.id}`} className="badge bg-emerald-100 text-emerald-700 hover:underline">
                          Booked {i.workOrder.woNumber} · {i.workOrder.scheduledDate ? formatDate(i.workOrder.scheduledDate) : ''}
                        </Link>
                      ) : (
                        <>
                          {i.emailSentAt && <span className="badge bg-sky-100 text-sky-700">Email drafted</span>}
                          {i.smsSentAt && <span className="badge bg-sky-100 text-sky-700">SMS</span>}
                          {i.whatsappSentAt && <span className="badge bg-sky-100 text-sky-700">WhatsApp</span>}
                          {i.openedAt && <span className="badge bg-amber-100 text-amber-700">Opened</span>}
                          {!i.emailSentAt && !i.smsSentAt && !i.whatsappSentAt && <span className="badge bg-slate-100 text-slate-500">Not sent</span>}
                        </>
                      )}
                    </div>
                    {i.lastError && !i.bookedAt && <div className="mt-1 text-xs text-red-600">{i.lastError}</div>}
                    {i.review && !i.bookedAt && (
                      <div className="mt-1 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
                        <p>{i.review}</p>
                        <div className="mt-1 flex gap-2">
                          <button className="font-medium text-emerald-700 hover:underline" onClick={() => answer(i, 'keep')}>
                            Still due: keep
                          </button>
                          <button className="font-medium text-red-600 hover:underline" onClick={() => answer(i, 'remove')}>
                            Already done: remove
                          </button>
                        </div>
                      </div>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    {!i.bookedAt && (
                      <span className="inline-flex gap-1">
                        <button className="btn-secondary h-8 px-2 py-0 text-xs" disabled={!!i.review} onClick={() => oneTap(i, 'whatsapp')}>
                          WhatsApp
                        </button>
                        <button
                          className="btn-secondary h-8 px-2 py-0 text-xs"
                          disabled={!!busy || !!i.review}
                          onClick={() => oneTap(i, 'email')}
                          title={i.email ? `Saves a ready email to ${i.email} in your Outlook Drafts` : 'No email on file: the draft is saved without a recipient; add it in Outlook'}
                        >
                          {busy === `draft:${i.id}` ? 'Saving…' : 'Email'}
                        </button>
                        <button
                          className="btn-secondary h-8 px-2 py-0 text-xs"
                          onClick={() => navigator.clipboard?.writeText(bookingUrl(i.token, window.location.origin))}
                          title="Copy the booking link"
                        >
                          Link
                        </button>
                        <button className="h-8 px-1 text-xs text-slate-400 hover:text-red-600" title="Remove from this campaign" onClick={() => remove(i)}>
                          ✕
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
