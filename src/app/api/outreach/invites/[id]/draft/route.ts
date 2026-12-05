import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireRole } from '@/lib/api-auth';
import { bookingUrl, inviteEmail } from '@/lib/outreach-invites';
import { buildMime, mailboxAddress, mailboxConfigured, saveDraft } from '@/lib/mailbox-drafts';

/**
 * Put this client's booking invite email into the company mailbox's Drafts
 * folder (same as "Draft in Outlook" on invoices): to, subject, message and
 * booking link filled in. The user opens it in Outlook and presses Send.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const { error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  if (!mailboxConfigured()) return NextResponse.json({ error: 'The mailbox is not set up on the server yet.' }, { status: 503 });
  const inv = await prisma.outreachInvite.findUnique({ where: { id: params.id } });
  if (!inv) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const settings = await prisma.appSettings.findUnique({ where: { id: 1 }, select: { companyName: true, companyPhone: true } });
  const company = settings?.companyName ?? 'Ignite Safety';
  const mail = inviteEmail(inv.clientName, bookingUrl(inv.token, req.nextUrl.origin), company, settings?.companyPhone, inv.customerId ? 'customer' : 'prospect');
  // Prefer the customer's current email (it may have been added after the invite was created).
  const cust = inv.customerId ? await prisma.customer.findUnique({ where: { id: inv.customerId }, select: { email: true } }) : null;
  const to = (cust?.email || inv.email || '').split(/[;,\s]+/).filter((x) => x.includes('@'));
  try {
    const folder = await saveDraft(
      buildMime({ fromName: company, from: mailboxAddress()!, to, subject: mail.subject, html: mail.html, text: mail.text, attachments: [] })
    );
    await prisma.outreachInvite.update({ where: { id: inv.id }, data: { emailSentAt: new Date(), lastError: null } });
    return NextResponse.json({ ok: true, folder, to: to.join(', ') });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message ?? 'Could not save the draft.' }, { status: 502 });
  }
}
