import { prisma } from '@/lib/prisma';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import PrintButton from '@/components/print-button';
import PrintOnLoad from '@/components/shared/print-on-load';
import InvoiceDocument, { type InvoiceDocumentData } from '@/components/billing/invoice-document';
import PrintCopies from '@/components/shared/print-copies';
import DownloadPdfButton from '@/components/shared/download-pdf-button';
import { formatDate } from '@/lib/format-date';
import { ensureShareToken } from '@/lib/share-token';
import ShareLinkButton from '@/components/shared/share-link-button';
import WhatsAppShareButton from '@/components/shared/whatsapp-share-button';

export default async function SalesReceiptDetailPage({ params }: { params: { id: string } }) {
  const [receipt, settings] = await Promise.all([
    prisma.salesReceipt.findUnique({
      where: { id: params.id },
      include: { customer: true, bankAccount: true, lineItems: { include: { taxRate: true, shopItem: true } } },
    }),
    prisma.appSettings.findUnique({ where: { id: 1 } }),
  ]);
  if (!receipt) notFound();
  const currency = settings?.currencyCode ?? 'SCR';
  const shareToken = await ensureShareToken('receipt', receipt.id, receipt.shareToken);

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
    documentLabel: 'Sales Receipt',
    documentNumber: receipt.receiptNumber,
    issueDate: formatDate(receipt.saleDate),
    customer: {
      displayName: receipt.customer.displayName,
      address: receipt.customer.address,
      phone: receipt.customer.phone,
    },
    lineItems: receipt.lineItems.map((li) => ({
      id: li.id,
      sku: li.shopItem?.sku ?? null,
      description: li.description,
      quantity: li.quantity.toString(),
      unitPrice: li.unitPrice.toString(),
      discountPercent: (li.discountPercent ?? 0).toString(),
      taxName: li.taxRate?.name ?? null,
      lineTotal: li.lineTotal.toString(),
    })),
    currency,
    subtotal: receipt.subtotal.toString(),
    discountTotal: (receipt.discountTotal ?? 0).toString(),
    globalDiscountPercent: (receipt.globalDiscountPercent ?? 0).toString(),
    taxTotal: receipt.taxTotal.toString(),
    total: receipt.total.toString(),
    amountPaid: receipt.total.toString(),
    balanceDue: '0',
  };

  return (
    <div className="space-y-6">
      <PrintOnLoad />
      <div className="flex items-center justify-between print:hidden">
        <div>
          <h1 className="text-2xl font-semibold text-ink-900">{receipt.receiptNumber}</h1>
          <div className="mt-1 flex items-center gap-2">
            <p className="text-sm text-slate-500">{receipt.customer.displayName}</p>
            <span className="badge bg-emerald-100 text-emerald-700">
              Paid via {receipt.paymentMethod.replace('_', ' ')}
            </span>
            <span className="badge bg-slate-100 text-slate-600">
              {receipt.bankAccount ? `Deposited to ${receipt.bankAccount.name}` : 'In Undeposited Funds'}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/billing?tab=documents" className="btn-secondary">
            ← Back
          </Link>
          <Link href={`/billing/sales-receipts/new?duplicateFrom=${receipt.id}`} className="btn-secondary">
            Duplicate
          </Link>
          <Link href={`/billing/sales-receipts/${receipt.id}/edit`} className="btn-secondary">
            Edit
          </Link>
          <ShareLinkButton path={`/share/receipt/${shareToken}`} />
          <WhatsAppShareButton
            phone={receipt.customer.phone}
            customerName={receipt.customer.displayName}
            documentLabel="sales receipt"
            documentNumber={receipt.receiptNumber}
            companyName={documentData.settings.companyName}
            path={`/share/receipt/${shareToken}`}
          />
          <PrintButton />
          <DownloadPdfButton document={documentData} fileName={receipt.receiptNumber} />
        </div>
      </div>

      <div className="print-area">
       <PrintCopies copies={1} id="pdf-document">
        <InvoiceDocument {...documentData} />
       </PrintCopies>
      </div>
    </div>
  );
}
