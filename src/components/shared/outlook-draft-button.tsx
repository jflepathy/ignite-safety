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
    <div className="inline-flex flex-col items-end">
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
      {msg && <p className={`mt-1 max-w-xs text-right text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-600'}`}>{msg.text}</p>}
    </div>
  );
}
