import { jsPDF } from 'jspdf';
import { formatMoney } from '@/lib/money';
import type { InvoiceDocumentData } from '@/components/billing/invoice-document';

/**
 * Builds a real, text-based PDF for Invoice/Estimate/Sales Receipt —
 * replacing the old Download PDF flow, which rendered the on-screen DOM
 * to a raster image (first via html2canvas, later html-to-image — see the
 * removed history notes in download-pdf-button.tsx) and embedded that
 * *picture* of the document into a PDF page. That approach could be made
 * to visually resemble a real print, round after round, but it could
 * never actually BE one: the "text" in a downloaded PDF was always
 * literally pixels, not characters — not selectable, not searchable, not
 * copy-pasteable, and needlessly large as a file. That's the root
 * complaint that finally ended the whack-a-mole (Session 22, round 7).
 *
 * This module hand-draws the same print layout using jsPDF's own text/
 * line primitives (the same approach already used, correctly, by
 * src/components/expenses/download-expense-pdf-button.tsx) — real glyphs,
 * real font, real page geometry, no screenshot anywhere in the pipeline.
 *
 * It takes the exact same `InvoiceDocumentData` shape the on-screen/print
 * `<InvoiceDocument>` component renders from, so a page builds ONE data
 * object and hands it to both — the print/PDF layouts can still diverge
 * in code (one is JSX+CSS, the other is direct PDF drawing — there's no
 * way around maintaining both), but the *data* can never drift, which was
 * never the case before this.
 *
 * Layout is a deliberate hand-translation of InvoiceDocument's print-
 * visible output only — the on-screen-only elements (`print:hidden`:
 * the subtotal/discount/tax breakdown, the customer-message box, the
 * "prices shown include/exclude tax" note) are correctly left out here
 * too, exactly as they're left out of an actual print. Font sizes convert
 * CSS px to PDF pt at the same 0.75pt/px ratio measured exact against
 * this app's real browser print output in Session 22 round 5. Page
 * margins (14mm top/bottom, 12mm sides) match the real `@page` print rule
 * in globals.css exactly. This is a close, presentable hand-translation
 * of the print layout, not a pixel-identical reproduction — real drawn
 * text can't be captured-and-pasted the way a screenshot was, so exact
 * pixel placement was traded for the much bigger win: this is now an
 * actual digital document.
 */

const MM_TO_PT = 2.834645669;
const MARGIN_TOP = 14 * MM_TO_PT;
const MARGIN_BOTTOM = 14 * MM_TO_PT;
const MARGIN_SIDE = 12 * MM_TO_PT;

// The document's own internal `p-8` (32px) padding inside the print area,
// converted at the same CSS-px-to-pt ratio as everything else here —
// applied on top of the page's own @page margin so section insets line
// up with where the real print puts them.
const PAD = 32 * 0.75; // 24pt

const PX = 0.75; // CSS px -> pt (exact, see Session 22 round 5)
// Every size is 1pt smaller than the original template (matches .doc-font in globals.css).
const FS = {
  xs: 12 * PX - 1, // 8
  sm: 14 * PX - 1, // 9.5
  lg: 18 * PX - 1, // 12.5
  xl: 20 * PX - 1, // 14
  xxxl: 30 * PX - 1, // 21.5
};

type RGB = [number, number, number];
const COLOR = {
  ink: [15, 23, 42] as RGB,
  slate400: [148, 163, 184] as RGB,
  slate500: [100, 116, 139] as RGB,
  slate600: [71, 85, 105] as RGB,
  slate800: [30, 41, 59] as RGB,
  slate200: [226, 232, 240] as RGB,
  brand600: [236, 47, 47] as RGB,
};

async function loadLogo(logoUrl: string): Promise<{ dataUrl: string; width: number; height: number } | null> {
  try {
    const serverSide = typeof FileReader === 'undefined' || typeof Image === 'undefined';
    if (serverSide && logoUrl.startsWith('data:')) {
      const m = /^data:(image\/[a-z+]+);base64,([A-Za-z0-9+/=]+)$/.exec(logoUrl);
      const dims = m ? imageSize(new Uint8Array(Buffer.from(m[2], 'base64'))) : null;
      return m && dims ? { dataUrl: logoUrl, width: dims.width, height: dims.height } : null;
    }
    const res = await fetch(logoUrl);
    if (!res.ok) return null;
    // Server side (Workers) there is no FileReader / Image: read the bytes
    // and take the size from the PNG / JPEG header instead.
    if (typeof FileReader === 'undefined' || typeof Image === 'undefined') {
      const bytes = new Uint8Array(await res.arrayBuffer());
      const dims = imageSize(bytes);
      if (!dims) return null;
      const mime = dims.type === 'png' ? 'image/png' : 'image/jpeg';
      return { dataUrl: `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`, width: dims.width, height: dims.height };
    }
    const blob = await res.blob();
    const dataUrl: string = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    const dims: { width: number; height: number } = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = reject;
      img.src = dataUrl;
    });
    return { dataUrl, ...dims };
  } catch {
    return null; // fall back to the text wordmark rather than fail the whole PDF
  }
}

