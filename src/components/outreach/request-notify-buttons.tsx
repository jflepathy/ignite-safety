'use client';

import { useState } from 'react';
import { anyE164, bookingUrl, inviteText } from '@/lib/outreach-messages';

type Inv = { id: string; token: string; clientName: string; phone: string | null; email: string | null; company: { name: string; phone: string | null } };

/** WhatsApp / Email (Outlook draft) / Link buttons for a servicing request's client, same as Outreach. */
export default function RequestNotifyButtons({ requestId }: { requestId: string }) {
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function invite(): Promise<Inv> {
    const r = await fetch(`/api/service-requests/${requestId}/invite`, { method: 'POST' });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(b.error || 'Could not prepare the booking link.');
    return b;
  }
  const mark = (id: string, sent: 'whatsapp') =>
    fetch(`/api/outreach/invites/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sent }) });

  async function whatsapp() {
    const tab = window.open('about:blank', '_blank');
    setBusy('wa');
    try {
      const i = await invite();
      const num = anyE164(i.phone);
      const text = inviteText(i.clientName, bookingUrl(i.token, window.location.origin), i.company.name, i.company.phone, 'customer');
      const url = `https://wa.me/${num ? num.slice(1) : ''}?text=${encodeURIComponent(text)}`;
      if (tab) tab.location.href = url;
      else window.open(url, '_blank');
      await mark(i.id, 'whatsapp');
    } catch (e: any) {
      tab?.close();
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy('');
    }
  }
  async function email() {
    setBusy('email');
    setMsg(null);
    try {
      const i = await invite();
      const r = await fetch(`/api/outreach/invites/${i.id}/draft`, { method: 'POST' });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error || 'Could not create the draft.');
      setMsg({ ok: true, text: `Email for ${i.clientName} saved in Outlook › ${b.folder}${b.to ? ` (to ${b.to})` : ' (no email on file: add the recipient)'}.` });
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy('');
    }
  }
  async function link() {
    setBusy('link');
    try {
      const i = await invite();
      await navigator.clipboard?.writeText(bookingUrl(i.token, window.location.origin));
      setMsg({ ok: true, text: 'Booking link copied.' });
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy('');
    }
  }

  const b = 'btn-secondary h-8 px-2 py-0 text-xs';
  return (
    <span className="inline-flex gap-1">
      <button type="button" className={b} disabled={!!busy} onClick={whatsapp}>
        WhatsApp
      </button>
      <button type="button" className={b} disabled={!!busy} onClick={email}>
        {busy === 'email' ? 'Saving…' : 'Email'}
      </button>
      <button type="button" className={b} disabled={!!busy} onClick={link} title="Copy the booking link">
        Link
      </button>
      {msg && (
        <span
          role="status"
          onClick={() => setMsg(null)}
          className={`fixed bottom-4 right-4 z-[80] max-w-sm cursor-pointer rounded-lg border p-3 text-left text-sm shadow-lg ${
            msg.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {msg.text}
        </span>
      )}
    </span>
  );
}
