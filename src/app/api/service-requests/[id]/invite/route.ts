import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireRole } from '@/lib/api-auth';
import { newInviteToken, looksLikeEmail } from '@/lib/outreach-invites';

/**
 * Booking invite for a servicing request's client (same link / WhatsApp /
 * Email as Outreach). Reuses the client's invite for the request's month, or
 * creates one.
 */
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  const { error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  const sr = await prisma.serviceRequest.findUnique({ where: { id: params.id }, include: { customer: true, equipmentCounts: true } });
  if (!sr) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const d = sr.proposedDate;
  const campaign = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const clientKey = `c:${sr.customerId}`;
  const n = (cat: string) => sr.equipmentCounts.filter((c) => c.category === cat).reduce((s, c) => s + c.tentativeCount, 0);
  await prisma.$executeRawUnsafe(
    `INSERT INTO "outreach_invites" ("id","token","campaign","clientKey","customerId","clientName","phone","email","extinguishers","hoseReels","fireBlankets","detectors","otherItems")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     ON CONFLICT ("clientKey","campaign") DO UPDATE SET "dismissed" = false`,
    `oi${crypto.randomUUID().replace(/-/g, '').slice(0, 23)}`,
    newInviteToken(),
    campaign,
    clientKey,
    sr.customerId,
    sr.customer.displayName,
    sr.customer.phone,
    sr.customer.email,
    n('FIRE_EXTINGUISHER'),
    n('HOSE_REEL'),
    n('FIRE_BLANKET'),
    n('SMOKE_DETECTOR') + n('HEAT_DETECTOR'),
    sr.equipmentCounts.filter((c) => !['FIRE_EXTINGUISHER', 'HOSE_REEL', 'FIRE_BLANKET', 'SMOKE_DETECTOR', 'HEAT_DETECTOR'].includes(c.category)).reduce((s, c) => s + c.tentativeCount, 0)
  );
  const inv = await prisma.outreachInvite.findUnique({ where: { clientKey_campaign: { clientKey, campaign } } });
  const settings = await prisma.appSettings.findUnique({ where: { id: 1 }, select: { companyName: true, companyPhone: true } });
  return NextResponse.json({
    id: inv!.id,
    token: inv!.token,
    clientName: inv!.clientName,
    phone: sr.customer.phone || inv!.phone,
    email: sr.customer.email || inv!.email,
    hasEmail: looksLikeEmail(sr.customer.email || inv!.email),
    company: { name: settings?.companyName ?? 'Ignite Safety', phone: settings?.companyPhone ?? null },
  });
}
