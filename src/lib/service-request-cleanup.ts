import { prisma } from '@/lib/prisma';

/**
 * Servicing requests still open (NEW / SCHEDULED) for a client who has since
 * been serviced through another work order are closed automatically, so they
 * don't sit in the pipeline next to the work order that did the job
 * (e.g. Le Domaine de Bacova: SR-2026-0012 left open while SR-2026-0022 /
 * WO-2026-0013 serviced them).
 *
 * "Serviced" = a servicing batch (recorded when a work order is completed) or
 * any work order raised for the same customer (not cancelled; dated by
 * completion, else schedule, else creation), from the day before the request
 * was created (or 60 days before its proposed date, for work orders) up to 60
 * days after its proposed date. Next year's requests are not affected.
 * One SQL statement (Workers subrequest budget). Returns how many were closed.
 */
export async function closeServicedRequests(): Promise<number> {
  return prisma.$executeRawUnsafe(`
    UPDATE "service_requests" s
       SET "status" = 'CANCELLED',
           "notes" = trim(both E'\\n' from coalesce(s."notes", '') || E'\\n' || 'Closed automatically: serviced / work order on ' || to_char(x.d, 'DD/MM/YYYY') || coalesce(' (' || x.ref || ')', '') || '.'),
           "updatedAt" = now()
      FROM (
        SELECT DISTINCT ON (s2.id) s2.id, e.d, e.ref
          FROM "service_requests" s2
          JOIN (
            SELECT b."customerId" c, b."serviceDate" d, b."sourceRef" ref, NULL::text sr FROM "servicing_batches" b WHERE b."customerId" IS NOT NULL
            UNION ALL
            SELECT w."customerId", coalesce(w."completedAt", w."scheduledDate", w."createdAt"), w."woNumber", w."serviceRequestId" FROM "work_orders" w
             WHERE w."status" <> 'CANCELLED' AND w."deletedAt" IS NULL
          ) e ON e.c = s2."customerId"
         WHERE s2."status" IN ('NEW', 'SCHEDULED')
           AND (e.sr IS NULL OR e.sr <> s2.id)
           AND (e.d >= s2."createdAt" - interval '1 day' OR e.ref LIKE 'WO-%' AND e.d >= s2."proposedDate" - interval '60 days')
           AND e.d <= s2."proposedDate" + interval '60 days'
         ORDER BY s2.id, e.d
      ) x
     WHERE s.id = x.id`);
}
