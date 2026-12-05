import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireRole } from '@/lib/api-auth';
import { z } from 'zod';
import { computeCampaign } from '@/lib/servicing-campaign';
import { newInviteToken, smsGatewayConfigured, mobileE164, looksLikeEmail } from '@/lib/outreach-invites';

const CAMPAIGN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Invites for one campaign month, with booking status. */
export async function GET(req: NextRequest) {
  const { error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  const campaign = req.nextUrl.searchParams.get('campaign') ?? '';
  if (!CAMPAIGN.test(campaign)) return NextResponse.json({ error: 'campaign must be YYYY-MM' }, { status: 400 });
  const invites = await prisma.outreachInvite.findMany({ where: { campaign, dismissed: false }, orderBy: { clientName: 'asc' } });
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
      review: i.review && i.review !== 'KEPT' ? i.review : null,
      hasMobile: !!mobileE164(live(i).phone),
      hasEmail: looksLikeEmail(live(i).email),
      workOrder: i.workOrderId ? woMap.get(i.workOrderId) ?? null : null,
    })),
  });
}

/**
 * Sync the campaign's invite list with who is actually due (see
 * lib/servicing-campaign.ts): adds due clients, flags unclear ones for the
 * user to check, and takes out clients already serviced this cycle (if no
 * message was sent to them yet). Safe to run every time the month is opened.
 */
export async function POST(req: NextRequest) {
  const { error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  const parsed = z.object({ campaign: z.string().regex(CAMPAIGN) }).safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: 'campaign must be YYYY-MM' }, { status: 400 });
  const { campaign } = parsed.data;

  const res = await computeCampaign(campaign);
  const toAdd = [...res.due.map((c) => ({ ...c, note: null as string | null })), ...res.query];
  let created = 0;
  for (let i = 0; i < toAdd.length; i += 150) {
    const chunk = toAdd.slice(i, i + 150);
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
        c.lot.extinguishers,
        c.lot.hoseReels,
        c.lot.fireBlankets,
        c.lot.detectors,
        c.lot.otherItems,
        c.lot.date,
        c.note,
      ];
      const b = params.length;
      params.push(...v);
      return `(${v.map((_, k) => `$${b + k + 1}`).join(',')})`;
    });
    created += await prisma.$executeRawUnsafe(
      `INSERT INTO "outreach_invites" ("id","token","campaign","clientKey","customerId","clientName","phone","email","extinguishers","hoseReels","fireBlankets","detectors","otherItems","lastServiceMonth","review")
       VALUES ${rows.join(',')} ON CONFLICT ("clientKey","campaign") DO NOTHING`,
      ...params
    );
  }

  // Existing invites: flag / take out what changed since they were created.
  const existing = await prisma.outreachInvite.findMany({ where: { campaign, bookedAt: null, dismissed: false } });
  const covered = new Map(res.covered.map((c) => [c.key, c.note]));
  const query = new Map(res.query.map((c) => [c.key, c.note]));
  const listed = new Set(toAdd.map((c) => c.key));
  const dismiss: string[] = [];
  const flag: [string, string][] = [];
  for (const inv of existing) {
    const sent = !!(inv.emailSentAt || inv.smsSentAt || inv.whatsappSentAt);
    if (covered.has(inv.clientKey)) {
      if (!sent) dismiss.push(inv.id);
      else if (inv.review == null) flag.push([inv.id, `Already serviced? ${covered.get(inv.clientKey)}`]);
    } else if (query.has(inv.clientKey) && inv.review !== 'KEPT' && inv.review !== query.get(inv.clientKey)) {
      flag.push([inv.id, query.get(inv.clientKey)!]);
    } else if (!listed.has(inv.clientKey) && !sent) {
      dismiss.push(inv.id);
    }
  }
  if (dismiss.length) await prisma.$executeRawUnsafe(`UPDATE "outreach_invites" SET "dismissed" = true WHERE "id" = ANY($1::text[])`, dismiss);
  for (const [id, note] of flag.slice(0, 30)) await prisma.outreachInvite.update({ where: { id }, data: { review: note } });

  return NextResponse.json({ created, due: res.due.length, toCheck: res.query.length, alreadyServiced: res.covered.length, removed: dismiss.length });
}
