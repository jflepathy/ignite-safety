import { prisma } from '@/lib/prisma';
import { buildDocumentPdf } from '@/lib/pdf/build-document-pdf';
import { estimateDocumentData, documentSettings } from '@/lib/document-data';
import { paymentLinesForDocument } from '@/lib/payment-lines';
import { ensureShareToken } from '@/lib/share-token';
import { formatDate } from '@/lib/format-date';
import type { InvoiceDocumentData } from '@/components/billing/invoice-document';

/**
 * Ready-to-send email for an invoice or a quote (estimate): recipient,
 * subject, message and the PDF soft copy. Used by "Draft in Outlook".
 */
export type DocumentEmail = {
  to: string | null;
  customerName: string;
  number: string;
  subject: string;
  html: string;
  text: string;
  fileName: string;
  pdfBase64: string;
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/** Plain-text version of the message (for mail apps that don't show HTML). */
export function htmlToText(html: string) {
  return html
    .replace(/<a href="([^"]+)">[^<]*<\/a>/g, '$1')
    .replace(/<br\s*\/?>/g, '\n')
    .replace(/<\/p>/g, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const money = (n: any) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function pdfBase64(data: InvoiceDocumentData, origin: string) {
  // The logo may be stored as a site-relative path; the server needs a full URL to fetch it.
  const logo = data.settings.logoUrl;
  if (logo && logo.startsWith('/')) data = { ...data, settings: { ...data.settings, logoUrl: `${origin}${logo}` } };
  const pdf = await buildDocumentPdf(data);
  return Buffer.from(pdf.output('arraybuffer') as ArrayBuffer).toString('base64');
}

function message(greeting: string, lines: string[], link: string | null, linkLabel: string, company: string, phone: string | null) {
  return `<div style="font-family:Calibri,Arial,sans-serif;font-size:11pt">
<p>${esc(greeting)}</p>
${lines.map((l) => `<p>${l}</p>`).join('\n')}
${link ? `<p>${esc(linkLabel)}: <a href="${link}">${link}</a></p>` : ''}
<p>Kind regards,<br>${esc(company)}${phone ? `<br>${esc(phone)}` : ''}</p>
</div>`;
}

export async function invoiceEmail(id: string, origin: string): Promise<DocumentEmail | null> {
  const [invoice, settings] = await Promise.all([
    prisma.invoice.findUnique({
      where: { id },
      include: { customer: true, lineItems: { include: { taxRate: true, shopItem: true }, orderBy: { sortOrder: 'asc' } }, payments: true },
    }),
    prisma.appSettings.findUnique({ where: { id: 1 } }),
  ]);
  if (!invoice || invoice.deletedAt) return null;
  const currency = settings?.currencyCode ?? 'SCR';
  const company = settings?.companyName ?? 'Ignite Safety';
  const data: InvoiceDocumentData = {
    settings: documentSettings(settings),
    documentNumber: invoice.invoiceNumber,
    issueDate: formatDate(invoice.issueDate),
    dueDate: invoice.dueDate ? formatDate(invoice.dueDate) : null,
    poNumber: invoice.poNumber,
    terms: invoice.terms,
    customer: { displayName: invoice.customer.displayName, address: invoice.customer.address, phone: invoice.customer.phone },
    lineItems: invoice.lineItems.map((li) => ({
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
    subtotal: invoice.subtotal.toString(),
    discountTotal: invoice.discountTotal.toString(),
    globalDiscountPercent: invoice.globalDiscountPercent.toString(),
    taxTotal: invoice.taxTotal.toString(),
    total: invoice.total.toString(),
    amountPaid: invoice.amountPaid.toString(),
    creditApplied: invoice.creditApplied.toString(),
    payments: paymentLinesForDocument(invoice.payments as any),
    balanceDue: invoice.balanceDue.toString(),
    taxInclusive: invoice.taxInclusive,
    customerMessage: invoice.customerMessage,
  };
  const token = await ensureShareToken('invoice', invoice.id, invoice.shareToken);
  const link = token ? `${origin}/share/invoice/${token}` : null;
  const due = Number(invoice.balanceDue);
  const lines = [
    `Please find attached invoice <b>${esc(invoice.invoiceNumber)}</b> for ${esc(currency)} ${money(invoice.total)}.`,
    due > 0 && due < Number(invoice.total) ? `The balance due is ${esc(currency)} ${money(due)}.` : '',
    due > 0 && invoice.dueDate ? `Payment is due by ${formatDate(invoice.dueDate)}.` : '',
    due <= 0 ? 'This invoice is fully paid, thank you.' : 'Thank you for your business.',
  ].filter(Boolean);
  const html = message(`Dear ${invoice.customer.contactPerson || invoice.customer.displayName},`, lines, link, 'You can also view it online', company, settings?.companyPhone ?? null);
  return {
    to: invoice.customer.email,
    customerName: invoice.customer.displayName,
    number: invoice.invoiceNumber,
    subject: `Invoice ${invoice.invoiceNumber} from ${company}`,
    html,
    text: htmlToText(html),
    fileName: `Invoice ${invoice.invoiceNumber}.pdf`,
    pdfBase64: await pdfBase64(data, origin),
  };
}

export async function estimateEmail(id: string, origin: string): Promise<DocumentEmail | null> {
  const [estimate, settings] = await Promise.all([
    prisma.estimate.findUnique({
      where: { id },
      include: { customer: true, lineItems: { include: { taxRate: true, shopItem: true }, orderBy: { sortOrder: 'asc' } } },
    }),
    prisma.appSettings.findUnique({ where: { id: 1 } }),
  ]);
  if (!estimate || (estimate as any).deletedAt) return null;
  const currency = settings?.currencyCode ?? 'SCR';
  const company = settings?.companyName ?? 'Ignite Safety';
  const token = await ensureShareToken('estimate', estimate.id, estimate.shareToken);
  const link = token ? `${origin}/share/estimate/${token}` : null;
  const lines = [
    `Please find attached our quotation <b>${esc(estimate.estimateNumber)}</b> for ${esc(currency)} ${money(estimate.total)}.`,
    estimate.expiryDate ? `This quotation is valid until ${formatDate(estimate.expiryDate)}.` : '',
    'Please let us know if you would like to go ahead or if you have any questions.',
  ].filter(Boolean);
  const html = message(`Dear ${estimate.customer.contactPerson || estimate.customer.displayName},`, lines, link, 'You can also view it online', company, settings?.companyPhone ?? null);
  return {
    to: estimate.customer.email,
    customerName: estimate.customer.displayName,
    number: estimate.estimateNumber,
    subject: `Quotation ${estimate.estimateNumber} from ${company}`,
    html,
    text: htmlToText(html),
    fileName: `Quotation ${estimate.estimateNumber}.pdf`,
    pdfBase64: await pdfBase64(estimateDocumentData(estimate, settings), origin),
  };
}
