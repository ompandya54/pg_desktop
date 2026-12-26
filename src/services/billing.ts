// Bill preview helpers on top of billMath.ts (the exact port of the backend's
// billMath.js, which billing.rs also follows), so the preview, the saved sale
// and the cloud never disagree.
import { computeTotals, pctToDecimal, round2 } from "./billMath";
import type { Discount } from "../types";

export { round2 };

export function lineTotal(unitPrice: number, quantity: number): number {
  return round2(unitPrice * quantity);
}

export interface Totals {
  lineTotals: number[];
  subtotal: number;
  discount: number;
  packaging: number;
  tax: number;
  total: number;
}

export interface PreviewLine {
  quantity: number;
  unitPrice: number;
  /** PERCENT; null/undefined → shop rate. */
  taxRate?: number | null;
}

export interface TaxSettings {
  /** PERCENT */
  taxRate: number;
  taxInclusive: boolean;
  /** true (default): packaging is not taxed. */
  chargesTaxExcluded?: boolean;
}

export function billTotals(lines: PreviewLine[], discount: Discount, shop: TaxSettings, packagingCharge = 0): Totals {
  const t = computeTotals({
    items: lines.map((l) => ({
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      taxRate: l.taxRate === null || l.taxRate === undefined ? null : pctToDecimal(l.taxRate),
    })),
    discount,
    taxRate: pctToDecimal(shop.taxRate),
    taxInclusive: shop.taxInclusive,
    packagingCharge,
    chargesTaxExcluded: shop.chargesTaxExcluded ?? true,
  });
  return {
    lineTotals: t.lineTotals,
    subtotal: t.subtotal,
    discount: t.discountAmount,
    packaging: t.packagingCharge,
    tax: t.taxAmount,
    total: t.grandTotal,
  };
}

/** Parse POS quick-code shortcuts like "12*3" or "MC*2" into { code, qty }. */
export function parseQuickCodeInput(raw: string): { code: string; qty: number } {
  const trimmed = raw.trim();
  const starIdx = trimmed.lastIndexOf("*");
  if (starIdx > 0 && starIdx < trimmed.length - 1) {
    const code = trimmed.slice(0, starIdx).trim();
    const qty = Number(trimmed.slice(starIdx + 1).trim());
    if (code && Number.isInteger(qty) && qty >= 1 && qty <= 999) {
      return { code, qty };
    }
  }
  return { code: trimmed, qty: 1 };
}
