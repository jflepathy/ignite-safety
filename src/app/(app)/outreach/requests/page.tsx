import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { StatusBadge } from '@/components/status-badge';
import ConvertToWorkOrderButton from '@/components/outreach/convert-button';
import SortableTable from '@/components/shared/sortable';
import { formatDate } from '@/lib/format-date';
import { closeServicedRequests } from '@/lib/service-request-cleanup';
import RequestNotifyButtons from '@/components/outreach/request-notify-buttons';

export const dynamic = 'force-dynamic';

/**
 * Servicing requests pipeline: only requests not yet turned into a work order.
 * Converted (and cancelled) requests are kept under "Archived", so the same
 * job doesn't show here and in Work Orders.
 */
export default async function ServiceRequestsPage({ searchParams }: { searchParams: { show?: string } }) {
  const archived = searchParams.show === 'archived';
  // Requests whose client has since been serviced through another work order move to Archived.
  await closeServicedRequests().catch(() => 0);
  const [requests, counts] = await Promise.all([
    prisma.serviceRequest.findMany({
      where: { status: archived ? { in: ['CONVERTED', 'CANCELLED'] } : { in: ['NEW', 'SCHEDULED'] } },
      include: { customer: true, workOrder: { select: { id: true, woNumber: true } } },
      orderBy: { createdAt: 'desc' },
      take: 500,
    }),
    prisma.serviceRequest.groupBy({ by: ['status'], _count: true }),
  ]);

  // Servicing counters: this month and this year (Seychelles time).
  const now = new Date(Date.now() + 4 * 3600 * 1000);
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const monthStart = new Date(Date.UTC(y, m, 1));
  const monthEnd = new Date(Date.UTC(y, m + 1, 1));
  const yearStart = new Date(Date.UTC(y, 0, 1));
  const yearEnd = new Date(Date.UTC(y + 1, 0, 1));
  const stats: any[] = await prisma.$queryRawUnsafe(
    `SELECT
       (SELECT count(*)::int FROM servicing_batches WHERE "serviceDate" >= $1 AND "serviceDate" < $2) AS "monthDone",
       (SELECT coalesce(sum(extinguishers),0)::int FROM servicing_batches WHERE "serviceDate" >= $1 AND "serviceDate" < $2) AS "monthExt",
       (SELECT count(*)::int FROM work_orders WHERE "deletedAt" IS NULL AND status NOT IN ('COMPLETED','CANCELLED') AND "scheduledDate" >= $1 AND "scheduledDate" < $2) AS "monthBooked",
       (SELECT count(*)::int FROM service_requests WHERE status IN ('NEW','SCHEDULED') AND "proposedDate" >= $1 AND "proposedDate" < $2) AS "monthPipeline",
       (SELECT count(*)::int FROM servicing_batches WHERE "serviceDate" >= $3 AND "serviceDate" < $4) AS "yearDone",
       (SELECT coalesce(sum(extinguishers),0)::int FROM servicing_batches WHERE "serviceDate" >= $3 AND "serviceDate" < $4) AS "yearExt",
       (SELECT count(*)::int FROM work_orders WHERE "deletedAt" IS NULL AND status NOT IN ('COMPLETED','CANCELLED') AND "scheduledDate" >= $3 AND "scheduledDate" < $4) AS "yearBooked"`,
    monthStart,
    monthEnd,
    yearStart,
    yearEnd
  );
  const st = stats[0] ?? {};
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const stat = (label: string, value: number, sub?: string) => (
    <div className="card p-4">
      <p className="text-xs uppercase text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-ink-900">{value}</p>
      {sub && <p className="text-xs text-slate-400">{sub}</p>}
    </div>
  );
  const n = (s: string[]) => counts.filter((c) => s.includes(c.status)).reduce((a, c) => a + c._count, 0);

  const tab = (href: string, label: string, on: boolean) => (
    <Link
      href={href}
      className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${on ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
    >
      {label}
    </Link>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink-900">Servicing Requests</h1>
        <p className="text-sm text-slate-500">
          {archived ? 'Requests already turned into work orders (or cancelled).' : 'New requests waiting to be scheduled as work orders.'}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {stat(`${MONTHS[m]}: serviced`, st.monthDone ?? 0, `${st.monthExt ?? 0} F/Ext`)}
        {stat(`${MONTHS[m]}: booked`, st.monthBooked ?? 0, 'open work orders')}
        {stat(`${MONTHS[m]}: in pipeline`, st.monthPipeline ?? 0, 'requests not yet booked')}
        {stat(`${y}: serviced`, st.yearDone ?? 0, `${st.yearExt ?? 0} F/Ext`)}
        {stat(`${y}: still booked`, st.yearBooked ?? 0, 'open work orders')}
      </div>
      <div className="flex gap-2 border-b border-slate-200">
        {tab('/outreach/requests', `Pipeline (${n(['NEW', 'SCHEDULED'])})`, !archived)}
        {tab('/outreach/requests?show=archived', `Archived (${n(['CONVERTED', 'CANCELLED'])})`, archived)}
      </div>
      <div className="card overflow-x-auto">
        <SortableTable
          defaultSort={{ col: 0, dir: 'desc' }}
          empty={archived ? 'Nothing archived yet.' : 'No new servicing requests.'}
          columns={[
            { label: 'Request #', cellClassName: 'px-4 py-3 font-medium' },
            { label: 'Customer' },
            { label: 'Type' },
            { label: 'Proposed Date', cellClassName: 'px-4 py-3 text-slate-500' },
            { label: 'Region', cellClassName: 'px-4 py-3 text-slate-500' },
            { label: 'Status' },
            { label: archived ? 'Work Order' : '', sortable: archived, cellClassName: 'px-4 py-3 text-right', className: 'px-4 py-3 text-right' },
          ]}
          rows={requests.map((r) => ({
            key: r.id,
            sort: [r.createdAt.getTime(), r.customer.displayName, r.serviceType, r.proposedDate.getTime(), r.region, r.status, r.workOrder?.woNumber ?? null],
            cells: [
              r.requestNumber,
              r.customer.displayName,
              r.serviceType === 'ONSITE' ? 'Onsite' : 'Workshop',
              formatDate(r.proposedDate),
              r.region ?? '—',
              <StatusBadge key="s" status={r.status} />,
              r.workOrder ? (
                <Link key="w" href={`/work-orders/${r.workOrder.id}`} className="text-brand-700 hover:underline">
                  {r.workOrder.woNumber}
                </Link>
              ) : (
                <span key="c" className="inline-flex flex-wrap items-center justify-end gap-2">
                  <RequestNotifyButtons requestId={r.id} />
                  {r.status === 'NEW' && <ConvertToWorkOrderButton id={r.id} />}
                </span>
              ),
            ],
          }))}
        />
      </div>
    </div>
  );
}
