import { prisma } from '@/lib/prisma';
import { addMonths, differenceInCalendarDays } from 'date-fns';
import { clientKeyOf } from '@/lib/servicing-batches';

/**
 * Who is due for servicing in a campaign month, taking into account what has
 * already been serviced this cycle.
 *
 * A client can have several "lots" a year (e.g. Creole Travel Services:
 * January, July, December …). For campaign month M of year Y, each client's
 * lot is their most recent servicing batch in calendar month M before Y-M.
 * The lot is already covered when a later servicing (a batch, which the app
 * records when a work order is completed, or an invoice with servicing lines)
 * happened around its anniversary:
 *
 *  - within 31 days of the anniversary                       -> covered
 *  - client is serviced once a year (one lot) and any later
 *    servicing at least 5 months after the lot              -> covered
 *  - within 75 days with a similar number of items, and that
 *    servicing isn't one of the client's other regular months -> covered
 *  - otherwise, within 75 days, or a similar number of items
 *    within 150 days                                        -> ask the user
 *  - otherwise                                              -> due
 */

export type CampaignClient = {
  key: string;
  customerId: string | null;
  clientName: string;
  phone: string | null;
  email: string | null;
  lot: { date: Date; extinguishers: number; hoseReels: number; fireBlankets: number; detectors: number; otherItems: number };
};
export type CampaignResult = {
  due: CampaignClient[];
  query: (CampaignClient & { note: string })[];
  covered: { key: string; note: string }[];
};

type Ev = { date: Date; total: number; ext: number; label: string; future?: boolean };

const total = (b: { extinguishers: number; hoseReels: number; fireBlankets: number; detectors: number; otherItems: number }) =>
  b.extinguishers + b.hoseReels + b.fireBlankets + b.detectors + b.otherItems;
const similar = (a: number, b: number) => Math.abs(a - b) <= Math.max(2, 0.3 * Math.max(a, b));
const d2 = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
const SERVICE_LINE = /extinguish|f\/?ext|servic|refill|recharg|hose ?reel|blanket|detector/i;

