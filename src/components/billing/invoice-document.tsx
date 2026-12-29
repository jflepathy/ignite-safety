import { formatMoney } from '@/lib/money';
import type { DocumentPayment } from '@/lib/payment-lines';

export type LineItem = {
  id: string;
  sku: string | null;
  description: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxName: string | null;
  lineTotal: string;
};

export type Settings = {
  companyName: string;
  companyAddress: string | null;
  companyPhone: string | null;
  companyEmail: string | null;
  taxRegistrationNumber: string | null;
  logoUrl: string | null;
  paymentInstructions: string | null;
  bankName: string | null;
  bankAccountName: string | null;
  bankAccountNumber: string | null;
};

/**
 * The full data shape this document is built from. Exported so a page can
 * build ONE object and hand it to both `InvoiceDocument` (the on-screen/
 * print rendering) and `buildDocumentPdf` (the real, downloadable, text-
 * based PDF — see src/lib/pdf/build-document-pdf.ts) — one data source feeding
 * two renderers, so they can't silently drift apart the way the previous
 * screenshot-based Download PDF button always risked (Session 22 round 7).
 */
export type InvoiceDocumentData = {
  settings: Settings;
  documentLabel?: string;
  documentNumber: string;
  issueDate: string;
  dueDate?: string | null;
  poNumber?: string | null;
  terms?: string | null;
  customer: { displayName: string; address: string | null; phone: string | null };
  lineItems: LineItem[];
  currency: string;
  subtotal: string;
  discountTotal: string;
  globalDiscountPercent: string;
  taxTotal: string;
  total: string;
  amountPaid?: string;
  /** Credit notes applied to this invoice (reduces the balance). */
  creditApplied?: string;
  /** Payments received, printed under the total (date, method, amount). */
  payments?: DocumentPayment[];
  balanceDue: string;
  taxInclusive?: boolean;
  customerMessage?: string | null;
  totalLabel?: string;
  showTaxNote?: boolean;
};

/**
 * The canonical printable invoice layout, aligned to the company's
 * designated print/PDF template: company header + wordmark, BILL TO /
 * document-meta two-column block, ACTIVITY/DESCRIPTION/QTY/RATE/AMOUNT
 * line-item table, a dashed rule, a bold total line, a Payment Methods +
 * TIN footer block, and a closing "Thanking you for your business!" line.
 *
 * Used by both the authenticated invoice detail page and the public
 * unauthenticated share-link page so the two never drift apart. Wrap this
 * component in an element with class="print-area" to get clean, chrome-free
 * printing (see globals.css).
 *
 * Session 22 (round 2): this used to carry separate "screen" and "print"
 * looks for several elements — a tinted/gradient header band, a shaded
 * Bill To box, zebra-striped rows, a dark filled total block, rounded
 * card corners — shown on screen but stripped down via `print:*` classes
 * only when actually printed. The user found that inconsistent and asked
 * for one uniform, simple look everywhere (screen, print, and downloaded
 * PDF alike), matching the plain printed template. All of that shading
 * was removed outright rather than conditionally hidden, so there is no
 * longer a "screen version" and "print version" to keep in sync — what
 * you see on screen is byte-for-byte what prints and what downloads.
 */
/** A line with no quantity and no price is a section heading on the document. */
export function isHeadingLine(li: { quantity: string; unitPrice: string }) {
  return Number(li.quantity) === 0 && Number(li.unitPrice) === 0;
}

