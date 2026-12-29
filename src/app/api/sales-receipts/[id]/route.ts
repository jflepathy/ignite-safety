import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireRole } from '@/lib/api-auth';
import { computeDocumentTotals } from '@/lib/money';
import { z } from 'zod';
import { syncLedger } from '@/lib/ledger';
import { closedPeriodResponse } from '@/lib/period-lock';
import { insertSalesReceiptLines } from '@/lib/bulk-line-items';

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const { error } = await requireRole('ADMIN', 'SALES');
  if (error) return error;

  const receipt = await prisma.salesReceipt.findUnique({
    where: { id: params.id },
    include: { customer: true, lineItems: { include: { taxRate: true, shopItem: true } } },
  });
  if (!receipt) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(receipt);
}

const LineItemSchema = z.object({
  shopItemId: z.string().optional().nullable(),
  description: z.string().min(1),
  quantity: z.number().nonnegative(), // 0 = description-only line (Session 22, round 19)
  unitPrice: z.number().nonnegative(),
  discountPercent: z.number().min(0).max(100).default(0),
  taxRateId: z.string().optional().nullable(),
  taxRatePercent: z.number().min(0).max(100).default(0),
});

const UpdateSchema = z.object({
  customerId: z.string().min(1).optional(),
  paymentMethod: z.enum(['CASH', 'CARD', 'BANK_TRANSFER', 'CHEQUE', 'OTHER']).optional(),
  bankAccountId: z.string().optional().nullable(),
  notes: z.string().optional(),
  globalDiscountPercent: z.number().min(0).max(100).optional(),
  lineItems: z.array(LineItemSchema).min(1).optional(),
});

// A Sales Receipt has no draft/sent status (it records an already-completed,
// fully-paid sale), so editing only ever changes its own fields in place —
// there is no separate "save & send" step like Invoice has.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const { error } = await requireRole('ADMIN', 'SALES');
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
  const parsed = UpdateSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const data = parsed.data;

  const existing = await prisma.salesReceipt.findUnique({ where: { id: params.id } });
  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const locked = await closedPeriodResponse(existing.saleDate);
  if (locked) return locked;

  let totalsPatch = {};
  if (data.lineItems) {
    const totals = computeDocumentTotals(
      data.lineItems.map((li) => ({
        quantity: li.quantity,
        unitPrice: li.unitPrice,
        discountPercent: li.discountPercent,
        taxRatePercent: li.taxRatePercent,
      })),
      data.globalDiscountPercent ?? Number(existing.globalDiscountPercent)
    );
    // Sequential writes, not createMany()/a transaction -- the Neon HTTP
    // driver adapter can't run either (see src/app/api/invoices/route.ts).
    await prisma.salesReceiptLineItem.deleteMany({ where: { salesReceiptId: params.id } });
    await insertSalesReceiptLines(params.id, data.lineItems.map((li, idx) => ({ ...li, lineTotal: totals.lines[idx].lineTotal })));
    totalsPatch = {
      subtotal: totals.subtotal,
      globalDiscountPercent: data.globalDiscountPercent ?? Number(existing.globalDiscountPercent),
      discountTotal: totals.discountTotal,
      taxTotal: totals.taxTotal,
      total: totals.total,
    };
  }

  await prisma.salesReceipt.update({
    where: { id: params.id },
    data: {
      ...(data.customerId ? { customerId: data.customerId } : {}),
      ...(data.paymentMethod ? { paymentMethod: data.paymentMethod } : {}),
      ...(data.bankAccountId !== undefined ? { bankAccountId: data.bankAccountId || null } : {}),
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
      ...totalsPatch,
    },
  });
  const receipt = await prisma.salesReceipt.findUnique({
    where: { id: params.id },
    include: { lineItems: true, customer: true },
  });

  await syncLedger([{ type: 'SALES_RECEIPT', id: params.id }]);
  return NextResponse.json(receipt);
}