/** Width/height from a PNG or JPEG header (no image decoding). */
function imageSize(b: Uint8Array): { type: 'png' | 'jpeg'; width: number; height: number } | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    return { type: 'png', width: dv.getUint32(16), height: dv.getUint32(20) };
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      const len = (b[i + 2] << 8) | b[i + 3];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { type: 'jpeg', height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8] };
      }
      i += 2 + len;
    }
  }
  return null;
}

// jsPDF's built-in fonts only cover the Windows-1252 character set. Anything
// outside it (CO₂, m², other symbols) used to break the spacing of the whole
// line, so such characters are swapped for their plain form (₂ → 2) or dropped.
const CP1252_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'.split(''));
export function pdfSafe(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c < 256 || CP1252_EXTRA.has(ch)) { out += ch; continue; }
    const plain = ch.normalize('NFKD').replace(/[^\x00-\xff]/g, '');
    out += plain || (ch === '≈' ? '~' : ch === '−' ? '-' : '');
  }
  return out;
}
function pdfSafeDeep<T>(v: T): T {
  if (typeof v === 'string') return pdfSafe(v) as unknown as T;
  if (Array.isArray(v)) return v.map(pdfSafeDeep) as unknown as T;
  if (v && typeof v === 'object' && !(v instanceof Uint8Array) && !(v instanceof Date)) {
    const o: any = {};
    for (const [k, x] of Object.entries(v as any)) o[k] = k === 'logoUrl' ? x : pdfSafeDeep(x);
    return o;
  }
  return v;
}

