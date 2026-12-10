/**
 * Save a ready-to-send email (with attachments) into the company mailbox's
 * Drafts folder over IMAP, so it shows up in Outlook (PC and phone) under
 * Drafts; the user opens it and presses Send.
 *
 * The mailbox is Namecheap Private Email (admin@ignitesafety.shop), so there
 * is no HTTP API: this speaks a minimal IMAP (LOGIN, LIST, APPEND, LOGOUT)
 * over a TLS socket from the Worker (cloudflare:sockets).
 *
 * Worker secrets: MAILBOX_USER (full address), MAILBOX_PASS.
 * Optional: MAILBOX_IMAP_HOST (default mail.privateemail.com), MAILBOX_IMAP_PORT (993).
 */

export function mailboxConfigured() {
  return !!(process.env.MAILBOX_USER && process.env.MAILBOX_PASS);
}
export const mailboxAddress = () => process.env.MAILBOX_USER ?? null;

// ---------------- MIME ----------------
const CRLF = '\r\n';
const wrap = (b64: string) => b64.replace(/.{1,76}/g, (l) => l + CRLF).trimEnd();
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const encWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const quoteName = (s: string) => `"${s.replace(/["\\]/g, '')}"`;

export function buildMime(m: {
  fromName: string;
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
  attachments: { name: string; contentType: string; base64: string }[];
}) {
  const boundary = `=_mix_${crypto.randomUUID().replace(/-/g, '')}`;
  const alt = `=_alt_${crypto.randomUUID().replace(/-/g, '')}`;
  const head = [
    `From: ${encWord(quoteName(m.fromName))} <${m.from}>`,
    ...(m.to.length ? [`To: ${m.to.join(', ')}`] : []),
    `Subject: ${encWord(m.subject)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomUUID()}@${m.from.split('@')[1] ?? 'localhost'}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
  ];
  const parts = [
    `--${boundary}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    '',
    `--${alt}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap(b64(m.text)),
    `--${alt}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap(b64(m.html)),
    `--${alt}--`,
    ...m.attachments.flatMap((a) => [
      `--${boundary}`,
      `Content-Type: ${a.contentType}; name="${encWord(a.name)}"`,
      `Content-Disposition: attachment; filename="${encWord(a.name)}"`,
      'Content-Transfer-Encoding: base64',
      '',
      wrap(a.base64),
    ]),
    `--${boundary}--`,
    '',
  ];
  return [...head, '', ...parts].join(CRLF);
}

// ---------------- IMAP ----------------
type Conn = { send: (s: string | Uint8Array) => Promise<void>; until: (tag: string | null) => Promise<string>; close: () => Promise<void> };

async function openImap(): Promise<Conn> {
  // Not resolvable at build time: provided by the Workers runtime.
  // Built at run time so neither webpack nor the OpenNext bundler tries to resolve it.
  const specifier = atob('Y2xvdWRmbGFyZTpzb2NrZXRz'); // "cloudflare:sockets"
  const { connect } = await import(/* webpackIgnore: true */ specifier);
  const host = process.env.MAILBOX_IMAP_HOST || 'mail.privateemail.com';
  const port = Number(process.env.MAILBOX_IMAP_PORT || 993);
  const socket = connect({ hostname: host, port }, { secureTransport: 'on', allowHalfOpen: false });
  const writer = socket.writable.getWriter();
  const reader = socket.readable.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const enc = new TextEncoder();
  return {
    send: async (s) => writer.write(typeof s === 'string' ? enc.encode(s) : s),
    // Read until the tagged completion (or, with tag null, the greeting / a "+" continuation).
    until: async (tag) => {
      const deadline = Date.now() + 20000;
      for (;;) {
        const lines = buf.split(CRLF);
        for (let i = 0; i < lines.length - 1; i++) {
          const l = lines[i];
          const done = tag ? l.startsWith(`${tag} `) : l.startsWith('* OK') || l.startsWith('+') || l.startsWith('* BYE') || l.startsWith('* NO');
          if (done) {
            const out = lines.slice(0, i + 1).join(CRLF);
            buf = lines.slice(i + 1).join(CRLF);
            return out;
          }
        }
        if (Date.now() > deadline) throw new Error('The mail server did not answer in time.');
        const { value, done } = await reader.read();
        if (done) throw new Error('The mail server closed the connection.');
        buf += dec.decode(value, { stream: true });
      }
    },
    close: async () => {
      try {
        await writer.close();
      } catch {}
      try {
        await socket.close();
      } catch {}
    },
  };
}

const q = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const ok = (resp: string, tag: string, what: string) => {
  const last = resp.split(CRLF).pop() ?? '';
  if (!last.startsWith(`${tag} OK`)) {
    if (what === 'login') throw new Error('The mailbox rejected the login. Check the mailbox password in the secrets file.');
    throw new Error(`Mail server error (${what}): ${last.slice(tag.length + 1, tag.length + 120)}`);
  }
};

