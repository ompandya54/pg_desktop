import { normalizePaymentMode } from "./billMath";
// Currency / number / date helpers (mirrors currency_utils.dart + locale_utils.dart).

/** Adds a trailing space for multi-letter symbols (AED, Rs, RM …). */
export function currencyPrefix(symbol: string): string {
  const t = (symbol ?? "").trim();
  if (!t) return "";
  return t.length > 1 && !t.endsWith("$") ? `${t} ` : t;
}

const numberFormats = new Map<string, Intl.NumberFormat>();
function numberFormat(locale: string, digits: number) {
  const key = `${locale}|${digits}`;
  let f = numberFormats.get(key);
  if (!f) {
    try {
      f = new Intl.NumberFormat(locale || undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    } catch {
      f = new Intl.NumberFormat(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    }
    numberFormats.set(key, f);
  }
  return f;
}

export function formatMoney(amount: number, symbol: string, locale = "en-IN"): string {
  const sign = amount < 0 ? "-" : "";
  return `${sign}${currencyPrefix(symbol)}${numberFormat(locale, 2).format(Math.abs(amount))}`;
}

/** Whole numbers without decimals, fractions with 2 (₹12 / ₹12.50). */
export function formatMoneyCompact(amount: number, symbol: string, locale = "en-IN"): string {
  const digits = Number.isInteger(amount) ? 0 : 2;
  return `${amount < 0 ? "-" : ""}${currencyPrefix(symbol)}${numberFormat(locale, digits).format(Math.abs(amount))}`;
}

export function formatQty(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

export function formatDate(iso: string, locale = "en-IN"): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString(locale, { day: "2-digit", month: "short", year: "numeric" });
}

export function formatTime(iso: string, locale = "en-IN"): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
}

export function formatDateTime(iso: string, locale = "en-IN"): string {
  return `${formatDate(iso, locale)}, ${formatTime(iso, locale)}`;
}

/** Local `YYYY-MM-DD` for a Date. */
export function isoDay(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export const PAYMENT_LABELS: Record<string, string> = {
  Cash: "Cash",
  Card: "Card",
  "UPI / QR": "UPI / QR",
  Split: "Split",
  "Credit / Due": "Due",
  // Bills saved before v3 / by older devices.
  cash: "Cash",
  card: "Card",
  upi: "UPI / QR",
  credit: "Due",
};

/** Display label for any stored payment mode. */
export function paymentLabel(mode: string): string {
  return PAYMENT_LABELS[mode] ?? PAYMENT_LABELS[normalizePaymentMode(mode)] ?? mode;
}

export function displayItemName(name: string, variantName: string | null | undefined): string {
  return variantName && variantName.trim() ? `${name} (${variantName.trim()})` : name;
}
