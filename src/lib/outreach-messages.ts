/** Outreach invite texts and phone helpers, safe for client and server code. */

export const APP_ORIGIN = 'https://app.ignitesafety.shop';
export const bookingUrl = (token: string, origin = APP_ORIGIN) => `${origin}/book/${token}`;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function campaignLabel(campaign: string) {
  const [y, m] = campaign.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

/** All 7-digit Seychelles numbers found in a free-text phone field. */
function localNumbers(phone: string | null | undefined): string[] {
  if (!phone) return [];
  const out: string[] = [];
  for (const chunk of phone.split(/[\n,;/]|\bor\b/i)) {
    let d = chunk.replace(/\D/g, '');
    if (d.startsWith('248') && d.length === 10) d = d.slice(3);
    if (d.length === 7) out.push(d);
  }
  return out;
}

/** Mobile number in E.164 (+248 2xxxxxx), preferring a mobile over a landline. Null if none. */
export function mobileE164(phone: string | null | undefined): string | null {
  const nums = localNumbers(phone);
  const mobile = nums.find((n) => n.startsWith('2'));
  return mobile ? `+248${mobile}` : null;
}

/** Any usable number (for WhatsApp / tel links), mobile first. */
export function anyE164(phone: string | null | undefined): string | null {
  const nums = localNumbers(phone);
  const n = nums.find((x) => x.startsWith('2')) ?? nums[0];
  return n ? `+248${n}` : null;
}

/**
 * Two versions of the invite:
 *  - customer: already a customer of Ignite Safety (servicing due again);
 *  - prospect: known only from past servicing records, so we introduce ourselves.
 */
export type InviteKind = 'customer' | 'prospect';

function lines(kind: InviteKind, companyName: string) {
  return kind === 'customer'
    ? ['Our records show your fire safety servicing with us will be due soon.']
    : [
        'According to our records your fire extinguishers are due for their annual servicing.',
        `${companyName} services fire extinguishers, hose reels and fire blankets, at our Shop or on site.`,
      ];
}

export function inviteText(name: string, link: string, companyName: string, companyPhone?: string | null, kind: InviteKind = 'customer') {
  return `Good day ${name.trim()}, ${lines(kind, companyName).join(' ').replace(/^./, (c) => c.toLowerCase())} Please follow the link to enter your details and book a servicing space: ${link} - ${companyName}${companyPhone ? ` ${companyPhone}` : ''}`;
}

export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function inviteEmail(name: string, link: string, companyName: string, companyPhone?: string | null, kind: InviteKind = 'customer') {
  const subject = kind === 'customer' ? `Your fire safety servicing is due soon - book your slot` : `Annual fire extinguisher servicing - book your slot with ${companyName}`;
  const text = inviteText(name, link, companyName, companyPhone, kind);
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1f2937;max-width:560px">
<p>Good day ${esc(name.trim())},</p>
${lines(kind, companyName).map((l) => `<p>${esc(l)}</p>`).join('\n')}
<p>Please follow the link to enter your details and book a servicing space:</p>
<p style="margin:24px 0"><a href="${link}" style="background:#dc2626;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Book my servicing</a></p>
<p style="font-size:13px;color:#6b7280">Or copy this link: ${link}</p>
<p>Kind regards,<br>${esc(companyName)}${companyPhone ? `<br>${esc(companyPhone)}` : ''}</p>
</div>`;
  return { subject, text, html };
}

export const looksLikeEmail = (s: string | null | undefined) => !!s && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
