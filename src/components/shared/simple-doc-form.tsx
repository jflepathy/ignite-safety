'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import CustomerCombobox from '@/components/shared/customer-combobox';
import ItemCombobox from '@/components/shared/item-combobox';
import { duplicateLine, useLineDrag } from '@/lib/use-line-drag';
import { computeDocumentTotals } from '@/lib/money';

export type PartyOption = { id: string; name: string };
export type ShopItemOption = { id: string; sku: string; name: string; unitPrice: string };
export type TaxRateOption = { id: string; name: string; ratePercent: string };

type Line = {
  key: string;
  shopItemId: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  discountPercent?: number;
  taxRateId: string | null;
};

function emptyLine(): Line {
  return { key: Math.random().toString(36).slice(2), shopItemId: null, description: '', quantity: 1, unitPrice: 0, discountPercent: 0, taxRateId: null };
}

/**
 * A compact, reusable create-form for the simpler transaction types (Bill,
 * Purchase Order, Sales Order, Sales Receipt, Refund Receipt, Credit Note).
 * Not tax/discount-configurable to the same depth as the main Invoice form —
 * those go through InvoiceForm instead.
 */
export default function SimpleDocForm({
  title,
  partyLabel,
  parties,
  shopItems,
  taxRates,
  currency,
  apiUrl,
  redirectPath,
  extraFields,
  buildExtraPayload,
  submitLabel = 'Save',
  printableDetailPath,
  documentLabel = 'Document',
  enablePartyCombobox = false,
  printAfterSaveDefault = false,
  enableDiscount = false,
  mode = 'create',
  recordId,
  initial,
}: {
  title: string;
  partyLabel: string; // "Customer" or "Supplier"
  parties: PartyOption[];
  shopItems: ShopItemOption[];
  taxRates: TaxRateOption[];
  currency: string;
  apiUrl: string;
  redirectPath: string;
  extraFields?: (props: { values: Record<string, any>; set: (k: string, v: any) => void }) => React.ReactNode;
  buildExtraPayload?: (values: Record<string, any>) => Record<string, any>;
  submitLabel?: string;
  /** When provided (e.g. "/billing/sales-receipts"), a "Do you want to
   * print?" prompt is shown after saving, and "Print" opens
   * `${printableDetailPath}/${newRecordId}?print=1`. Omit to keep the old
   * immediate-redirect behavior (used by document types with no dedicated
   * print-ready detail page, e.g. Credit Notes, Bills, Purchase Orders). */
  printableDetailPath?: string;
  documentLabel?: string;
  /** Swaps the plain party <select> for the type-to-filter combobox with
   * inline "+ Add new customer" (Session 10). Only meaningful when the
   * party is a Customer (it POSTs to /api/customers) — leave off for
   * Supplier-context forms like Bill/Purchase Order. */
  enablePartyCombobox?: boolean;
  /** Pre-checks "Print after saving" (Session 10). Only has an effect when
   * printableDetailPath is set, since that's what makes printing possible. */
  printAfterSaveDefault?: boolean;
  /** Shows a per-line Disc % column and a document Discount (%) field, and
   * sends discountPercent / globalDiscountPercent (Sales Receipt, Dec 2026). */
  enableDiscount?: boolean;
  /** 'edit' loads from `initial` and PATCHes `apiUrl/recordId` instead of
   * POSTing a new record (Session 10 — Sales Receipt edit). */
  mode?: 'create' | 'edit';
  recordId?: string;
  initial?: { partyId?: string; lines?: Line[]; extraValues?: Record<string, any>; globalDiscountPercent?: number };
}) {
  const router = useRouter();
  const [partyId, setPartyId] = useState(initial?.partyId ?? '');
  const [partyOptions, setPartyOptions] = useState(parties);
  const [lines, setLines] = useState<Line[]>(initial?.lines?.length ? initial.lines : [emptyLine()]);
  const [extraValues, setExtraValues] = useState<Record<string, any>>(initial?.extraValues ?? {});
  const [globalDiscountPercent, setGlobalDiscountPercent] = useState<number>(initial?.globalDiscountPercent ?? 0);
  const [printAfterSave, setPrintAfterSave] = useState(printAfterSaveDefault);
  const [submitting, setSubmitting] = useState<'save' | 'print' | null>(null);
  const [error, setError] = useState('');

  function setExtra(k: string, v: any) {
    setExtraValues((prev) => ({ ...prev, [k]: v }));
  }
  const lineDrag = useLineDrag(setLines);

  function updateLine(key: string, patch: Partial<Line>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }
  function applyShopItem(key: string, shopItemId: string) {
    const item = shopItems.find((s) => s.id === shopItemId);
    if (!item) return;
    updateLine(key, { shopItemId: item.id, description: item.name, unitPrice: parseFloat(item.unitPrice) });
  }
  function addLine() {
    setLines((p) => [...p, emptyLine()]);
  }
  // Reorder line items (Session 21).
  function moveLine(key: string, direction: -1 | 1) {
    setLines((prev) => {
      const idx = prev.findIndex((l) => l.key === key);
      const swapIdx = idx + direction;
      if (idx === -1 || swapIdx < 0 || swapIdx >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
      return next;
    });
  }
  // Selecting an item on the last line opens a fresh blank line beneath it.
  function selectShopItem(idx: number, key: string, shopItemId: string) {
    applyShopItem(key, shopItemId);
    if (idx === lines.length - 1) addLine();
  }

  const totals = useMemo(() => {
    const showTax = taxRates.length > 0;
    const rateOf = (l: Line) => (showTax && l.taxRateId ? parseFloat(taxRates.find((t) => t.id === l.taxRateId)?.ratePercent ?? '0') : 0);
    const t = computeDocumentTotals(
      lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, discountPercent: enableDiscount ? l.discountPercent ?? 0 : 0, taxRatePercent: rateOf(l) })),
      enableDiscount ? globalDiscountPercent : 0
    );
    const computed = lines.map((l, i) => ({ ...l, lineTotal: t.lines[i].lineTotal }));
    return { computed, subtotal: t.subtotal, discount: t.discountTotal, tax: t.taxTotal, total: t.total };
  }, [lines, taxRates, enableDiscount, globalDiscountPercent]);

  // Same rule as InvoiceForm/EstimateForm: a line the user never touched (no
  // item picked, nothing typed) shouldn't block Save — most commonly the
  // auto-added blank line beneath a just-picked item, left unfilled.
  function isBlankLine(l: Line) {
    return !l.shopItemId && l.description.trim() === '';
  }

  async function submit(action: 'save' | 'print' = 'save') {
    setSubmitting(action);
    setError('');
    try {
      if (!partyId) {
        setError(`Please select a ${partyLabel.toLowerCase()} before saving.`);
        setSubmitting(null);
        return;
      }
      const filledLines = lines.filter((l) => !isBlankLine(l));
      if (filledLines.length === 0) {
        setError('Add at least one line item before saving.');
        setSubmitting(null);
        return;
      }
      const isEdit = mode === 'edit';
      const extra = buildExtraPayload ? buildExtraPayload(extraValues) : extraValues;
      const res = await fetch(isEdit ? `${apiUrl}/${recordId}` : apiUrl, {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...extra,
          ...(enableDiscount ? { globalDiscountPercent } : {}),
          lineItems: filledLines.map((l) => ({
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            ...(enableDiscount ? { discountPercent: l.discountPercent ?? 0 } : {}),
            shopItemId: l.shopItemId,
            taxRateId: l.taxRateId,
            taxRatePercent: l.taxRateId ? parseFloat(taxRates.find((t) => t.id === l.taxRateId)?.ratePercent ?? '0') : 0,
          })),
          ...(partyId ? { customerId: partyId, supplierId: partyId } : {}),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ? JSON.stringify(body.error) : 'Failed to save');
      }
      const saved = await res.json().catch(() => null);
      if (isEdit && recordId) {
        const shouldPrint = action === 'print' || printAfterSave;
        router.push(`${printableDetailPath ?? redirectPath}/${recordId}${shouldPrint && printableDetailPath ? '?print=1' : ''}`);
        router.refresh();
      } else if (printableDetailPath && saved?.id) {
        const shouldPrint = action === 'print' || printAfterSave;
        router.push(`${printableDetailPath}/${saved.id}${shouldPrint ? '?print=1' : ''}`);
        router.refresh();
      } else {
        router.push(redirectPath);
        router.refresh();
      }
    } catch (e: any) {
      setError(e.message);
      setSubmitting(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="card grid grid-cols-1 gap-4 p-6 sm:grid-cols-2">
        <div>
          {enablePartyCombobox ? (
            <CustomerCombobox
              customers={partyOptions.map((p) => ({ id: p.id, name: p.name }))}
              value={partyId}
              onChange={setPartyId}
              onCreated={(c) => setPartyOptions((prev) => [...prev, { id: c.id, name: c.name }])}
              label={partyLabel}
            />
          ) : (
            <>
              <label className="label">{partyLabel}</label>
              <select className="input" value={partyId} onChange={(e) => setPartyId(e.target.value)}>
                <option value="">Select {partyLabel.toLowerCase()}…</option>
                {partyOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
        {extraFields?.({ values: extraValues, set: setExtra })}
      </div>

      <div className="card p-6">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-ink-900">Line Items</h2>
            <span className="text-xs text-slate-400">Set Qty to 0 for a description-only line</span>
          </div>
          <button type="button" className="btn-secondary" onClick={addLine}>
            + Add line
          </button>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase text-slate-500">
                <th className="w-6 py-2" />
              <th className="w-56 py-2">Item</th>
              <th className="py-2">Description</th>
              <th className="w-20 py-2 text-right">Qty</th>
              <th className="w-28 py-2 text-right">Unit Price</th>
              {enableDiscount && <th className="w-20 py-2 text-right">Disc %</th>}
              {taxRates.length > 0 && <th className="w-32 py-2">Tax</th>}
              <th className="w-28 py-2 text-right">Total</th>
              <th className="w-20 py-2" />
              <th className="w-20 py-2" />
            </tr>
          </thead>
          <tbody>
            {totals.computed.map((line, idx) => (
              <tr key={line.key} {...lineDrag.rowProps(line.key)} className={`border-t border-slate-100 ${lineDrag.rowClass(line.key)}`}>
                <td className="w-6 py-2 pr-1 text-center">
                  <span
                    {...lineDrag.handleProps(line.key)}
                    className="cursor-grab select-none text-base leading-none text-slate-300 hover:text-slate-500"
                    title="Drag to reorder"
                    aria-label="Drag to reorder"
                  >
                    ⠿
                  </span>
                </td>
                <td className="py-2 pr-2">
                  <ItemCombobox
                    items={shopItems}
                    value={line.shopItemId}
                    onSelect={(item) => selectShopItem(idx, line.key, item.id)}
                    onClear={() => updateLine(line.key, { shopItemId: null })}
                  />
                </td>
                <td className="py-2 pr-2">
                  <input className="input" value={line.description} onChange={(e) => updateLine(line.key, { description: e.target.value })} />
                </td>
                <td className="py-2 pr-2">
                  <input
                    type="number"
                    onWheel={(e) => e.currentTarget.blur()}
                    className="input text-right"
                    value={line.quantity}
                    onChange={(e) => updateLine(line.key, { quantity: parseFloat(e.target.value) || 0 })}
                  />
                </td>
                <td className="py-2 pr-2">
                  <input
                    type="number"
                    onWheel={(e) => e.currentTarget.blur()}
                    step="0.01"
                    className="input no-spin text-right"
                    value={line.unitPrice}
                    onChange={(e) => updateLine(line.key, { unitPrice: parseFloat(e.target.value) || 0 })}
                  />
                </td>
                {enableDiscount && (
                  <td className="py-2 pr-2">
                    <input
                      type="number"
                      onWheel={(e) => e.currentTarget.blur()}
                      min={0}
                      max={100}
                      step="0.01"
                      className="input no-spin text-right"
                      value={line.discountPercent ?? 0}
                      onChange={(e) => updateLine(line.key, { discountPercent: Math.min(100, Math.max(0, parseFloat(e.target.value) || 0)) })}
                    />
                  </td>
                )}
                {taxRates.length > 0 && (
                  <td className="py-2 pr-2">
                    <select className="input" value={line.taxRateId ?? ''} onChange={(e) => updateLine(line.key, { taxRateId: e.target.value || null })}>
                      <option value="">No tax</option>
                      {taxRates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </td>
                )}
                <td className="py-2 text-right font-medium">{line.lineTotal.toFixed(2)}</td>
                <td className="py-2">
                  <div className="flex items-center justify-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => moveLine(line.key, -1)}
                      disabled={idx === 0}
                      className="text-slate-400 hover:text-ink-900 disabled:pointer-events-none disabled:opacity-25"
                      aria-label="Move line up"
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      onClick={() => moveLine(line.key, 1)}
                      disabled={idx === totals.computed.length - 1}
                      className="text-slate-400 hover:text-ink-900 disabled:pointer-events-none disabled:opacity-25"
                      aria-label="Move line down"
                    >
                      ▼
                    </button>
                    <button
                      type="button"
                      onClick={() => setLines((p) => duplicateLine(p, line.key))}
                      className="text-slate-400 hover:text-ink-900"
                      aria-label="Duplicate line"
                      title="Duplicate line"
                    >
                      ⧉
                    </button>
                  </div>
                </td>
                <td className="py-2 text-right">
                  <button
                    type="button"
                    onClick={() =>
                      setLines((p) => {
                        const next = p.filter((l) => l.key !== line.key);
                        return next.length ? next : [emptyLine()];
                      })
                    }
                    className="rounded px-1 text-xs font-medium text-red-600 hover:bg-red-50"
                    aria-label="Remove line"
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-6 flex justify-end">
          <div className="w-64 space-y-1 text-sm">
            <div className="flex justify-between text-slate-600">
              <span>Subtotal</span>
              <span>{totals.subtotal.toFixed(2)} {currency}</span>
            </div>
            {enableDiscount && (
              <div className="flex items-center justify-between gap-2 text-slate-600">
                <label htmlFor="global-discount">Discount (%) on whole receipt</label>
                <input
                  id="global-discount"
                  type="number"
                  onWheel={(e) => e.currentTarget.blur()}
                  min={0}
                  max={100}
                  step="0.01"
                  className="input no-spin w-20 py-1 text-right"
                  value={globalDiscountPercent}
                  onChange={(e) => setGlobalDiscountPercent(Math.min(100, Math.max(0, parseFloat(e.target.value) || 0)))}
                />
              </div>
            )}
            <div className="flex justify-between text-slate-600">
              <span>Discount</span>
              <span>-{totals.discount.toFixed(2)} {currency}</span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Tax</span>
              <span>{totals.tax.toFixed(2)} {currency}</span>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-1 font-semibold">
              <span>Total</span>
              <span>{totals.total.toFixed(2)} {currency}</span>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-1 text-base font-bold">
              <span>Balance Due</span>
              <span>{totals.total.toFixed(2)} {currency}</span>
            </div>
          </div>
        </div>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex items-center justify-end gap-4">
        {printableDetailPath && (
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300"
              checked={printAfterSave}
              onChange={(e) => setPrintAfterSave(e.target.checked)}
            />
            Print after saving
          </label>
        )}
        <div className="flex gap-2">
          {mode === 'edit' ? (
            <button className="btn-primary" disabled={!!submitting} onClick={() => submit('save')}>
              {submitting === 'save' ? 'Saving…' : 'Save Changes'}
            </button>
          ) : printableDetailPath ? (
            <>
              <button className="btn-secondary" disabled={!!submitting} onClick={() => submit('save')}>
                {submitting === 'save' ? 'Saving…' : 'Save'}
              </button>
              <button className="btn-primary" disabled={!!submitting} onClick={() => submit('print')}>
                {submitting === 'print' ? 'Saving…' : 'Save & Print'}
              </button>
            </>
          ) : (
            <button className="btn-primary" disabled={!!submitting} onClick={() => submit('save')}>
              {submitting === 'save' ? 'Saving…' : submitLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
