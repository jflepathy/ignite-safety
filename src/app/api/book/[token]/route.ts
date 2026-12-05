import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { z } from 'zod';
import { nextDocumentNumber } from '@/lib/numbering';
import { sendEmail } from '@/lib/email';
import { ISLANDS, ZONE_LABEL, isWorkingDay, onsiteChargeApplies, serviceTypeFor, zoneDays, zoneOf } from '@/lib/booking-zones';
import { looksLikeEmail, esc } from '@/lib/outreach-invites';
import { formatDate } from '@/lib/format-date';

/**
 * Public booking from an outreach invite link (no login; the token is the
 * credential). Creates the customer if the client was only a prospect, a
 * Service Request with the equipment counts, and a Work Order marked
 * source = CLIENT_BOOKING on the chosen date, unassigned.
 */
const Schema = z.object({
  clientName: z.string().trim().min(2).max(200),
  contactPerson: z.string().trim().max(200).optional().default(''),
  phone: z.string().trim().min(7).max(60),
  email: z.string().trim().max(200).optional().default(''),
  island: z.enum(ISLANDS.map((i) => i.value) as [string, ...string[]]),
  district: z.string().trim().max(100).optional().default(''),
  address: z.string().trim().min(3).max(500),
  extinguishers: z.number().int().min(0).max(999),
  hoseReels: z.number().int().min(0).max(999),
  fireBlankets: z.number().int().min(0).max(999),
  detectors: z.number().int().min(0).max(999),
  other: z.number().int().min(0).max(999),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().trim().max(1000).optional().default(''),
  serviceType: z.enum(['WORKSHOP', 'ONSITE']).optional(),
});

const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });

