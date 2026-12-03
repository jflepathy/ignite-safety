import { randomBytes } from 'crypto';

/**
 * Outreach invites: messages that ask a client to book their servicing via
 * the public link /book/<token>.
 *
 * Channels:
 *  - Email: sent in bulk through Resend's batch endpoint (up to 100 per call).
 *  - SMS: sent from the user's own Android phone through the SMS Gate app
 *    (cloud mode, https://docs.sms-gate.app). Needs the Worker secrets
 *    SMS_GATE_USER and SMS_GATE_PASS. The phone queues the messages and
 *    sends them with the delay set in the app (Settings > Messages).
 *  - WhatsApp / manual SMS: one-tap links that open the user's own app with
 *    the message ready (no API).
 */

export * from './outreach-messages';

export function newInviteToken() {
  return randomBytes(9).toString('base64url'); // 12 URL-safe characters
}

export function smsGatewayConfigured() {
  return !!(process.env.SMS_GATE_USER && process.env.SMS_GATE_PASS);
}

/** Queue one SMS on the user's phone via SMS Gate (cloud). Throws on failure. */
export async function sendSms(to: string, text: string) {
  const user = process.env.SMS_GATE_USER;
  const pass = process.env.SMS_GATE_PASS;
  if (!user || !pass) throw new Error('SMS gateway is not set up yet.');
  const base = process.env.SMS_GATE_URL || 'https://api.sms-gate.app';
  const res = await fetch(`${base}/3rdparty/v1/messages`, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${user}:${pass}`)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ textMessage: { text }, phoneNumbers: [to], ttl: 24 * 3600 }),
  });
  if (!res.ok) {
    const b = await res.text().catch(() => '');
    throw new Error(`SMS gateway error (${res.status}) ${b.slice(0, 200)}`);
  }
}

/** Send up to 100 emails in one Resend call. Returns per-email success. */
export async function sendEmailBatch(items: { to: string; subject: string; html: string; text: string }[]) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error('Email sending is not set up yet (no Resend API key).');
  const from = process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev';
  const res = await fetch('https://api.resend.com/emails/batch', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(items.map((i) => ({ from, to: [i.to], subject: i.subject, html: i.html, text: i.text }))),
  });
  if (!res.ok) {
    const b = await res.text().catch(() => '');
    throw new Error(`Resend API error (${res.status}): ${b.slice(0, 300)}`);
  }
}

