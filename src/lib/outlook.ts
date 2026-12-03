import { prisma } from '@/lib/prisma';

/**
 * Outlook (Microsoft 365) connection through Microsoft Graph.
 *
 * "Draft in Outlook" on an invoice / quote creates a draft in the staff
 * member's own mailbox (to, subject, message, PDF attached) and opens it, so
 * they review and press Send in Outlook; the email then sits in their Sent
 * folder like any other.
 *
 * Setup (Microsoft Entra admin center > App registrations), Worker secrets:
 *   MS_TENANT_ID      Directory (tenant) ID
 *   MS_CLIENT_ID      Application (client) ID
 *   MS_CLIENT_SECRET  client secret value
 * Redirect URI (Web): https://app.ignitesafety.shop/api/outlook/callback
 * Delegated permissions: offline_access, User.Read, Mail.ReadWrite.
 */

const SCOPES = 'offline_access User.Read Mail.ReadWrite';

export function outlookConfigured() {
  return !!(process.env.MS_TENANT_ID && process.env.MS_CLIENT_ID && process.env.MS_CLIENT_SECRET);
}
const tenant = () => process.env.MS_TENANT_ID || 'organizations';
export const redirectUri = (origin: string) => `${origin}/api/outlook/callback`;

// ---------- small crypto helpers (WebCrypto: works in Workers and Node) ----------
const enc = new TextEncoder();
const b64u = (buf: ArrayBuffer | Uint8Array) => Buffer.from(buf instanceof Uint8Array ? buf : new Uint8Array(buf)).toString('base64url');
const fromB64u = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'));

async function aesKey() {
  const raw = await crypto.subtle.digest('SHA-256', enc.encode(`outlook-tokens:${process.env.NEXTAUTH_SECRET ?? ''}`));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function seal(plain: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(), enc.encode(plain));
  return `${b64u(iv)}.${b64u(ct)}`;
}
async function open(sealed: string) {
  const [iv, ct] = sealed.split('.');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64u(iv) }, await aesKey(), fromB64u(ct));
  return new TextDecoder().decode(pt);
}
async function hmac(data: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(`outlook-state:${process.env.NEXTAUTH_SECRET ?? ''}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

/** Signed OAuth state: user id + where to return + expiry (10 minutes). */
export async function makeState(userId: string, returnTo: string) {
  const body = b64u(enc.encode(JSON.stringify({ u: userId, r: returnTo, e: Date.now() + 10 * 60 * 1000 })));
  return `${body}.${await hmac(body)}`;
}
export async function readState(state: string): Promise<{ u: string; r: string } | null> {
  const [body, sig] = state.split('.');
  if (!body || !sig || (await hmac(body)) !== sig) return null;
  const v = JSON.parse(new TextDecoder().decode(fromB64u(body)));
  return v.e > Date.now() ? v : null;
}

export function authorizeUrl(origin: string, state: string) {
  const p = new URLSearchParams({
    client_id: process.env.MS_CLIENT_ID ?? '',
    response_type: 'code',
    redirect_uri: redirectUri(origin),
    response_mode: 'query',
    scope: SCOPES,
    state,
    prompt: 'select_account',
  });
  return `https://login.microsoftonline.com/${tenant()}/oauth2/v2.0/authorize?${p}`;
}

async function tokenRequest(params: Record<string, string>) {
  const res = await fetch(`https://login.microsoftonline.com/${tenant()}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: process.env.MS_CLIENT_ID ?? '', client_secret: process.env.MS_CLIENT_SECRET ?? '', scope: SCOPES, ...params }),
  });
  const b: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(b.error_description?.split('\r\n')[0] || b.error || `Microsoft sign-in failed (${res.status})`);
  return b as { access_token: string; refresh_token?: string; expires_in: number };
}

async function save(userId: string, email: string, t: { access_token: string; refresh_token?: string; expires_in: number }, oldRefreshEnc?: string) {
  const data = {
    email,
    accessTokenEnc: await seal(t.access_token),
    refreshTokenEnc: t.refresh_token ? await seal(t.refresh_token) : oldRefreshEnc!,
    expiresAt: new Date(Date.now() + (t.expires_in - 120) * 1000),
  };
  // find + create/update rather than upsert (the Neon HTTP adapter has no transactions).
  const existing = await prisma.outlookConnection.findUnique({ where: { userId } });
  if (existing) await prisma.outlookConnection.update({ where: { userId }, data });
  else await prisma.outlookConnection.create({ data: { userId, ...data } });
}

/** OAuth callback: swap the code for tokens and remember the mailbox. */
export async function connectWithCode(userId: string, code: string, origin: string) {
  const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(origin) });
  const me: any = await fetch('https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName', {
    headers: { Authorization: `Bearer ${t.access_token}` },
  }).then((r) => r.json());
  await save(userId, me.mail || me.userPrincipalName || 'Outlook', t);
  return me.mail || me.userPrincipalName;
}

export class OutlookNotConnected extends Error {}

async function accessToken(userId: string) {
  const c = await prisma.outlookConnection.findUnique({ where: { userId } });
  if (!c) throw new OutlookNotConnected('Outlook is not connected.');
  if (c.accessTokenEnc && c.expiresAt && c.expiresAt > new Date()) return open(c.accessTokenEnc);
  try {
    const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: await open(c.refreshTokenEnc) });
    await save(userId, c.email, t, c.refreshTokenEnc);
    return t.access_token;
  } catch {
    // Refresh token revoked or expired: ask to connect again.
    await prisma.outlookConnection.delete({ where: { userId } }).catch(() => null);
    throw new OutlookNotConnected('Your Outlook connection has expired. Please connect again.');
  }
}

/** Create a draft in the user's mailbox; returns the Outlook web link to open it. */
export async function createDraft(
  userId: string,
  d: { to: string[]; subject: string; html: string; attachments: { name: string; contentType: string; base64: string }[] }
) {
  const token = await accessToken(userId);
  const res = await fetch('https://graph.microsoft.com/v1.0/me/messages', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      subject: d.subject,
      body: { contentType: 'HTML', content: d.html },
      toRecipients: d.to.map((address) => ({ emailAddress: { address } })),
      attachments: d.attachments.map((a) => ({
        '@odata.type': '#microsoft.graph.fileAttachment',
        name: a.name,
        contentType: a.contentType,
        contentBytes: a.base64,
      })),
    }),
  });
  const b: any = await res.json().catch(() => ({}));
  if (res.status === 401) {
    await prisma.outlookConnection.delete({ where: { userId } }).catch(() => null);
    throw new OutlookNotConnected('Your Outlook connection has expired. Please connect again.');
  }
  if (!res.ok) throw new Error(b?.error?.message || `Outlook error (${res.status})`);
  return { id: b.id as string, webLink: b.webLink as string };
}
