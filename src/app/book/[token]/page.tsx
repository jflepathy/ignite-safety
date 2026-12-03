import { prisma } from '@/lib/prisma';
import { notFound } from 'next/navigation';
import BookingWizard from '@/components/booking/booking-wizard';

// Public booking page reached from an outreach invite (link-only access).
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Book your servicing', robots: { index: false } };

export default async function BookPage({ params }: { params: { token: string } }) {
  const invite = await prisma.outreachInvite.findUnique({ where: { token: params.token } });
  if (!invite) notFound();
  if (!invite.openedAt) await prisma.outreachInvite.update({ where: { id: invite.id }, data: { openedAt: new Date() } }).catch(() => null);
  const [settings, customer, wo] = await Promise.all([
    prisma.appSettings.findUnique({ where: { id: 1 }, select: { companyName: true, companyPhone: true, companyAddress: true, logoUrl: true } }),
    invite.customerId
      ? prisma.customer.findUnique({ where: { id: invite.customerId }, select: { contactPerson: true, address: true, region: true, district: true, email: true, phone: true } })
      : null,
    invite.workOrderId ? prisma.workOrder.findUnique({ where: { id: invite.workOrderId }, select: { woNumber: true, scheduledDate: true, serviceType: true } }) : null,
  ]);
  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <div className="mb-6 flex items-center gap-3">
        {settings?.logoUrl && <img src={settings.logoUrl} alt="" className="h-12 w-auto" />}
        <div>
          <p className="text-lg font-semibold text-ink-900">{settings?.companyName ?? 'Ignite Safety'}</p>
          <p className="text-sm text-slate-500">Book your fire safety servicing</p>
        </div>
      </div>
      <BookingWizard
        token={invite.token}
        campaign={invite.campaign}
        company={{ name: settings?.companyName ?? 'Ignite Safety', phone: settings?.companyPhone ?? null, address: settings?.companyAddress ?? null }}
        prefill={{
          clientName: invite.clientName,
          contactPerson: customer?.contactPerson ?? '',
          phone: customer?.phone ?? invite.phone ?? '',
          email: customer?.email ?? invite.email ?? '',
          island: customer?.region ?? '',
          district: customer?.district ?? '',
          address: customer?.address ?? '',
          extinguishers: invite.extinguishers,
          hoseReels: invite.hoseReels,
          fireBlankets: invite.fireBlankets,
          detectors: invite.detectors,
          other: invite.otherItems,
        }}
        booked={wo ? { woNumber: wo.woNumber, date: wo.scheduledDate?.toISOString() ?? null, serviceType: wo.serviceType } : null}
      />
    </div>
  );
}
