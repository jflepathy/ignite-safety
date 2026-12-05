import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireRole } from '@/lib/api-auth';
import { z } from 'zod';
import {
  bookingUrl,
  inviteEmail,
  inviteText,
  looksLikeEmail,
  mobileE164,
  sendEmailBatch,
  sendSms,
} from '@/lib/outreach-invites';

// Per call: emails go in one Resend batch; SMS are one request each, so they
// are capped to stay inside the Worker subrequest limit. The page calls again
// until `remaining` is 0.
const EMAIL_PER_CALL = 100;
const SMS_PER_CALL = 30;

export async function POST(req: NextRequest) {
  const { error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  const parsed = z
    .object({ campaign: z.string().regex(/^\d{4}-\d{2}$/), channel: z.enum(['email', 'sms']), ids: z.array(z.string()).optional() })
    .safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: 'bad request' }, { status: 400 });
  const { campaign, channel, ids } = parsed.data;

  const pending = (
    await prisma.outreachInvite.findMany({
      where: {
        campaign,
        bookedAt: null,
        dismissed: false,
        OR: [{ review: null }, { review: 'KEPT' }],
        ...(ids ? { id: { in: ids } } : {}),
        ...(channel === 'email' ? { emailSentAt: null } : { smsSentAt: null }),
      },
      orderBy: { clientName: 'asc' },
    })
  ).filter((i) => (channel === 'email' ? looksLikeEmail(i.email) : !!mobileE164(i.phone)));

  const settings = await prisma.appSettings.findUnique({ where: { id: 1 }, select: { companyName: true, companyPhone: true } });
  const company = settings?.companyName ?? 'Ignite Safety';
  const origin = req.nextUrl.origin;
  const batch = pending.slice(0, channel === 'email' ? EMAIL_PER_CALL : SMS_PER_CALL);
  const sent: string[] = [];
  const failed: { id: string; error: string }[] = [];

  if (channel === 'email' && batch.length) {
    try {
      await sendEmailBatch(
        batch.map((i) => ({ to: i.email!.trim(), ...inviteEmail(i.clientName, bookingUrl(i.token, origin), company, settings?.companyPhone, i.customerId ? 'customer' : 'prospect') }))
      );
      sent.push(...batch.map((i) => i.id));
    } catch (e: any) {
      return NextResponse.json({ error: e?.message ?? 'Email failed' }, { status: 502 });
    }
  }
  if (channel === 'sms') {
    for (const i of batch) {
      try {
        await sendSms(mobileE164(i.phone)!, inviteText(i.clientName, bookingUrl(i.token, origin), company, settings?.companyPhone, i.customerId ? 'customer' : 'prospect'));
        sent.push(i.id);
      } catch (e: any) {
        failed.push({ id: i.id, error: String(e?.message ?? e).slice(0, 300) });
        if (sent.length === 0 && failed.length >= 2) break; // gateway down: stop early
      }
    }
  }

  const col = channel === 'email' ? 'emailSentAt' : 'smsSentAt';
  if (sent.length)
    await prisma.$executeRawUnsafe(`UPDATE "outreach_invites" SET "${col}" = now(), "lastError" = NULL WHERE "id" = ANY($1::text[])`, sent);
  for (const f of failed.slice(0, 5)) await prisma.outreachInvite.update({ where: { id: f.id }, data: { lastError: f.error } });

  return NextResponse.json({
    sent: sent.length,
    failed: failed.length,
    error: failed[0]?.error,
    remaining: failed.length && !sent.length ? 0 : pending.length - batch.length,
  });
}
