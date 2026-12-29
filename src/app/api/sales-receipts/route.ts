import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireRole } from '@/lib/api-auth';
import { nextDocumentNumber } from '@/lib/numbering';
import { computeDocumentTotals } from '@/lib/money';
import { createEquipmentForSoldLines } from '@/lib/equipment-from-sale';
import { z } from 'zod';
import { syncLedger } from '@/lib/ledger';
import { closedPeriodResponse } from '@/lib/period-lock';
import { insertSalesReceiptLines } from '@/lib/bulk-line-items';

export async function GET() {
  const { error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  const receipts = await prisma.salesReceipt.findMany({
    include: { customer: true, lineItems: true },
    orderBy: { saleDate: 'desc' },
  });
  return NextResponse.json(receipts);
}

const LineSchema = z.object({
  // Previously missing from this schema entirely — the New Sales Receipt
  // form has always sent shopItemId per line (see simple-doc-form.tsx),
  // but zod silently strips unrecognized keys, so no Sales Receipt line
  // item was ever actually linked back to its catalog item. Fixed here
  // (Session 22, round 14) as part of wiring up equipment-from-sale
  // tracking, which needs this link to know what was sold.
  shopItemId: z.string().optional().nullable(),
  description: z.string().min(1),
  quantity: z.number().nonnegative(), // 0 = description-only line (Session 22, round 19)
  unitPrice: z.number().nonnegative(),
  discountPercent: z.number().min(0).max(100).default(0),
  taxRateId: z.string().optional().nullable(),
  taxRatePercent: z.number().min(0).max(100).default(0),
});

const CreateSchema = z.object({
  customerId: z.string().min(1),
  paymentMethod: z.enum(['CASH', 'CARD', 'BANK_TRANSFER', 'CHEQUE', 'OTHER']).default('CASH'),
  // Bank / cash account the money went into; empty = Undeposited Funds.
  bankAccountId: z.string().optional().nullable(),
  notes: z.string().optional(),
  globalDiscountPercent: z.number().min(0).max(100).default(0),
  lineItems: z.array(LineSchema).min(1),
});

// A Sales Receipt records an immediate, fully-paid sale — unlike an
// Invoice it never carries an A/R balance.
export async function POST(req: NextRequest) {
  const { session, error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;
  const body = await req.json();
  // A line item with no shop item picked and no description typed is an
  // untouched blank row (most commonly the auto-added line beneath a
  // just-picked item) — drop it before validation instead of failing the
  // whole save on "String must contain at least 1 character(s)".
  if (Array.isArray((body as any)?.lineItems)) {
    (body as any).lineItems = (body as any).lineItems.filter(
      (l: any) => (l?.description ?? '').trim() !== '' || !!l?.shopItemId
    );
  }
  const parsed = CreateSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const data = parsed.data;
  const locked = await closedPeriodResponse(new Date());
  if (locked) return locked;

  const totals = computeDocumentTotals(data.lineItems, data.globalDiscountPercent);
  // Sales Receipts share the Invoice numbering counter (QuickBooks-style
  // combined sales-form numbering, per the 22 Sep 2026 QuickBooks migration
  // — see nextDocumentNumber() and the Session 9 project notes). This is
  // deliberate: 'invoiceNextSeq'/'invoicePrefix' is not a typo.
  const receiptNumber = await nextDocumentNumber('invoiceNextSeq', 'invoicePrefix');

  // Two-step create — the Neon HTTP adapter can't run the implicit
  // transaction a nested relational `create` normally needs (see the same
  // note in src/app/api/invoices/route.ts).
  const createdReceipt = await prisma.salesReceipt.create({
    data: {
      receiptNumber,
      customerId: data.customerId,
      paymentMethod: data.paymentMethod,
      bankAccountId: data.bankAccountId || null,
      subtotal: totals.subtotal,
      globalDiscountPercent: data.globalDiscountPercent,
      discountTotal: totals.discountTotal,
      taxTotal: totals.taxTotal,
      total: totals.total,
      notes: data.notes,
      createdById: session!.user.id,
    },
  });

  // createMany() also requires a transaction under the Neon HTTP adapter
  // (confirmed by direct testing — not just nested `create`), so rows go
  // in one at a time.
  await insertSalesReceiptLines(createdReceipt.id, data.lineItems.map((li, idx) => ({ ...li, lineTotal: totals.lines[idx].lineTotal })));

  // See the matching note in api/invoices/route.ts — a sold fire
  // extinguisher/blanket/hose reel/smoke or heat detector becomes a new
  // Equipment record so it's on the Outreach radar for next year's
  // service (Session 22, round 14).
  await createEquipmentForSoldLines({
    customerId: data.customerId,
    saleDate: createdReceipt.saleDate,
    lines: data.lineItems,
  });

  const receipt = await prisma.salesReceipt.findUnique({
    where: { id: createdReceipt.id },
    include: { lineItems: true, customer: true },
  });

  await syncLedger([{ type: 'SALES_RECEIPT', id: createdReceipt.id }]);
  return NextResponse.json(receipt ?? createdReceipt, { status: 201 });
}
