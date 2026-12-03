import { prisma } from '@/lib/prisma';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { StatusBadge } from '@/components/status-badge';
import PrintButton from '@/components/print-button';
import PrintOnLoad from '@/components/shared/print-on-load';
import InvoiceDocument, { type InvoiceDocumentData } from '@/components/billing/invoice-document';
import DownloadPdfButton from '@/components/shared/download-pdf-button';
import DeleteRecordButton from '@/components/shared/delete-record-button';
import ConvertEstimateButtons from '@/components/billing/convert-estimate-buttons';
import { formatDate } from '@/lib/format-date';
import { ensureShareToken } from '@/lib/share-token';
import ShareLinkButton from '@/components/shared/share-link-button';
import WhatsAppShareButton from '@/components/shared/whatsapp-share-button';
import OutlookDraftButton from '@/components/shared/outlook-draft-button';

export default async function EstimateDetailPage({ params }: { params: { id: string } }) {
  const [estimate, settings, session] = await Promise.all([
    prisma.estimate.findUnique({
      where: { id: params.id },
      include: {
        customer: true,
        lineItems: { include: { taxRate: true, shopItem: true }, orderBy: { sortOrder: 'asc' } },
      },
    }),
    prisma.appSettings.findUnique({ where: { id: 1 } }),
    getServerSession(authOptions),
  ]);
  if (!estimate) notFound();
  const isAdmin = session?.user.role === 'ADMIN';
  const canConvert = session?.user.role === 'ADMIN' || session?.user.role === 'SALES';
  const currency = settings?.currencyCode ?? 'SCR';
  const shareToken = await ensureShareToken('estimate', estimate.id, estimate.shareToken);

  const documentData: InvoiceDocumentData = {
    settings: {
      companyName: settings?.companyName ?? 'Ignite Safety',
      companyAddress: settings?.companyAddress ?? null,
      companyPhone: settings?.companyPhone ?? null,
      companyEmail: settings?.companyEmail ?? null,
      taxRegistrationNumber: settings?.taxRegistrationNumber ?? null,
      logoUrl: settings?.logoUrl ?? null,
      paymentInstructions: settings?.paymentInstructions ?? null,
      bankName: settings?.bankName ?? null,
      bankAccountName: settings?.bankAccountName ?? null,
      bankAccountNumber: settings?.bankAccountNumber ?? null,
    },
    documentLabel: 'Estimate',
    documentNumber: estimate.estimateNumber,
    issueDate: formatDate(estimate.issueDate),
    customer: {
      displayName: estimate.customer.displayName,
      address: estimate.customer.address,
      phone: estimate.customer.phone,
    },
    lineItems: estimate.lineItems.map((li) => ({
      id: li.id,
      sku: li.shopItem?.sku ?? null,
      description: li.description,
      quantity: li.quantity.toString(),
      unitPrice: li.unitPrice.toString(),
      discountPercent: li.discountPercent.toString(),
      taxName: li.taxRate?.name ?? null,
      lineTotal: li.lineTotal.toString(),
    })),
    currency,
    subtotal: estimate.subtotal.toString(),
    discountTotal: estimate.discountTotal.toString(),
    globalDiscountPercent: estimate.globalDiscountPercent.toString(),
    taxTotal: estimate.taxTotal.toString(),
    total: estimate.total.toString(),
    balanceDue: estimate.total.toString(),
    taxInclusive: estimate.taxInclusive,
    customerMessage: estimate.customerMessage,
    totalLabel: 'Total',
    showTaxNote: false,
  };

  return (
    <div className="space-y-6">
      <PrintOnLoad />
      <div className="flex flex-col gap-4 print:hidden xl:flex-row xl:items-start xl:justify-between">
        <div className="shrink-0">
          <h1 className="text-2xl font-semibold text-ink-900">{estimate.estimateNumber}</h1>
          <div className="mt-1 flex items-center gap-2">
            <StatusBadge status={estimate.status} />
            <span className="text-sm text-slate-500">{estimate.customer.displayName}</span>
            {estimate.expiryDate && (
              <span className="text-xs text-slate-400">Valid until {formatDate(estimate.expiryDate)}</span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 xl:justify-end [&_.btn-primary]:whitespace-nowrap [&_.btn-secondary]:whitespace-nowrap">
          <Link href="/billing?tab=estimates" className="btn-secondary">
            ← Back
          </Link>
          <Link href={`/billing/estimates/new?duplicateFrom=${estimate.id}`} className="btn-secondary">
            Duplicate
          </Link>
          {estimate.status !== 'CONVERTED' && (
            <Link href={`/billing/estimates/${estimate.id}/edit`} className="btn-secondary">
              Edit
            </Link>
          )}
          <OutlookDraftButton type="estimate" id={estimate.id} customerEmail={estimate.customer.email} />
          <ShareLinkButton path={`/share/estimate/${shareToken}`} />
          <WhatsAppShareButton
            phone={estimate.customer.phone}
            customerName={estimate.customer.displayName}
            documentLabel="estimate"
            documentNumber={estimate.estimateNumber}
            companyName={documentData.settings.companyName}
            path={`/share/estimate/${shareToken}`}
          />
          <PrintButton />
          <DownloadPdfButton document={documentData} fileName={estimate.estimateNumber} />
          {canConvert && estimate.status !== 'CONVERTED' && (
            <ConvertEstimateButtons estimateId={estimate.id} currency={currency} />
          )}
          {isAdmin && (
            <DeleteRecordButton
              apiUrl={`/api/estimates/${estimate.id}`}
              recordLabel={estimate.estimateNumber}
              redirectTo="/billing?tab=estimates"
            />
          )}
        </div>
      </div>

      <div className="print-area" id="pdf-document">
        <InvoiceDocument {...documentData} />
      </div>
    </div>
  );
}