export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  const invite = await prisma.outreachInvite.findUnique({ where: { token: params.token } });
  if (!invite) return bad('This booking link is not valid.', 404);
  if (invite.bookedAt) return bad('This link has already been used to book. Please contact us to change your booking.', 409);
  const parsed = Schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return bad('Please check the form: some details are missing.');
  const d = parsed.data;
  if (d.email && !looksLikeEmail(d.email)) return bad('Please check the email address.');
  if (d.extinguishers + d.hoseReels + d.fireBlankets + d.detectors + d.other === 0) return bad('Please enter at least one item to service.');

  const [y, m, day] = d.date.split('-').map(Number);
  const when = new Date(Date.UTC(y, m - 1, day));
  const today = new Date();
  const tomorrow = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + 1);
  if (when.getTime() < tomorrow || !isWorkingDay(y, m - 1, day)) return bad('Please pick a working day from tomorrow onwards.');

  // Workshop is recommended for small quantities but the client may choose onsite;
  // larger quantities or fixed equipment are always onsite.
  const serviceType =
    d.serviceType ?? serviceTypeFor({ extinguishers: d.extinguishers, hoseReels: d.hoseReels, detectors: d.detectors });
  const itemCount = d.extinguishers + d.hoseReels + d.fireBlankets + d.detectors + d.other;
  const travelCharge = serviceType === 'ONSITE' && onsiteChargeApplies(itemCount);
  const zone = zoneOf(d.island, d.district);
  const reserved = zone ? zoneDays(zone, y, m - 1) : null;
  const specialDate = serviceType === 'ONSITE' && reserved && (day < reserved.from || day > reserved.to);

  // ---- customer ----
  let customerId = invite.customerId;
  if (customerId) {
    const c = await prisma.customer.findUnique({ where: { id: customerId } });
    if (!c || c.deletedAt) customerId = null;
    else {
      // Fill in what we didn't have; never overwrite existing details.
      await prisma.customer.update({
        where: { id: c.id },
        data: {
          phone: c.phone || d.phone,
          email: c.email || d.email || undefined,
          contactPerson: c.contactPerson || d.contactPerson || undefined,
          address: c.address || d.address,
          region: c.region || d.island,
          district: c.district || d.district || undefined,
        },
      });
    }
  }
  if (!customerId) {
    const c = await prisma.customer.create({
      data: {
        displayName: d.clientName,
        contactPerson: d.contactPerson || undefined,
        phone: d.phone,
        email: d.email || undefined,
        address: d.address,
        region: d.island,
        district: d.district || undefined,
        notes: 'Added when the client booked servicing online (outreach invite).',
      },
    });
    customerId = c.id;
    // Remember the customer on the invite straight away, so a retry after a failure reuses it.
    await prisma.outreachInvite.update({ where: { id: invite.id }, data: { customerId } });
    // Raw SQL: updateMany needs a transaction, which the Neon HTTP adapter can't do.
    await prisma.$executeRawUnsafe(
      `UPDATE "servicing_batches" SET "customerId" = $1 WHERE "customerId" IS NULL AND left("dedupeKey", length($2)) = $2`,
      customerId,
      `${invite.clientKey}|`
    );
  }

  // ---- service request + work order ----
  const islandLabel = ISLANDS.find((i) => i.value === d.island)?.label ?? d.island;
  const location = [d.district, d.address].filter(Boolean).join(' - ');
  const noteLines = [
    'Booked by the client online (outreach invite).',
    d.contactPerson ? `Contact: ${d.contactPerson}, ${d.phone}` : `Phone: ${d.phone}`,
    zone ? `Area: ${ZONE_LABEL[zone]}` : null,
    specialDate ? `Special date: outside the reserved ${ZONE_LABEL[zone!]} week (${reserved!.from}-${reserved!.to}) - please confirm with the client.` : null,
    d.other ? `Other items: ${d.other}` : null,
    travelCharge ? `Client chose onsite with ${itemCount} item${itemCount === 1 ? '' : 's'}: travel charge Rs 50-150 applies (told to the client).` : null,
    d.notes ? `Client notes: ${d.notes}` : null,
  ].filter(Boolean);

  const requestNumber = await nextDocumentNumber('serviceRequestNextSeq', 'serviceRequestPrefix');
  const sr = await prisma.serviceRequest.create({
    data: {
      requestNumber,
      customerId,
      serviceType,
      proposedDate: when,
      region: d.island,
      district: d.district || null,
      locationDetails: location,
      notes: noteLines.join('\n'),
      status: 'CONVERTED',
    },
  });
  const counts: [string, number][] = [
    ['FIRE_EXTINGUISHER', d.extinguishers],
    ['HOSE_REEL', d.hoseReels],
    ['FIRE_BLANKET', d.fireBlankets],
    ['SMOKE_DETECTOR', d.detectors],
    ['OTHER', d.other],
  ];
  for (const [category, n] of counts) {
    if (n > 0) await prisma.serviceRequestEquipmentCount.create({ data: { serviceRequestId: sr.id, category: category as any, tentativeCount: n } });
  }

  const woNumber = await nextDocumentNumber('workOrderNextSeq', 'workOrderPrefix');
  const wo = await prisma.workOrder.create({
    data: {
      woNumber,
      customerId,
      serviceRequestId: sr.id,
      serviceType,
      status: 'SCHEDULED',
      scheduledDate: when,
      region: d.district ? `${islandLabel} - ${d.district}` : islandLabel,
      locationDetails: location,
      source: 'CLIENT_BOOKING',
    },
  });
  await prisma.workOrderHistoryEntry.create({
    data: { workOrderId: wo.id, action: 'CREATED', detail: `Booked online by ${d.contactPerson || d.clientName}${specialDate ? ' (special date - to confirm)' : ''}`, byUserName: 'Client (online booking)' },
  });
  await prisma.outreachInvite.update({
    where: { id: invite.id },
    data: { bookedAt: new Date(), workOrderId: wo.id, customerId, clientName: d.clientName, phone: d.phone, email: d.email || invite.email },
  });

  // ---- confirmations (best effort) ----
  const settings = await prisma.appSettings.findUnique({ where: { id: 1 } });
  const company = settings?.companyName ?? 'Ignite Safety';
  const what = serviceType === 'WORKSHOP' ? `drop-off at our Shop${settings?.companyAddress ? ` (${settings.companyAddress})` : ''}` : `onsite visit at ${location}`;
  const items = counts.filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k.replace(/_/g, ' ').toLowerCase()}${n > 1 ? 's' : ''}`).join(', ');
  try {
    if (d.email) {
      await sendEmail({
        to: d.email,
        subject: `Servicing booked for ${formatDate(when)} - ${company}`,
        text: `Thank you ${d.contactPerson || d.clientName}. Your servicing is booked for ${formatDate(when)}: ${what}. Items: ${items}. Reference ${woNumber}.${specialDate ? ' We will contact you to confirm this date.' : ''} - ${company}${settings?.companyPhone ? ` ${settings.companyPhone}` : ''}`,
        html: `<p>Thank you ${esc(d.contactPerson || d.clientName)}.</p><p>Your servicing is booked for <b>${formatDate(when)}</b>: ${esc(what)}.<br>Items: ${items}.<br>Reference: ${woNumber}</p>${specialDate ? '<p>We will contact you to confirm this date.</p>' : ''}<p>${company}${settings?.companyPhone ? `<br>${settings.companyPhone}` : ''}</p>`,
      });
    }
  } catch {
    /* confirmation email is best effort */
  }
  try {
    if (settings?.companyEmail) {
      await sendEmail({
        to: settings.companyEmail,
        subject: `New online booking ${woNumber}: ${d.clientName} on ${formatDate(when)}`,
        text: `${d.clientName} booked ${serviceType === 'WORKSHOP' ? 'a drop-off at our Shop' : 'an onsite visit'} for ${formatDate(when)}. Items: ${items}.\n${noteLines.join('\n')}\nWork order: ${req.nextUrl.origin}/work-orders/${wo.id}`,
        html: `<p><b>${esc(d.clientName)}</b> booked ${serviceType === 'WORKSHOP' ? 'a drop-off at our Shop' : 'an onsite visit'} for <b>${formatDate(when)}</b>.</p><p>Items: ${items}<br>${noteLines.map((l) => esc(l!)).join('<br>')}</p><p><a href="${req.nextUrl.origin}/work-orders/${wo.id}">Open work order ${woNumber}</a></p>`,
      });
    }
  } catch {
    /* best effort */
  }

  return NextResponse.json({ ok: true, woNumber, date: d.date, serviceType, specialDate: !!specialDate }, { status: 201 });
}
