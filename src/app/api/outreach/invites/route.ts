import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireRole } from '@/lib/api-auth';
import { z } from 'zod';
import { loadBatchClients } from '@/lib/servicing-batches';
import { newInviteToken, smsGatewayConfigured, mobileE164, looksLikeEmail } from '@/lib/outreach-invites';

const CAMPAIGN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Invites for one campaign month, with booking status. */
export async function GET(req: NextRequest) {
  const { error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  const campaign = req.nextUrl.searchParams.get('campaign') ?? '';
  if (!CAMPAIGN.test(campaign)) return NextResponse.json({ error: 'campaign must be YYYY-MM' }, { status: 400 });
  const invites = await prisma.outreachInvite.findMany({ where: { campaign }, orderBy: { clientName: 'asc' } });
  const woIds = invites.map((i) => i.workOrderId).filter(Boolean) as string[];
  const wos = woIds.length
    ? await prisma.workOrder.findMany({ where: { id: { in: woIds } }, select: { id: true, woNumber: true, scheduledDate: true, serviceType: true } })
    : [];
  const woMap = new Map(wos.map((w) => [w.id, w]));
  // Show the customer's current phone / email (they may have been added after the invite was created).
  const custIds = [...new Set(invites.map((i) => i.customerId).filter(Boolean))] as string[];
  const custs = custIds.length ? await prisma.customer.findMany({ where: { id: { in: custIds } }, select: { id: true, phone: true, email: true } }) : [];
  const custMap = new Map(custs.map((c) => [c.id, c]));
  const live = (i: (typeof invites)[number]) => {
    const c = i.customerId ? custMap.get(i.customerId) : null;
    return { phone: c?.phone || i.phone, email: c?.email || i.email };
  };
  const settings = await prisma.appSettings.findUnique({ where: { id: 1 }, select: { companyName: true, companyPhone: true } });
  return NextResponse.json({
    company: { name: settings?.companyName ?? 'Ignite Safety', phone: settings?.companyPhone ?? null },
    smsGateway: smsGatewayConfigured(),
    emailReady: !!process.env.RESEND_API_KEY,
    invites: invites.map((i) => ({
      ...i,
      ...live(i),
      hasMobile: !!mobileE164(live(i).phone),
      hasEmail: looksLikeEmail(live(i).email),
      workOrder: i.workOrderId ? woMap.get(i.workOrderId) ?? null : null,
    })),
  });
}

/**
 * Create invites for every servicing-batch client whose latest batch fell in
 * the campaign's calendar month (any year). Clients already invited for this
 * campaign are skipped, so it is safe to run again after new imports.
 */
export async function POST(req: NextRequest) {
  const { error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  const parsed = z.object({ campaign: z.string().regex(CAMPAIGN), keys: z.array(z.string()).optional() }).safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: 'campaign must be YYYY-MM' }, { status: 400 });
  const { campaign, keys } = parsed.data;
  const month0 = Number(campaign.slice(5)) - 1;

  const clients = (await loadBatchClients()).filter(
    (c) => new Date(c.latest.batchMonth).getUTCMonth() === month0 && (!keys || keys.includes(c.key))
  );
  let created = 0;
  for (let i = 0; i < clients.length; i += 150) {
    const chunk = clients.slice(i, i + 150);
    const params: any[] = [];
    const rows = chunk.map((c) => {
      const v = [
        `oi${crypto.randomUUID().replace(/-/g, '').slice(0, 23)}`,
        newInviteToken(),
        campaign,
        c.key,
        c.customerId,
        c.clientName,
        c.phone,
        c.email,
        c.latest.extinguishers,
        c.latest.hoseReels,
        c.latest.fireBlankets,
        c.latest.detectors,
        c.latest.otherItems,
        new Date(c.latest.batchMonth),
      ];
      const b = params.length;
      params.push(...v);
      return `(${v.map((_, k) => `$${b + k + 1}`).join(',')})`;
    });
    created += await prisma.$executeRawUnsafe(
      `INSERT INTO "outreach_invites" ("id","token","campaign","clientKey","customerId","clientName","phone","email","extinguishers","hoseReels","fireBlankets","detectors","otherItems","lastServiceMonth")
       VALUES ${rows.join(',')} ON CONFLICT ("clientKey","campaign") DO NOTHING`,
      ...params
    );
  }
  return NextResponse.json({ created, eligible: clients.length });
}
