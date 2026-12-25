// 1:1 mirror of src-tauri/src/billing.rs — keep the two in sync.
// The live bill preview uses this; Rust recomputes authoritatively at checkout.
import type { Discount } from "../types";

/** Round half away from zero to 2 dp (epsilon absorbs binary error). */
export function round2(v: number): number {
  const scaled = v * 100;
  const r = Math.round(Math.abs(scaled) + 1e-7) * Math.sign(scaled) / 100;
  return r === 0 ? 0 : r;
}

export function lineTotal(unitPrice: number, quantity: number): number {
  return round2(unitPrice * quantity);
}

export interface Totals {
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
}

export function computeTotals(lineTotals: number[], discount: Discount, taxRatePercent: number, taxInclusive: boolean): Totals {
  const subtotal = round2(lineTotals.reduce((a, b) => a + b, 0));
  const raw = discount.kind === "flat"
    ? discount.value
    : (subtotal * Math.min(Math.max(discount.value, 0), 100)) / 100;
  const disc = round2(Math.min(Math.max(raw || 0, 0), Math.max(subtotal, 0)));
  const taxable = round2(subtotal - disc);
  const rate = Math.max(taxRatePercent, 0) / 100;

  let tax = 0;
  let total = taxable;
  if (rate > 0) {
    if (taxInclusive) {
      tax = round2(taxable - taxable / (1 + rate));
    } else {
      tax = round2(taxable * rate);
      total = round2(taxable + tax);
    }
  }
  return { subtotal, discount: disc, tax, total: Math.max(total, 0) };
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
