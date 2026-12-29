-- Sales receipts: per-line and document-level discounts (Dec 2026)
ALTER TABLE "sales_receipt_line_items" ADD COLUMN IF NOT EXISTS "discountPercent" DECIMAL(5,2) NOT NULL DEFAULT 0;
ALTER TABLE "sales_receipts" ADD COLUMN IF NOT EXISTS "globalDiscountPercent" DECIMAL(5,2) NOT NULL DEFAULT 0;
ALTER TABLE "sales_receipts" ADD COLUMN IF NOT EXISTS "discountTotal" DECIMAL(12,2) NOT NULL DEFAULT 0;