/** Find the Drafts folder (SPECIAL-USE \Drafts, else a folder named like Drafts). */
function draftsFolder(list: string): string {
  const rows = list.split(CRLF).filter((l) => l.startsWith('* LIST'));
  const name = (l: string) => {
    const m = /\* LIST \([^)]*\) (?:"[^"]*"|NIL) (.+)$/.exec(l);
    if (!m) return null;
    const n = m[1].trim();
    return n.startsWith('"') ? n.slice(1, -1).replace(/\\(.)/g, '$1') : n;
  };
  const special = rows.find((l) => /\\Drafts\b/i.test(l));
  if (special && name(special)) return name(special)!;
  const byName = rows.map(name).find((n) => n && /(^|[./])drafts$/i.test(n));
  return byName ?? 'Drafts';
}

/** Connect and read the server greeting only (no login): checks the Worker can reach the mail server. */
export async function probeMailServer(): Promise<string> {
  const c = await openImap();
  try {
    return (await c.until(null)).slice(0, 120);
  } finally {
    await c.close();
  }
}

/** Log in and report the Drafts folder (used to check the setup). */
export async function checkMailbox(): Promise<{ drafts: string }> {
  const c = await openImap();
  try {
    await c.until(null);
    await c.send(`a1 LOGIN ${q(process.env.MAILBOX_USER!)} ${q(process.env.MAILBOX_PASS!)}\r\n`);
    ok(await c.until('a1'), 'a1', 'login');
    await c.send('a2 LIST "" "*"\r\n');
    const list = await c.until('a2');
    ok(list, 'a2', 'list');
    await c.send('a3 LOGOUT\r\n');
    return { drafts: draftsFolder(list) };
  } finally {
    await c.close();
  }
}

/** Admin diagnostics: folders, and the newest messages in Drafts (subject, date, flags). */
export async function inspectDrafts(): Promise<{ folders: string[]; drafts: string; total: number; recent: string[] }> {
  const c = await openImap();
  try {
    await c.until(null);
    await c.send(`a1 LOGIN ${q(process.env.MAILBOX_USER!)} ${q(process.env.MAILBOX_PASS!)}\r\n`);
    ok(await c.until('a1'), 'a1', 'login');
    await c.send('a2 LIST "" "*"\r\n');
    const list = await c.until('a2');
    const folders = list.split(CRLF).filter((l) => l.startsWith('* LIST')).map((l) => l.replace(/^\* LIST /, ''));
    const folder = draftsFolder(list);
    await c.send(`a3 EXAMINE ${q(folder)}\r\n`);
    const ex = await c.until('a3');
    const total = Number(/\* (\d+) EXISTS/.exec(ex)?.[1] ?? 0);
    let recent: string[] = [];
    if (total > 0) {
      const from = Math.max(1, total - 9);
      await c.send(`a4 FETCH ${from}:${total} (FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (SUBJECT TO)])\r\n`);
      const f = await c.until('a4');
      recent = f.split(/\r\n\* /).map((x) => x.replace(/\r\n/g, ' ').slice(0, 220));
    }
    await c.send('a5 LOGOUT\r\n');
    return { folders, drafts: folder, total, recent };
  } finally {
    await c.close();
  }
}

/** Append the message to the Drafts folder. Returns the folder name used. */
export async function saveDraft(mime: string): Promise<string> {
  if (!mailboxConfigured()) throw new Error('The mailbox is not set up on the server yet.');
  const bytes = new TextEncoder().encode(mime);
  const c = await openImap();
  try {
    const greet = await c.until(null);
    if (!greet.includes('OK')) throw new Error('The mail server refused the connection.');
    await c.send(`a1 LOGIN ${q(process.env.MAILBOX_USER!)} ${q(process.env.MAILBOX_PASS!)}\r\n`);
    ok(await c.until('a1'), 'a1', 'login');
    await c.send('a2 LIST "" "*"\r\n');
    const list = await c.until('a2');
    ok(list, 'a2', 'list');
    const folder = draftsFolder(list);
    await c.send(`a3 APPEND ${q(folder)} (\\Draft \\Seen) {${bytes.length}}\r\n`);
    const cont = await c.until(null);
    if (!cont.split(CRLF).pop()!.startsWith('+')) throw new Error(`Mail server refused the draft: ${cont.slice(0, 120)}`);
    await c.send(bytes);
    await c.send('\r\n');
    ok(await c.until('a3'), 'a3', 'save draft');
    await c.send('a4 LOGOUT\r\n');
    return folder;
  } finally {
    await c.close();
  }
}
