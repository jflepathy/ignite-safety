'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';

/**
 * "Draft in Outlook": puts the invoice / quote email, with the PDF attached,
 * into the user's own Outlook Drafts (Microsoft 365) and opens it so they
 * can check it and press Send. First use asks them to connect Outlook.
 */
export default function OutlookDraftButton({ type, id, customerEmail }: { type: 'invoice' | 'estimate'; id: string; customerEmail: string | null }) {
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [status, setStatus] = useState<{ configured: boolean; connected: boolean; email: string | null } | null>(null);
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    fetch('/api/outlook')
      .then((r) => (r.ok ? r.json() : null))
      .then(setStatus)
      .catch(() => null);
    const o = new URLSearchParams(window.location.search).get('outlook');
    if (o === 'connected') setMsg({ ok: true, text: 'Outlook connected. Press “Draft in Outlook” to create the email.' });
    else if (o === 'failed') setMsg({ ok: false, text: 'Could not connect Outlook. Please try again.' });
    else if (o === 'not-configured') setMsg({ ok: false, text: 'Outlook is not set up on the server yet.' });
  }, []);

  const connect = () => {
    window.location.href = `/api/outlook/connect?return=${encodeURIComponent(pathname)}`;
  };

  async function draft() {
    if (status && !status.connected) return connect();
    setBusy(true);
    setMsg(null);
    // Open the tab now (still inside the click) so the browser doesn't block it.
    const tab = window.open('about:blank', '_blank');
    try {
      const res = await fetch('/api/outlook/draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type, id }) });
      const b = await res.json().catch(() => ({}));
      if (b.code === 'NOT_CONNECTED') {
        tab?.close();
        return connect();
      }
      if (!res.ok) throw new Error(b.error || 'Could not create the Outlook draft.');
      if (tab) tab.location.href = b.webLink;
      else window.open(b.webLink, '_blank');
      setMsg({ ok: true, text: `Draft created in Outlook${b.to ? ` to ${b.to}` : ''} with the PDF attached. Check it and press Send.` });
    } catch (e: any) {
      tab?.close();
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative inline-flex flex-col items-end">
      <div className="inline-flex">
        <button
          type="button"
          className="btn-secondary rounded-r-none"
          disabled={busy || (status ? !status.configured : false)}
          onClick={draft}
          title={
            status && !status.configured
              ? 'Outlook is not set up on the server yet'
              : status?.connected
                ? `Creates a draft in ${status.email} with the PDF attached${customerEmail ? '' : ' (no customer email on file: add the recipient in Outlook)'}`
                : 'Connect your Outlook, then create the email with the PDF attached'
          }
        >
          {busy ? 'Preparing…' : status && !status.connected && status.configured ? '📧 Connect Outlook' : '📧 Draft in Outlook'}
        </button>
        <button type="button" className="btn-secondary rounded-l-none border-l-0 px-2" onClick={() => setMenu((m) => !m)} aria-label="Outlook options">
          ▾
        </button>
      </div>
      {menu && (
        <div className="absolute right-0 top-full z-20 mt-1 w-64 rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-lg">
          {status?.connected ? (
            <>
              <p className="text-slate-600">Connected as {status.email}</p>
              <button
                type="button"
                className="mt-2 text-red-600 hover:underline"
                onClick={async () => {
                  await fetch('/api/outlook', { method: 'DELETE' });
                  setStatus({ ...status, connected: false, email: null });
                  setMenu(false);
                }}
              >
                Disconnect Outlook
              </button>
            </>
          ) : (
            <p className="text-slate-600">{status?.configured === false ? 'Outlook is not set up on the server yet.' : 'Outlook is not connected yet.'}</p>
          )}
        </div>
      )}
      {msg && <p className={`mt-1 max-w-xs text-right text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-600'}`}>{msg.text}</p>}
    </div>
  );
}