export default function InvoiceDocument({
  settings,
  documentLabel = 'INVOICE',
  documentNumber,
  issueDate,
  dueDate,
  poNumber,
  terms,
  customer,
  lineItems,
  currency,
  subtotal,
  discountTotal,
  globalDiscountPercent,
  taxTotal,
  total,
  amountPaid,
  creditApplied,
  payments,
  balanceDue,
  taxInclusive,
  customerMessage,
  totalLabel = 'Balance Due',
  showTaxNote = true,
}: {
  settings: Settings;
  documentLabel?: string;
  documentNumber: string;
  issueDate: string;
  dueDate?: string | null;
  poNumber?: string | null;
  terms?: string | null;
  customer: { displayName: string; address: string | null; phone: string | null };
  lineItems: LineItem[];
  currency: string;
  subtotal: string;
  discountTotal: string;
  globalDiscountPercent: string;
  taxTotal: string;
  total: string;
  amountPaid?: string;
  creditApplied?: string;
  payments?: DocumentPayment[];
  balanceDue: string;
  taxInclusive?: boolean;
  customerMessage?: string | null;
  /** Label shown above the bold total figure — e.g. "Total" reads better
   * than "Balance Due" on a document (like an Estimate) that isn't an
   * amount owed yet. Defaults to "Balance Due" for Invoice/Sales Receipt. */
  totalLabel?: string;
  /** The small "Prices shown include/exclude tax" note under the totals
   * block. Off by default is not the default — this defaults to shown,
   * matching existing Invoice/Sales Receipt behavior; pass false to hide
   * it (e.g. on the Estimate, per request). */
  showTaxNote?: boolean;
}) {
  const showSku = lineItems.some((li) => !!li.sku);
  const hasDiscount = Number(globalDiscountPercent) > 0 || lineItems.some((li) => Number(li.discountPercent) > 0);
  const hasPaid = amountPaid !== undefined && Number(amountPaid) > 0;

  return (
    <div className="doc-font bg-white text-ink-900" style={{ fontFamily: '"Courier New", Courier, monospace' }}>
      {/* Company header band */}
      <div className="flex items-start justify-between gap-6 border-b border-slate-100 bg-white p-8">
        <div>
          <p className="text-lg font-bold tracking-tight">{settings.companyName}</p>
          <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-slate-500">{settings.companyAddress}</p>
          <p className="text-sm text-slate-500">{settings.companyPhone}</p>
          <p className="text-sm text-slate-500">{settings.companyEmail}</p>
        </div>
        {settings.logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={settings.logoUrl} alt={settings.companyName} className="h-24 object-contain" />
        ) : (
          <div className="flex items-center gap-2 text-2xl font-bold tracking-wide">
            <span className="text-brand-600">{settings.companyName.split(' ')[0]?.toUpperCase()}</span>
            <span className="h-8 w-px bg-slate-300" />
            <span className="text-ink-900">{settings.companyName.split(' ').slice(1).join(' ').toUpperCase()}</span>
          </div>
        )}
      </div>

      <div className="p-8">
        <div className="mb-6 flex items-start justify-between border-b-2 border-ink-900 pb-4">
          <p className="text-3xl font-bold uppercase tracking-wide">{documentLabel}</p>
          <div className="text-right">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{documentLabel} No.</p>
            <p className="text-lg font-bold text-brand-600">{documentNumber}</p>
          </div>
        </div>

        <div className="mb-6 grid grid-cols-1 gap-6 sm:grid-cols-2">
          <div className="text-sm">
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">Bill To</p>
            <p className="font-semibold text-ink-900">{customer.displayName}</p>
            <p className="whitespace-pre-line text-slate-500">{customer.address}</p>
            <p className="text-slate-500">{customer.phone}</p>
          </div>
          <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 self-start text-sm sm:justify-self-end">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">Date</span>
            <span className="text-right font-medium sm:text-left">{issueDate}</span>
            {terms && (
              <>
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">Terms</span>
                <span className="text-right font-medium sm:text-left">{terms}</span>
              </>
            )}
            {dueDate && (
              <>
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">Due Date</span>
                <span className="text-right font-medium sm:text-left">{dueDate}</span>
              </>
            )}
            {poNumber && (
              <>
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">PO Number</span>
                <span className="text-right font-medium sm:text-left">{poNumber}</span>
              </>
            )}
          </div>
        </div>

        {customerMessage && (
          <p className="mb-6 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600 print:hidden">
            {customerMessage}
          </p>
        )}

        <table className="w-full text-sm">
          <thead>
            <tr className="border-b-2 border-slate-800 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              {showSku && <th className="py-2 pr-2">Activity</th>}
              <th className="py-2 pr-2">Description</th>
              <th className="py-2 pr-2 text-right">Qty</th>
              <th className="py-2 pr-2 text-right">Rate</th>
              <th className="py-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {lineItems.map((li) =>
              isHeadingLine(li) ? (
                // A line with no quantity and no price is a section heading:
                // shown bold across the table, with nothing in the money columns.
                <tr key={li.id} className="border-b border-slate-200">
                  <td colSpan={showSku ? 5 : 4} className="pb-1.5 pr-0 pt-5 align-top font-semibold text-ink-900">
                    {li.description}
                  </td>
                </tr>
              ) : (
              <tr key={li.id}>
                {showSku && <td className="py-2.5 pl-0 pr-2 align-top font-mono text-xs text-slate-500">{li.sku ?? ''}</td>}
                <td className="py-2.5 pr-2 align-top">
                  {li.description}
                  {(Number(li.discountPercent) > 0 || li.taxName) && (
                    <span className="ml-1 text-xs text-slate-400 print:hidden">
                      {Number(li.discountPercent) > 0 && `(${li.discountPercent}% disc.) `}
                      {li.taxName && `[${li.taxName}]`}
                    </span>
                  )}
                </td>
                {/* A quantity of 0 marks a description-only line (a note on the
                    document): no qty, rate or amount is shown for it. */}
                <td className="py-2.5 pr-2 text-right align-top">{Number(li.quantity) === 0 ? '' : li.quantity}</td>
                <td className="py-2.5 pr-2 text-right align-top">{Number(li.quantity) === 0 ? '' : formatMoney(li.unitPrice, currency)}</td>
                <td className="py-2.5 pr-0 text-right align-top font-medium">{Number(li.quantity) === 0 ? '' : formatMoney(li.lineTotal, currency)}</td>
              </tr>
              )
            )}
          </tbody>
          <tbody>
            <tr>
              <td colSpan={showSku ? 5 : 4} className="border-t-2 border-slate-800 p-0" />
            </tr>
          </tbody>
        </table>

        <div className="mt-6 flex flex-col-reverse gap-6 sm:flex-row sm:items-start sm:justify-between">
          <div className="max-w-xs text-xs leading-relaxed text-slate-500">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-600">Payment Methods</p>
            <p className="whitespace-pre-line">{settings.paymentInstructions}</p>
            {settings.taxRegistrationNumber && <p className="mt-2 font-medium text-slate-600">TIN: {settings.taxRegistrationNumber}</p>}
            {settings.bankName && (
              <div className="mt-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">Bank Details</p>
                <p className="whitespace-pre-line">
                  {settings.bankName}
                  {settings.bankAccountName && `\n${settings.bankAccountName}`}
                  {settings.bankAccountNumber && `\nAcc No.: ${settings.bankAccountNumber}`}
                </p>
              </div>
            )}
          </div>

          <div className="w-full space-y-1 text-sm sm:w-72">
            {/* Full breakdown on screen, print and PDF alike: Subtotal,
                Discount, Tax, Total, any payments received, then Balance Due. */}
            <div className="space-y-1">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span>{formatMoney(subtotal, currency)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Discount{Number(globalDiscountPercent) > 0 ? ` (${globalDiscountPercent}%)` : ''}</span>
                <span>{hasDiscount ? '-' : ''}{formatMoney(discountTotal, currency)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>Tax</span>
                <span>{formatMoney(taxTotal, currency)}</span>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-1 font-semibold text-ink-900">
                <span>Total</span>
                <span>{formatMoney(total, currency)}</span>
              </div>
              {hasPaid &&
                (payments && payments.length > 0 ? (
                  payments.map((p, i) => (
                    <div key={i} className="flex justify-between text-slate-600">
                      <span>Payment {p.date}</span>
                      <span>-{formatMoney(p.amount, currency)}</span>
                    </div>
                  ))
                ) : (
                  <div className="flex justify-between text-slate-600">
                    <span>Paid</span>
                    <span>-{formatMoney(amountPaid!, currency)}</span>
                  </div>
                ))}
              {creditApplied !== undefined && Number(creditApplied) > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Credit applied</span>
                  <span>-{formatMoney(creditApplied, currency)}</span>
                </div>
              )}
            </div>
            <div className="flex items-center justify-between border-t border-slate-200 py-3">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{totalLabel}</span>
              <span className="text-xl font-bold text-ink-900">{formatMoney(balanceDue, currency)}</span>
            </div>
          </div>
        </div>

        {showTaxNote && taxTotal !== undefined && (
          <p className="mt-2 text-right text-xs text-slate-400 print:hidden">
            Prices shown {taxInclusive ? 'include' : 'exclude'} tax.
          </p>
        )}

        <p className="mt-10 border-t border-dashed border-slate-200 pt-6 text-center text-xs text-slate-400">
          Thanking you for your business!
        </p>
      </div>
    </div>
  );
}