export async function computeCampaign(campaign: string, now = new Date()): Promise<CampaignResult> {
  const [y, m] = campaign.split('-').map(Number);
  const month0 = m - 1;
  const start = new Date(Date.UTC(y, month0, 1));

  const [batches, invoices, workOrders] = await Promise.all([
    prisma.servicingBatch.findMany({
      include: { customer: { select: { displayName: true, phone: true, email: true, deletedAt: true } } },
      orderBy: { serviceDate: 'asc' },
    }),
    // Invoices raised in the app (since the QuickBooks migration) with servicing lines also count as servicing.
    prisma.invoice.findMany({
      where: { status: { in: ['SENT', 'PARTIAL', 'PAID', 'OVERDUE'] }, deletedAt: null, issueDate: { gte: new Date('2026-09-22T00:00:00Z') } },
      select: { customerId: true, issueDate: true, invoiceNumber: true, lineItems: { select: { description: true, quantity: true } } },
    }),
    // A work order raised (even if not done yet) means the client is being serviced: clear them as soon as it exists.
    prisma.workOrder.findMany({
      where: { deletedAt: null, status: { not: 'CANCELLED' }, createdAt: { gte: new Date('2026-09-22T00:00:00Z') } },
      select: { customerId: true, woNumber: true, status: true, scheduledDate: true, completedAt: true, createdAt: true },
    }),
  ]);

  const byClient = new Map<string, typeof batches>();
  const keyOfCustomer = new Map<string, string>();
  for (const b of batches) {
    const k = clientKeyOf(b.dedupeKey);
    if (!byClient.has(k)) byClient.set(k, []);
    byClient.get(k)!.push(b);
    if (b.customerId) keyOfCustomer.set(b.customerId, k);
  }
  const invEvents = new Map<string, Ev[]>();
  for (const inv of invoices) {
    const k = keyOfCustomer.get(inv.customerId);
    if (!k) continue;
    const lines = inv.lineItems.filter((l) => SERVICE_LINE.test(l.description));
    if (!lines.length) continue;
    const n = lines.reduce((s, l) => s + Number(l.quantity), 0);
    const ext = lines.filter((l) => /extinguish|f\/?ext/i.test(l.description)).reduce((s, l) => s + Number(l.quantity), 0);
    if (!invEvents.has(k)) invEvents.set(k, []);
    invEvents.get(k)!.push({ date: inv.issueDate, total: n, ext, label: `invoice ${inv.invoiceNumber}` });
  }

  const woEvents = new Map<string, Ev[]>();
  for (const w of workOrders) {
    const k = keyOfCustomer.get(w.customerId);
    if (!k) continue;
    const date = w.completedAt ?? w.scheduledDate ?? w.createdAt;
    if (!woEvents.has(k)) woEvents.set(k, []);
    woEvents.get(k)!.push({ date, total: 0, ext: 0, label: `work order ${w.woNumber}${w.status === 'COMPLETED' ? '' : ', booked'}`, future: true } as Ev);
  }

  const out: CampaignResult = { due: [], query: [], covered: [] };
  for (const [key, list] of byClient) {
    const before = list.filter((b) => b.serviceDate < start);
    const lots = before.filter((b) => b.batchMonth.getUTCMonth() === month0);
    if (!lots.length) continue;
    const lot = lots[lots.length - 1];
    const latest = list[list.length - 1];
    // An old lot (2+ years) that the client hasn't kept, while still being serviced in other months: not this month's client.
    if (differenceInCalendarDays(start, lot.serviceDate) > 730 && latest.serviceDate > lot.serviceDate) continue;
    const cust = latest.customer && !latest.customer.deletedAt ? latest.customer : null;
    const client: CampaignClient = {
      key,
      customerId: cust ? latest.customerId : null,
      clientName: cust?.displayName ?? latest.clientName,
      phone: cust?.phone ?? list.map((b) => b.phone).filter(Boolean).pop() ?? null,
      email: cust?.email ?? null,
      lot: { date: lot.serviceDate, extinguishers: lot.extinguishers, hoseReels: lot.hoseReels, fireBlankets: lot.fireBlankets, detectors: lot.detectors, otherItems: lot.otherItems },
    };

    // Client's regular months (more than one lot a year?)
    const lotMonths = new Set(list.map((b) => b.batchMonth.getUTCMonth()));
    const sorted = list.map((b) => b.serviceDate.getTime()).sort((a, b) => a - b);
    const annualOnly = sorted.every((t, i) => i === 0 || t - sorted[i - 1] > 300 * 86400000);

    const anniversary = addMonths(lot.serviceDate, 12);
    const lotTotal = total(lot);
    const allEvents: (Ev & { ownLot: boolean; future?: boolean })[] = [
      ...list.filter((b) => b.serviceDate > lot.serviceDate).map((b) => ({
        date: b.serviceDate,
        total: total(b),
        ext: b.extinguishers,
        label: b.source === 'APP' ? `work order ${b.sourceRef ?? ''}`.trim() : b.sourceRef ? `${b.sourceRef}` : 'servicing',
        // Another regular month of this client (seen in an earlier year too)?
        ownLot:
          b.batchMonth.getUTCMonth() !== month0 &&
          list.some((o) => o !== b && o.batchMonth.getUTCMonth() === b.batchMonth.getUTCMonth() && o.serviceDate.getUTCFullYear() < b.serviceDate.getUTCFullYear()),
      })),
      ...(invEvents.get(key) ?? []).filter((e) => e.date > lot.serviceDate).map((e) => ({ ...e, ownLot: false })),
      ...(woEvents.get(key) ?? []).filter((e) => e.date > lot.serviceDate).map((e) => ({ ...e, ownLot: false })),
    ];
    // Work orders may be booked for a future date; other servicing must have happened already.
    const events = allEvents.filter((e) => differenceInCalendarDays(e.date, lot.serviceDate) >= 150 && (e.future || e.date <= now));

    let verdict: 'due' | 'query' | 'covered' = 'due';
    let note = '';
    let noteDist = Infinity;
    for (const e of events.sort((a, b) => a.date.getTime() - b.date.getTime())) {
      const dist = Math.abs(differenceInCalendarDays(e.date, anniversary));
      const match = similar(lotTotal, e.total);
      const what = e.total ? `${e.ext || e.total} ${e.ext ? 'F/Ext' : 'items'} on ${d2(e.date)} (${e.label})` : `on ${d2(e.date)} (${e.label})`;
      if (dist <= 31 || annualOnly || (dist <= 75 && match && !e.ownLot)) {
        verdict = 'covered';
        note = `Serviced ${what}`;
        break;
      }
      if (dist <= 75 || (match && dist <= 150 && !e.ownLot)) {
        // Explain using the servicing closest to the anniversary.
        if (dist < noteDist) {
          noteDist = dist;
          verdict = 'query';
          note = `Last ${MONTHS[month0]} servicing: ${lot.extinguishers} F/Ext on ${d2(lot.serviceDate)}. Serviced ${what} — was that this ${MONTHS[month0]} servicing done early/late?`;
        }
      }
    }
    if (verdict === 'covered') out.covered.push({ key, note });
    else if (verdict === 'query') out.query.push({ ...client, note });
    else out.due.push(client);
  }
  return out;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