export async function buildDocumentPdf(rawDoc: InvoiceDocumentData): Promise<jsPDF> {
  const doc = pdfSafeDeep(rawDoc);
  const {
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
    totalLabel = 'Balance Due',
  } = doc;

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const contentX0 = MARGIN_SIDE + PAD;
  const contentX1 = pageWidth - MARGIN_SIDE - PAD;
  const contentWidth = contentX1 - contentX0;
  const contentBottom = pageHeight - MARGIN_BOTTOM - PAD;

  let y = MARGIN_TOP + PAD;

  function setColor(rgb: RGB) {
    pdf.setTextColor(rgb[0], rgb[1], rgb[2]);
  }
  function setDrawColor(rgb: RGB) {
    pdf.setDrawColor(rgb[0], rgb[1], rgb[2]);
  }
  function line(x1: number, y1: number, x2: number, y2: number, rgb: RGB, widthPt: number, dashed = false) {
    setDrawColor(rgb);
    pdf.setLineWidth(widthPt);
    if (dashed) pdf.setLineDashPattern([1.5, 1.5], 0);
    else pdf.setLineDashPattern([], 0);
    pdf.line(x1, y1, x2, y2);
  }
  function ensureRoom(neededHeight: number) {
    if (y + neededHeight > contentBottom) {
      pdf.addPage();
      y = MARGIN_TOP + PAD;
    }
  }

  // --- Header band: company name/address/contact left, logo (or wordmark) right ---
  const headerTop = y;
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(FS.lg);
  setColor(COLOR.ink);
  pdf.text(settings.companyName, contentX0, y + FS.lg);
  y += FS.lg + 4;

  pdf.setFont('courier', 'normal');
  pdf.setFontSize(FS.sm);
  setColor(COLOR.slate500);
  const addressLines = (settings.companyAddress ?? '').split('\n').filter(Boolean);
  for (const l of addressLines) {
    pdf.text(l, contentX0, y + FS.sm);
    y += FS.sm + 2;
  }
  if (settings.companyPhone) {
    pdf.text(settings.companyPhone, contentX0, y + FS.sm);
    y += FS.sm + 2;
  }
  if (settings.companyEmail) {
    pdf.text(settings.companyEmail, contentX0, y + FS.sm);
    y += FS.sm + 2;
  }

  // Logo / wordmark, right-aligned within the header band, vertically
  // spanning roughly the same block as the company info. Tailwind's h-24
  // is 6rem = 96px (NOT 24px — caught in Session 22 round 7 live
  // verification, where this first shipped as a postage-stamp-sized logo).
  const logoBoxHeight = 96 * PX; // 72pt
  if (settings.logoUrl) {
    const logo = await loadLogo(settings.logoUrl);
    if (logo) {
      const logoHeight = logoBoxHeight;
      const logoWidth = (logo.width / logo.height) * logoHeight;
      const format = logo.dataUrl.startsWith('data:image/png') ? 'PNG' : logo.dataUrl.startsWith('data:image/webp') ? 'WEBP' : 'JPEG';
      try {
        pdf.addImage(logo.dataUrl, format, contentX1 - logoWidth, headerTop, logoWidth, logoHeight);
      } catch {
        drawWordmark();
      }
    } else {
      drawWordmark();
    }
  } else {
    drawWordmark();
  }
  function drawWordmark() {
    const parts = settings.companyName.split(' ');
    const first = (parts[0] ?? '').toUpperCase();
    const rest = parts.slice(1).join(' ').toUpperCase();
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(FS.lg);
    const firstWidth = pdf.getTextWidth(first + ' ');
    const restWidth = pdf.getTextWidth(rest);
    const totalWidth = firstWidth + restWidth;
    setColor(COLOR.brand600);
    pdf.text(first, contentX1 - totalWidth, headerTop + FS.lg);
    setColor(COLOR.ink);
    pdf.text(rest, contentX1 - restWidth, headerTop + FS.lg);
  }

  y = Math.max(y, headerTop + logoBoxHeight) + PAD;

  // --- Document label + number row, with a heavy rule underneath ---
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(FS.xxxl);
  setColor(COLOR.ink);
  pdf.text(documentLabel.toUpperCase(), contentX0, y + FS.xxxl * 0.8);

  pdf.setFont('courier', 'normal');
  pdf.setFontSize(FS.xs);
  setColor(COLOR.slate400);
  pdf.text(`${documentLabel.toUpperCase()} NO.`, contentX1, y + FS.xs, { align: 'right' });
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(FS.lg);
  setColor(COLOR.brand600);
  pdf.text(documentNumber, contentX1, y + FS.xs + FS.lg + 2, { align: 'right' });

  y += Math.max(FS.xxxl, FS.xs + FS.lg + 6) + 10;
  line(contentX0, y, contentX1, y, COLOR.ink, 1.5);
  y += 18;

  // --- Bill To (left) / Date-Terms-Due-PO meta (right) ---
  const billToTop = y;
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(FS.xs);
  setColor(COLOR.slate400);
  pdf.text('BILL TO', contentX0, y + FS.xs);
  y += FS.xs + 5;

  pdf.setFont('courier', 'bold');
  pdf.setFontSize(FS.sm);
  setColor(COLOR.ink);
  pdf.text(customer.displayName, contentX0, y + FS.sm);
  y += FS.sm + 2;

  pdf.setFont('courier', 'normal');
  setColor(COLOR.slate500);
  for (const l of (customer.address ?? '').split('\n').filter(Boolean)) {
    pdf.text(l, contentX0, y + FS.sm);
    y += FS.sm + 2;
  }
  if (customer.phone) {
    pdf.text(customer.phone, contentX0, y + FS.sm);
    y += FS.sm + 2;
  }
  const billToBottom = y;

  // Right-hand meta block
  let metaY = billToTop;
  const metaRows: [string, string][] = [['Date', issueDate]];
  if (terms) metaRows.push(['Terms', terms]);
  if (dueDate) metaRows.push(['Due Date', dueDate]);
  if (poNumber) metaRows.push(['PO Number', poNumber]);
  for (const [label, value] of metaRows) {
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(FS.xs);
    setColor(COLOR.slate400);
    pdf.text(label.toUpperCase(), contentX1, metaY + FS.xs, { align: 'right' });
    metaY += FS.xs + 3;
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(FS.sm);
    setColor(COLOR.ink);
    pdf.text(value, contentX1, metaY + FS.sm, { align: 'right' });
    metaY += FS.sm + 6;
  }

  y = Math.max(billToBottom, metaY) + 20;

  // --- Line items table ---
  // The Activity (SKU) column is only shown when at least one line has a SKU.
  const showSku = lineItems.some((li) => !!li.sku);
  const skuW = showSku ? 60 : 0;
  const col = {
    sku: { x: contentX0, w: skuW },
    desc: { x: contentX0 + skuW, w: contentWidth - skuW - 46 - 85 - 90 },
  };
  const colQtyRight = contentX0 + skuW + col.desc.w + 46;
  const colRateRight = colQtyRight + 85;
  const colAmountRight = colRateRight + 90;

  function drawTableHeader() {
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(FS.xs);
    setColor(COLOR.slate500);
    if (showSku) pdf.text('ACTIVITY', col.sku.x, y + FS.xs);
    pdf.text('DESCRIPTION', col.desc.x, y + FS.xs);
    pdf.text('QTY', colQtyRight, y + FS.xs, { align: 'right' });
    pdf.text('RATE', colRateRight, y + FS.xs, { align: 'right' });
    pdf.text('AMOUNT', colAmountRight, y + FS.xs, { align: 'right' });
    y += FS.xs + 6;
    line(contentX0, y, contentX1, y, COLOR.slate800, 1.5);
    y += 10;
  }

  ensureRoom(FS.xs + 20);
  drawTableHeader();

  pdf.setFont('courier', 'normal');
  pdf.setFontSize(FS.sm);
  const descLineHeight = FS.sm + 3;
  for (const li of lineItems) {
    // Section heading (no qty, no price): bold, full width, ruled underneath.
    if (Number(li.quantity) === 0 && Number(li.unitPrice) === 0) {
      pdf.setFont('courier', 'bold');
      pdf.setFontSize(FS.sm);
      const hLines = pdf.splitTextToSize(li.description || '', contentWidth);
      const hHeight = 10 + hLines.length * descLineHeight + 6;
      if (y + hHeight + descLineHeight * 2 > contentBottom) {
        pdf.addPage();
        y = MARGIN_TOP + PAD;
        drawTableHeader();
        pdf.setFont('courier', 'bold');
        pdf.setFontSize(FS.sm);
      }
      y += 10;
      setColor(COLOR.ink);
      for (const hl of hLines) {
        pdf.text(hl, contentX0, y + FS.sm);
        y += descLineHeight;
      }
      y += 3;
      line(contentX0, y, contentX1, y, COLOR.slate400, 0.5);
      y += 6;
      pdf.setFont('courier', 'normal');
      continue;
    }
    const descLines = pdf.splitTextToSize(li.description || '', col.desc.w - 6);
    const rowHeight = Math.max(1, descLines.length) * descLineHeight + 8;

    if (y + rowHeight > contentBottom) {
      pdf.addPage();
      y = MARGIN_TOP + PAD;
      drawTableHeader();
      pdf.setFont('courier', 'normal');
      pdf.setFontSize(FS.sm);
    }

    const rowTop = y;
    pdf.setFont('courier', 'normal');
    pdf.setFontSize(FS.xs);
    setColor(COLOR.slate500);
    if (showSku && li.sku) pdf.text(li.sku, col.sku.x, rowTop + FS.xs);

    pdf.setFont('courier', 'normal');
    pdf.setFontSize(FS.sm);
    setColor(COLOR.ink);
    let dy = rowTop;
    for (const dl of descLines) {
      pdf.text(dl, col.desc.x, dy + FS.sm);
      dy += descLineHeight;
    }

    setColor(COLOR.ink);
    // Quantity 0 = description-only line: no qty / rate / amount printed.
    if (Number(li.quantity) !== 0) {
      pdf.text(li.quantity, colQtyRight, rowTop + FS.sm, { align: 'right' });
      pdf.text(formatMoney(li.unitPrice, currency), colRateRight, rowTop + FS.sm, { align: 'right' });
      pdf.setFont('courier', 'bold');
      pdf.text(formatMoney(li.lineTotal, currency), colAmountRight, rowTop + FS.sm, { align: 'right' });
    }

    y += rowHeight;
  }

  line(contentX0, y, contentX1, y, COLOR.slate800, 1.5);
  y += 20;

  // --- Payment Methods / TIN / Bank Details (left) and Total (right), side by side ---
  // Room for the Payment Methods block plus Total + one line per payment.
  ensureRoom(150 + (payments?.length ?? 0) * 17);
  const footerTop = y;
  const paymentBlockWidth = 220;
  const totalsBlockWidth = 220;

  let py = footerTop;
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(FS.xs);
  setColor(COLOR.slate600);
  pdf.text('PAYMENT METHODS', contentX0, py + FS.xs);
  py += FS.xs + 4;

  pdf.setFont('courier', 'normal');
  setColor(COLOR.slate500);
  const payLines = pdf.splitTextToSize(settings.paymentInstructions ?? '', paymentBlockWidth);
  for (const l of payLines) {
    pdf.text(l, contentX0, py + FS.xs);
    py += FS.xs + 3;
  }
  if (settings.taxRegistrationNumber) {
    py += 4;
    pdf.setFont('courier', 'bold');
    setColor(COLOR.slate600);
    pdf.text(`TIN: ${settings.taxRegistrationNumber}`, contentX0, py + FS.xs);
    py += FS.xs + 3;
  }
  if (settings.bankName) {
    py += 4;
    pdf.setFont('courier', 'bold');
    setColor(COLOR.slate600);
    pdf.text('BANK DETAILS', contentX0, py + FS.xs);
    py += FS.xs + 4;
    pdf.setFont('courier', 'normal');
    setColor(COLOR.slate500);
    const bankLines = [settings.bankName, settings.bankAccountName, settings.bankAccountNumber ? `Acc No.: ${settings.bankAccountNumber}` : null].filter(
      (l): l is string => !!l
    );
    for (const l of bankLines) {
      pdf.text(l, contentX0, py + FS.xs);
      py += FS.xs + 3;
    }
  }

  // Total block, right-aligned. When payments have been recorded, the Total
  // and each payment received print above the balance due so the paper/PDF
  // copy shows why the amount due is lower than the invoice total.
  const totalsX0 = contentX1 - totalsBlockWidth;
  line(totalsX0, footerTop, contentX1, footerTop, COLOR.slate200, 1);
  let totalsY = footerTop + 16;
  const hasPaid = amountPaid !== undefined && Number(amountPaid) > 0;
  const hasDiscount = Number(globalDiscountPercent) > 0 || lineItems.some((li) => Number(li.discountPercent) > 0);
  const rows: { label: string; value: string; bold?: boolean }[] = [
    { label: 'Subtotal', value: formatMoney(subtotal, currency) },
    {
      label: `Discount${Number(globalDiscountPercent) > 0 ? ` (${globalDiscountPercent}%)` : ''}`,
      value: `${hasDiscount ? '-' : ''}${formatMoney(discountTotal, currency)}`,
    },
    { label: 'Tax', value: formatMoney(taxTotal, currency) },
    { label: 'Total', value: formatMoney(total, currency), bold: true },
  ];
  if (hasPaid) {
    if (payments && payments.length > 0) {
      for (const p of payments) {
        rows.push({ label: `Payment ${p.date}`, value: `-${formatMoney(p.amount, currency)}` });
      }
    } else {
      rows.push({ label: 'Paid', value: `-${formatMoney(amountPaid!, currency)}` });
    }
  }
  if (creditApplied !== undefined && Number(creditApplied) > 0) {
    rows.push({ label: 'Credit applied', value: `-${formatMoney(creditApplied, currency)}` });
  }
  pdf.setFontSize(FS.xs);
  for (const r of rows) {
    pdf.setFont('courier', r.bold ? 'bold' : 'normal');
    setColor(r.bold ? COLOR.ink : COLOR.slate600);
    const valueWidth = pdf.getTextWidth(r.value);
    const labelMax = totalsBlockWidth - valueWidth - 8;
    const label = (pdf.splitTextToSize(r.label, labelMax)[0] as string) ?? r.label;
    pdf.text(label, totalsX0, totalsY + FS.xs);
    pdf.text(r.value, contentX1, totalsY + FS.xs, { align: 'right' });
    totalsY += FS.xs + 5;
  }
  totalsY += 4;
  line(totalsX0, totalsY, contentX1, totalsY, COLOR.slate200, 1);
  totalsY += 10;
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(FS.xs);
  setColor(COLOR.slate500);
  pdf.text(totalLabel.toUpperCase(), totalsX0, totalsY + FS.xl * 0.7);
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(FS.xl);
  setColor(COLOR.ink);
  pdf.text(formatMoney(balanceDue, currency), contentX1, totalsY + FS.xl * 0.7, { align: 'right' });

  y = Math.max(py, totalsY + FS.xl) + 30;

  // --- Footer thank-you line ---
  ensureRoom(40);
  line(contentX0, y, contentX1, y, COLOR.slate200, 1, true);
  y += 18;
  pdf.setFont('courier', 'normal');
  pdf.setFontSize(FS.xs);
  setColor(COLOR.slate400);
  pdf.text('Thanking you for your business!', (contentX0 + contentX1) / 2, y, { align: 'center' });

  return pdf;
}
