'use client';

import SimpleDocForm, { PartyOption, ShopItemOption, TaxRateOption } from '@/components/shared/simple-doc-form';

const METHODS = ['CASH', 'CARD', 'BANK_TRANSFER', 'CHEQUE', 'OTHER'];

export default function SalesReceiptFormClient({
  customers,
  shopItems,
  taxRates,
  currency,
  bankAccounts = [],
  mode = 'create',
  recordId,
  initial,
}: {
  customers: PartyOption[];
  shopItems: ShopItemOption[];
  taxRates: TaxRateOption[];
  currency: string;
  /** Bank / cash accounts the money can go into; empty choice = Undeposited Funds. */
  bankAccounts?: { id: string; name: string }[];
  mode?: 'create' | 'edit';
  recordId?: string;
  initial?: {
    partyId?: string;
    lines?: { key: string; shopItemId: string | null; description: string; quantity: number; unitPrice: number; discountPercent?: number; taxRateId: string | null }[];
    extraValues?: Record<string, any>;
    globalDiscountPercent?: number;
  };
}) {
  return (
    <SimpleDocForm
      title="New Sales Receipt"
      partyLabel="Customer"
      parties={customers}
      shopItems={shopItems}
      taxRates={taxRates}
      currency={currency}
      apiUrl="/api/sales-receipts"
      redirectPath="/billing?tab=documents"
      printableDetailPath="/billing/sales-receipts"
      documentLabel="Sales Receipt"
      enablePartyCombobox
      enableDiscount
      printAfterSaveDefault
      mode={mode}
      recordId={recordId}
      initial={initial}
      extraFields={({ values, set }) => (
        <>
          <div>
            <label className="label">Payment Method</label>
            <select className="input" value={values.paymentMethod ?? 'CASH'} onChange={(e) => set('paymentMethod', e.target.value)}>
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {m.replace('_', ' ')}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Deposit to</label>
            <select className="input" value={values.bankAccountId ?? ''} onChange={(e) => set('bankAccountId', e.target.value)}>
              <option value="">Undeposited Funds (bank it later)</option>
              {bankAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
      buildExtraPayload={(v) => ({ paymentMethod: v.paymentMethod || 'CASH', bankAccountId: v.bankAccountId || null })}
      submitLabel="Save Sales Receipt"
    />
  );
}
