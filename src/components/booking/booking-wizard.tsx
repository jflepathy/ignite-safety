'use client';

import { useMemo, useState } from 'react';
import {
  ISLANDS,
  MAHE_DISTRICTS,
  WORKSHOP_MAX_EXTINGUISHERS,
  ZONE_LABEL,
  isWorkingDay,
  serviceTypeFor,
  zoneDays,
  zoneOf,
} from '@/lib/booking-zones';

type Prefill = {
  clientName: string;
  contactPerson: string;
  phone: string;
  email: string;
  island: string;
  district: string;
  address: string;
  extinguishers: number;
  hoseReels: number;
  fireBlankets: number;
  detectors: number;
  other: number;
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const pad = (n: number) => String(n).padStart(2, '0');
const niceDate = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][dt.getUTCDay()]} ${d} ${MONTHS[m - 1]} ${y}`;
};

export default function BookingWizard({
  token,
  campaign,
  company,
  prefill,
  booked,
}: {
  token: string;
  campaign: string;
  company: { name: string; phone: string | null; address: string | null };
  prefill: Prefill;
  booked: { woNumber: string; date: string | null; serviceType: string } | null;
}) {
  const [step, setStep] = useState(1);
  const [f, setF] = useState({
    ...prefill,
    island: ISLANDS.some((i) => i.value === prefill.island) ? prefill.island : 'Mahe',
    district: MAHE_DISTRICTS.includes(prefill.district) ? prefill.district : '',
    notes: '',
  });
  const [date, setDate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<{ woNumber: string; date: string; serviceType: string; specialDate: boolean } | null>(null);

  const set = (k: keyof typeof f, v: any) => setF((x) => ({ ...x, [k]: v }));

  // Calendar starts on the campaign month (or this month if the campaign is past) and allows 3 months.
  const now = new Date();
  const [cy, cm] = campaign.split('-').map(Number);
  const startIdx = Math.max(cy * 12 + cm - 1, now.getFullYear() * 12 + now.getMonth());
  const [monthIdx, setMonthIdx] = useState(startIdx);
  const year = Math.floor(monthIdx / 12);
  const month0 = monthIdx % 12;

  // Up to 5 extinguishers (no hose reels / detectors): the workshop is recommended,
  // but the client may still ask for an onsite visit. More than that: onsite.
  const recommendedType = serviceTypeFor({ extinguishers: f.extinguishers, hoseReels: f.hoseReels, detectors: f.detectors });
  const [chosenType, setChosenType] = useState<'WORKSHOP' | 'ONSITE'>('WORKSHOP');
  const serviceType = recommendedType === 'ONSITE' ? 'ONSITE' : chosenType;
  const zone = zoneOf(f.island, f.island === 'Mahe' ? f.district : null);
  const reserved = zone ? zoneDays(zone, year, month0) : null;
  const totalItems = f.extinguishers + f.hoseReels + f.fireBlankets + f.detectors + f.other;
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const tomorrowKey = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`;

  const days = useMemo(() => {
    const last = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
    const firstDow = (new Date(Date.UTC(year, month0, 1)).getUTCDay() + 6) % 7; // Monday = 0
    const cells: ({ day: number; key: string; open: boolean; recommended: boolean } | null)[] = Array(firstDow).fill(null);
    for (let d = 1; d <= last; d++) {
      const key = `${year}-${pad(month0 + 1)}-${pad(d)}`;
      const open = isWorkingDay(year, month0, d) && key >= tomorrowKey;
      const recommended = serviceType === 'ONSITE' && !!reserved && d >= reserved.from && d <= reserved.to;
      cells.push({ day: d, key, open, recommended });
    }
    return cells;
  }, [year, month0, serviceType, reserved?.from, reserved?.to, tomorrowKey]);

  const special = !!date && serviceType === 'ONSITE' && !!reserved && (() => {
    const d = Number(date.slice(8, 10));
    return d < reserved.from || d > reserved.to;
  })();

  const step1ok = f.clientName.trim().length >= 2 && f.phone.trim().length >= 7 && f.address.trim().length >= 3 && (f.island !== 'Mahe' || !!f.district);
  const step2ok = totalItems > 0;

  async function submit() {
    setBusy(true);
    setErr('');
    try {
      const res = await fetch(`/api/book/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...f, district: f.island === 'Mahe' ? f.district : '', date, serviceType }),
      });
      const b = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(b.error || 'Something went wrong, please try again.');
      setDone(b);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  const contact = (
    <p className="text-sm text-slate-500">
      Questions? Call {company.name}
      {company.phone ? ` on ${company.phone}` : ''}.
    </p>
  );

  if (booked || done) {
    const b = done ?? { woNumber: booked!.woNumber, date: booked!.date ?? '', serviceType: booked!.serviceType, specialDate: false };
    return (
      <div className="card space-y-3 p-6">
        <h1 className="text-xl font-semibold text-emerald-700">✓ Your servicing is booked</h1>
        {b.date && <p className="text-slate-700">Date: <b>{niceDate(b.date)}</b></p>}
        <p className="text-slate-700">
          {b.serviceType === 'WORKSHOP'
            ? `Please bring your equipment to our Shop${company.address ? `: ${company.address}` : ''}.`
            : 'Our technician will come to you. We will call before the visit.'}
        </p>
        {b.specialDate && <p className="text-amber-700">You picked a date outside the usual week for your area. We will contact you to confirm it.</p>}
        <p className="text-sm text-slate-500">Reference: {b.woNumber}</p>
        {contact}
      </div>
    );
  }

  const num = (k: 'extinguishers' | 'hoseReels' | 'fireBlankets' | 'detectors' | 'other', label: string, hint?: string) => (
    <label className="flex items-center justify-between gap-4 border-b border-slate-100 py-3">
      <span>
        <span className="font-medium text-slate-800">{label}</span>
        {hint && <span className="block text-xs text-slate-400">{hint}</span>}
      </span>
      <span className="flex items-center gap-2">
        <button type="button" className="btn-secondary h-9 w-9 p-0" onClick={() => set(k, Math.max(0, f[k] - 1))}>
          −
        </button>
        <input
          className="input h-9 w-16 text-center"
          inputMode="numeric"
          value={f[k]}
          onChange={(e) => set(k, Math.max(0, parseInt(e.target.value.replace(/\D/g, '') || '0', 10)))}
        />
        <button type="button" className="btn-secondary h-9 w-9 p-0" onClick={() => set(k, f[k] + 1)}>
          +
        </button>
      </span>
    </label>
  );

  return (
    <div className="card p-5 sm:p-6">
      <div className="mb-5 flex gap-2 text-xs">
        {['Your details', 'Equipment', 'Date', 'Confirm'].map((s, i) => (
          <span key={s} className={`rounded-full px-3 py-1 ${step === i + 1 ? 'bg-brand-600 text-white' : step > i + 1 ? 'bg-brand-50 text-brand-700' : 'bg-slate-100 text-slate-500'}`}>
            {i + 1}. {s}
          </span>
        ))}
      </div>

      {step === 1 && (
        <div className="space-y-3">
          <p className="text-sm text-slate-600">Our records show your fire safety servicing will be due soon. Please check your details.</p>
          <div>
            <label className="label">Business / client name</label>
            <input className="input" value={f.clientName} onChange={(e) => set('clientName', e.target.value)} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Contact person</label>
              <input className="input" value={f.contactPerson} onChange={(e) => set('contactPerson', e.target.value)} />
            </div>
            <div>
              <label className="label">Phone</label>
              <input className="input" inputMode="tel" value={f.phone} onChange={(e) => set('phone', e.target.value)} />
            </div>
          </div>
          <div>
            <label className="label">Email (for your confirmation)</label>
            <input className="input" inputMode="email" value={f.email} onChange={(e) => set('email', e.target.value)} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Island</label>
              <select className="input" value={f.island} onChange={(e) => set('island', e.target.value)}>
                {ISLANDS.map((i) => (
                  <option key={i.value} value={i.value}>
                    {i.label}
                  </option>
                ))}
              </select>
            </div>
            {f.island === 'Mahe' && (
              <div>
                <label className="label">District</label>
                <select className="input" value={f.district} onChange={(e) => set('district', e.target.value)}>
                  <option value="">Choose…</option>
                  {MAHE_DISTRICTS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          <div>
            <label className="label">Address / location</label>
            <textarea className="input" rows={2} value={f.address} onChange={(e) => set('address', e.target.value)} />
          </div>
        </div>
      )}

      {step === 2 && (
        <div>
          <p className="mb-2 text-sm text-slate-600">How many items need servicing? We filled in what we serviced last time; please correct it.</p>
          {num('extinguishers', 'Fire extinguishers')}
          {num('hoseReels', 'Hose reels')}
          {num('fireBlankets', 'Fire blankets')}
          {num('detectors', 'Smoke / heat detectors')}
          {num('other', 'Other items', 'e.g. emergency lights, alarm panel')}
          <div className="mt-4 space-y-2">
            <p className="text-sm font-medium text-slate-800">How would you like your servicing done?</p>
            {recommendedType === 'WORKSHOP' ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    ['WORKSHOP', 'Bring to our Shop', `Recommended for ${WORKSHOP_MAX_EXTINGUISHERS} extinguishers or fewer.${company.address ? ` ${company.address}` : ''}`],
                    ['ONSITE', 'Onsite visit', 'Our technician comes to your premises.'],
                  ] as const
                ).map(([k, title, sub]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setChosenType(k)}
                    className={`rounded-lg border p-3 text-left ${chosenType === k ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:bg-slate-50'}`}
                  >
                    <span className="flex items-center gap-2 font-medium text-slate-800">
                      {chosenType === k ? '◉' : '○'} {title}
                      {k === 'WORKSHOP' && <span className="badge bg-emerald-100 text-emerald-700">Recommended</span>}
                    </span>
                    <span className="mt-1 block text-xs text-slate-500">{sub}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">
                Onsite visit: our technician will come to your premises
                {f.extinguishers > WORKSHOP_MAX_EXTINGUISHERS ? ` (more than ${WORKSHOP_MAX_EXTINGUISHERS} extinguishers)` : ' (hose reels / detectors are serviced on site)'}.
              </p>
            )}
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-3">
          <p className="text-sm text-slate-600">
            {serviceType === 'WORKSHOP' ? 'Choose the day you will bring your equipment to our Shop.' : 'Choose the day for our visit.'}
          </p>
          {serviceType === 'ONSITE' && zone && reserved && (
            <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
              We visit <b>{ZONE_LABEL[zone]}</b> from the {reserved.from}
              {reserved.from === 1 ? 'st' : reserved.from === 22 ? 'nd' : 'th'} to the {reserved.to}
              {reserved.to === 31 ? 'st' : reserved.to === 22 ? 'nd' : 'th'} of the month (green days). If those days don&apos;t suit
              you, pick another day and we will confirm it with you.
            </p>
          )}
          <div className="flex items-center justify-between">
            <button type="button" className="btn-secondary h-9" disabled={monthIdx <= startIdx} onClick={() => setMonthIdx((x) => x - 1)}>
              ‹
            </button>
            <p className="font-semibold text-slate-800">
              {MONTHS[month0]} {year}
            </p>
            <button type="button" className="btn-secondary h-9" disabled={monthIdx >= startIdx + 2} onClick={() => setMonthIdx((x) => x + 1)}>
              ›
            </button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-sm">
            {DOW.map((d) => (
              <div key={d} className="py-1 text-xs text-slate-400">
                {d}
              </div>
            ))}
            {days.map((c, i) =>
              c ? (
                <button
                  key={c.key}
                  type="button"
                  disabled={!c.open}
                  onClick={() => setDate(c.key)}
                  className={`rounded-lg py-2 ${
                    date === c.key
                      ? 'bg-brand-600 font-semibold text-white'
                      : !c.open
                        ? 'cursor-not-allowed text-slate-300'
                        : c.recommended
                          ? 'bg-emerald-100 font-medium text-emerald-800 hover:bg-emerald-200'
                          : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {c.day}
                </button>
              ) : (
                <div key={`e${i}`} />
              )
            )}
          </div>
          {date && <p className="text-sm text-slate-700">Selected: <b>{niceDate(date)}</b></p>}
          {special && <p className="text-sm text-amber-700">This day is outside the usual week for your area. You can still book it; we will contact you to confirm.</p>}
        </div>
      )}

      {step === 4 && date && (
        <div className="space-y-3 text-sm">
          <dl className="grid grid-cols-3 gap-y-2">
            <dt className="text-slate-500">Client</dt>
            <dd className="col-span-2">{f.clientName}{f.contactPerson ? ` (${f.contactPerson})` : ''}</dd>
            <dt className="text-slate-500">Phone</dt>
            <dd className="col-span-2">{f.phone}</dd>
            <dt className="text-slate-500">Location</dt>
            <dd className="col-span-2">
              {[ISLANDS.find((i) => i.value === f.island)?.label, f.island === 'Mahe' ? f.district : null, f.address].filter(Boolean).join(', ')}
            </dd>
            <dt className="text-slate-500">Items</dt>
            <dd className="col-span-2">
              {[
                f.extinguishers && `${f.extinguishers} extinguisher${f.extinguishers > 1 ? 's' : ''}`,
                f.hoseReels && `${f.hoseReels} hose reel${f.hoseReels > 1 ? 's' : ''}`,
                f.fireBlankets && `${f.fireBlankets} blanket${f.fireBlankets > 1 ? 's' : ''}`,
                f.detectors && `${f.detectors} detector${f.detectors > 1 ? 's' : ''}`,
                f.other && `${f.other} other`,
              ]
                .filter(Boolean)
                .join(', ')}
            </dd>
            <dt className="text-slate-500">Service</dt>
            <dd className="col-span-2">{serviceType === 'WORKSHOP' ? 'You bring the equipment to our Shop' : 'Onsite visit'}</dd>
            <dt className="text-slate-500">Date</dt>
            <dd className="col-span-2 font-semibold">{niceDate(date)}{special ? ' (to be confirmed)' : ''}</dd>
          </dl>
          <div>
            <label className="label">Anything we should know? (optional)</label>
            <textarea className="input" rows={3} value={f.notes} onChange={(e) => set('notes', e.target.value)} placeholder="e.g. best time, access instructions" />
          </div>
        </div>
      )}

      {err && <p className="mt-3 text-sm text-red-600">{err}</p>}

      <div className="mt-6 flex items-center justify-between">
        <button type="button" className="btn-secondary" disabled={step === 1 || busy} onClick={() => setStep((s) => s - 1)}>
          Back
        </button>
        {step < 4 ? (
          <button
            type="button"
            className="btn-primary"
            disabled={(step === 1 && !step1ok) || (step === 2 && !step2ok) || (step === 3 && !date)}
            onClick={() => setStep((s) => s + 1)}
          >
            Next
          </button>
        ) : (
          <button type="button" className="btn-primary" disabled={busy} onClick={submit}>
            {busy ? 'Booking…' : 'Book my servicing'}
          </button>
        )}
      </div>
      <div className="mt-4">{contact}</div>
    </div>
  );
}
