/**
 * Bill math — an exact port of the Printigo backend `src/utils/billMath.js`
 * (which itself mirrors mobile `lib/models/bill.dart`). Parity is enforced by
 * `billMath.test.ts` and the Rust tests against the same fixture file
 * (`src-tauri/tests/fixtures/bill_math.json`, generated from the backend).
 *
 * TAX UNITS
 *   Here (and on the wire for bills/sales): DECIMAL 0..1 (0.05 = 5 %).
 *   Product.taxRate and the desktop shop profile store PERCENT 0..100; convert
 *   with `pctToDecimal` before calling `computeTotals`.
 */

/** JS `Math.round((n + EPSILON) * 100) / 100` — keep identical to the backend. */
export function round2(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

/** Legacy percent values (> 1) are normalised to a decimal, like the backend. */
export function normalizeDecimalRate(rate: number | null | undefined): number {
  const r = Number(rate);
  if (!Number.isFinite(r) || r <= 0) return 0;
  return r > 1 ? r / 100 : r;
}

export const pctToDecimal = (pct: number | null | undefined) => {
  const r = Number(pct);
  return Number.isFinite(r) && r > 0 ? r / 100 : 0;
};
export const decimalToPct = (dec: number | null | undefined) => {
  const r = Number(dec);
  return Number.isFinite(r) && r > 0 ? Math.round(r * 100 * 10000) / 10000 : 0;
};

/* --------------------------- payment modes --------------------------- */

export type PaymentMode = "Cash" | "Card" | "UPI / QR" | "Split" | "Credit / Due";
export const PAYMENT_MODES: PaymentMode[] = ["Cash", "Card", "UPI / QR", "Split", "Credit / Due"];

export interface SplitPayment {
  mode: string;
  amount: number;
}

export function isCreditMode(mode: string | null | undefined): boolean {
  const lower = String(mode || "").toLowerCase();
  return lower.includes("credit") || lower.includes("due") || lower.includes("khata") || lower.includes("udhar");
}

/** Canonicalises common spellings (incl. the old desktop `cash|card|upi|credit`). */
export function normalizePaymentMode(mode: string | null | undefined): string {
  const raw = String(mode ?? "").trim();
  if (!raw) return "Cash";
  const lower = raw.toLowerCase();
  if (lower === "cash") return "Cash";
  if (lower === "card" || lower === "debit card" || lower === "credit card") return "Card";
  if (lower === "upi" || lower === "qr" || lower === "upi / qr" || lower === "upi/qr" || lower === "upi qr") return "UPI / QR";
  if (lower === "split") return "Split";
  if (["credit", "due", "credit / due", "credit/due", "khata", "udhar"].includes(lower)) return "Credit / Due";
  return raw.slice(0, 40);
}

/** Mobile `Bill.khataDueAmount`: the part of the bill that goes on the customer's khata. */
export function khataDueAmount({ paymentMode, splitPayments, grandTotal }: { paymentMode: string; splitPayments?: SplitPayment[] | null; grandTotal: number }): number {
  if (Array.isArray(splitPayments) && splitPayments.length > 0) {
    return round2(splitPayments.filter((s) => isCreditMode(s.mode)).reduce((sum, s) => sum + Number(s.amount || 0), 0));
  }
  return isCreditMode(paymentMode) ? round2(grandTotal) : 0;
}

/** null when splits are valid (|sum − total| < 0.05), else the (rounded) sum. */
export function splitMismatch(splitPayments: SplitPayment[] | null | undefined, grandTotal: number): number | null {
  if (!Array.isArray(splitPayments) || splitPayments.length === 0) return null;
  const sum = splitPayments.reduce((s, p) => s + Number(p.amount || 0), 0);
  return Math.abs(sum - grandTotal) < 0.05 ? null : round2(sum);
}

/* ------------------------------ discount ------------------------------ */

export type DiscountKind = "flat" | "percent";
export interface Discount {
  kind: DiscountKind;
  value: number;
}

/** Backend `parseDiscount`: percent of the raw subtotal (capped at 100 %), else flat. */
export function discountAmount(discount: Discount | number | null | undefined, subtotalRaw: number): number {
  if (discount === null || discount === undefined) return 0;
  if (typeof discount === "number") return Number.isFinite(discount) && discount > 0 ? discount : 0;
  const value = Number(discount.value);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return discount.kind === "percent" ? (subtotalRaw * Math.min(value, 100)) / 100 : value;
}

/* ------------------------------- totals ------------------------------- */

export interface BillLineInput {
  quantity: number;
  unitPrice: number;
  /** Decimal 0..1; null/undefined → bill rate. */
  taxRate?: number | null;
}

export interface TotalsInput {
  items: BillLineInput[];
  /** Amount (already resolved) or a { kind, value } discount. */
  discount?: Discount | number | null;
  /** Bill-level decimal rate (fallback for items without their own). */
  taxRate?: number;
  taxInclusive?: boolean;
  packagingCharge?: number;
  /** When true (default, like mobile), packaging is not taxed. */
  chargesTaxExcluded?: boolean;
}

export interface Totals {
  lineTotals: number[];
  subtotal: number;
  discountAmount: number;
  packagingCharge: number;
  taxRate: number;
  taxAmount: number;
  grandTotal: number;
}

/**
 *   subtotal = Σ qty × price
 *   discount = clamp(discount, 0, subtotal)
 *   factor   = (subtotal − discount) / subtotal
 *   exclusive → tax = Σ line·factor·rate;               total = sub − disc + pkg + tax
 *   inclusive → tax = Σ line·factor − line·factor/(1+r); total = sub − disc + pkg
 */
export function computeTotals({
  items,
  discount = 0,
  taxRate = 0,
  taxInclusive = false,
  packagingCharge = 0,
  chargesTaxExcluded = true,
}: TotalsInput): Totals {
  const billRate = normalizeDecimalRate(taxRate);
  let subtotalRaw = 0;
  const raws = items.map((it) => {
    const raw = Number(it.quantity) * Number(it.unitPrice);
    subtotalRaw += raw;
    return raw;
  });

  const requested = discountAmount(discount, subtotalRaw);
  const disc = requested > 0 && subtotalRaw > 0 ? Math.min(requested, subtotalRaw) : 0;
  const factor = subtotalRaw > 0 ? (subtotalRaw - disc) / subtotalRaw : 1;
  const pkg = Math.max(0, Number(packagingCharge) || 0);

  let tax = 0;
  items.forEach((line, i) => {
    const rate = line.taxRate === null || line.taxRate === undefined ? billRate : Number(line.taxRate);
    if (!(rate > 0)) return;
    const taxable = raws[i] * factor;
    tax += taxInclusive ? taxable - taxable / (1 + rate) : taxable * rate;
  });
  if (pkg > 0 && !chargesTaxExcluded && billRate > 0) {
    tax += taxInclusive ? pkg - pkg / (1 + billRate) : pkg * billRate;
  }

  const afterDiscount = subtotalRaw - disc;
  const grandRaw = taxInclusive ? afterDiscount + pkg : afterDiscount + pkg + tax;

  return {
    lineTotals: raws.map(round2),
    subtotal: round2(subtotalRaw),
    discountAmount: round2(disc),
    packagingCharge: round2(pkg),
    taxRate: billRate,
    taxAmount: round2(tax),
    grandTotal: round2(grandRaw),
  };
}

/** CGST/SGST shown on Indian receipts: tax split in two equal halves (2-dp safe). */
export function splitGst(taxAmount: number): { cgst: number; sgst: number } {
  const cgst = round2(taxAmount / 2);
  return { cgst, sgst: round2(taxAmount - cgst) };
}

/** Mobile `DiningTable.kotItemKey`. */
export function kotItemKey(item: { name?: string | null; variant?: string | null; variantName?: string | null }): string {
  return `${String(item?.name ?? "").trim().toLowerCase()}::${String(item?.variant ?? item?.variantName ?? "").trim().toLowerCase()}`;
}

/** Khata customer grouping key: phone, else lowercase trimmed name. */
export function customerKeyOf(name: string | null | undefined, phone: string | null | undefined): string {
  const p = String(phone || "").trim();
  return p || String(name || "").trim().toLowerCase();
}

/* ----------------------------- bill numbers ----------------------------- */

export const IST_OFFSET_MIN = 330;
const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** "DDMM" key in the shop timezone (IST unless the shop uses local time). */
export function dateKeyDDMM(date: Date | string | number, offsetMin = IST_OFFSET_MIN): string {
  const d = new Date(new Date(date).getTime() + offsetMin * 60000);
  return `${pad(d.getUTCDate())}${pad(d.getUTCMonth() + 1)}`;
}

/** "YYYY-MM-DD" in the shop timezone. */
export function ymd(date: Date | string | number, offsetMin = IST_OFFSET_MIN): string {
  const d = new Date(new Date(date).getTime() + offsetMin * 60000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
