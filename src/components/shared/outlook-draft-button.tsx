'use client';

import { useEffect, useState } from 'react';

/**
 * "Draft in Outlook": saves the invoice / quote email, with the PDF
 * attached, into the company mailbox's Drafts folder (admin@ignitesafety.shop,
 * via IMAP). Outlook on the PC and phone shows it under Drafts; the user
 * opens it, checks it and presses Send.
 */
export default function OutlookDraftButton({ type, id, customerEmail }: { type: 'invoice' | 'estimate'; id: string; customerEmail: string | null }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [status, setStatus] = useState<{ configured: boolean; email: string | null } | null>(null);

  useEffect(() => {
    fetch('/api/outlook')
      .then((r) => (r.ok ? r.json() : null))
      .then(setStatus)
      .catch(() => null);
  }, []);

  useEffect(() => {
    if (!msg?.ok) return;
    const t = setTimeout(() => setMsg(null), 10000);
    return () => clearTimeout(t);
  }, [msg]);

  async function draft() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/outlook/draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type, id }) });
      const b = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(b.error || 'Could not create the draft.');
      setMsg({
        ok: true,
        text: `Saved in Outlook › ${b.folder}${b.to ? ` (to ${b.to})` : ' (add the recipient: no customer email on file)'} with the PDF attached. Open it in Outlook and press Send.`,
      });
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  }

  const notReady = status ? !status.configured : false;
  return (
    <div className="inline-flex">
      <button
        type="button"
        className="btn-secondary"
        disabled={busy || notReady}
        onClick={draft}
        title={
          notReady
            ? 'The mailbox is not set up on the server yet'
            : `Saves the email with the PDF attached in ${status?.email ?? 'your mailbox'} › Drafts${customerEmail ? '' : ' (no customer email on file)'}`
        }
      >
        {busy ? 'Preparing…' : '📧 Draft in Outlook'}
      </button>
      {msg && (
        // Shown as a toast so it doesn't push the toolbar buttons around.
        <div
          role="status"
          className={`fixed bottom-4 right-4 z-[80] flex max-w-sm items-start gap-3 rounded-lg border p-3 text-sm shadow-lg ${
            msg.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          <span>{msg.text}</span>
          <button type="button" className="text-slate-400 hover:text-slate-600" onClick={() => setMsg(null)} aria-label="Close">
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
