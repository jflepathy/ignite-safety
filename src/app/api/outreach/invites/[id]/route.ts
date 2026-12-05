import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireRole } from '@/lib/api-auth';
import { z } from 'zod';

/** Record that a one-tap WhatsApp / email / SMS link was opened for this invite, or remove an invite. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const { error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  const body = await req.json().catch(() => null);
  // Answer to "already serviced?": keep the client in this campaign, or take them out.
  if (body?.review === 'keep' || body?.review === 'remove') {
    await prisma.outreachInvite.update({
      where: { id: params.id },
      data: body.review === 'keep' ? { review: 'KEPT' } : { dismissed: true },
    });
    return NextResponse.json({ ok: true });
  }
  const parsed = z.object({ sent: z.enum(['whatsapp', 'sms', 'email']) }).safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'bad request' }, { status: 400 });
  await prisma.outreachInvite.update({
    where: { id: params.id },
    data:
      parsed.data.sent === 'whatsapp'
        ? { whatsappSentAt: new Date() }
        : parsed.data.sent === 'email'
          ? { emailSentAt: new Date() }
          : { smsSentAt: new Date() },
  });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const { error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  const inv = await prisma.outreachInvite.findUnique({ where: { id: params.id } });
  if (!inv) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (inv.bookedAt) return NextResponse.json({ error: 'Already booked' }, { status: 409 });
  // Marked, not deleted, so the next sync doesn't add the client back.
  await prisma.outreachInvite.update({ where: { id: params.id }, data: { dismissed: true } });
  return NextResponse.json({ ok: true });
}
