// Subscription plans, priced from GET /config/app-control (same as mobile).
import type { AppControl, PlanType } from "../types/server";

export type PaidPlan = Exclude<PlanType, "trial">;

export interface Plan {
  key: PaidPlan;
  title: string;
  price: number;
  /** Strike-through price, only when higher than `price`. */
  originalPrice: number | null;
  currency: "INR" | "USD";
  duration: string;
  tag: string | null;
  description: string;
}

export const ADMIN_UPI_FALLBACK = "growoora@postbank";

export function isIndia(countryCode: string | null | undefined): boolean {
  if (countryCode) return countryCode.toUpperCase() === "IN";
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz === "Asia/Kolkata" || tz === "Asia/Calcutta";
  } catch {
    return true;
  }
}

export function getPlans(c: AppControl | null, india: boolean, includePrinter = false): Plan[] {
  const orig = (price: number, o: number) => (o > price ? o : null);
  if (!c) return [];
  if (!india) {
    return [
      { key: "monthly", title: "Monthly Pass", price: c.monthly_price_usd, originalPrice: orig(c.monthly_price_usd, c.monthly_original_price_usd), currency: "USD", duration: "30 Days Access", tag: null, description: "Standard monthly POS renewal" },
      { key: "yearly", title: "Annual Pro", price: c.yearly_price_usd, originalPrice: orig(c.yearly_price_usd, c.yearly_original_price_usd), currency: "USD", duration: "365 Days Access", tag: "BEST VALUE", description: "Save over 50% vs monthly" },
      { key: "lifetime", title: "Lifetime Pass", price: c.lifetime_price_usd, originalPrice: orig(c.lifetime_price_usd, c.lifetime_original_price_usd), currency: "USD", duration: "Permanent Access", tag: "BEST DEAL", description: "Zero renewal fees • Lifetime POS access" },
    ];
  }
  const p = includePrinter ? c.printer_price : 0;
  const withPrinter = (t: string) => (includePrinter ? `${t} + Printer` : t);
  return [
    { key: "monthly", title: withPrinter("Monthly Pass"), price: c.monthly_price + p, originalPrice: orig(c.monthly_price, c.monthly_original_price) && c.monthly_original_price + p, currency: "INR", duration: "30 Days Access", tag: null, description: includePrinter ? "Includes 58mm Thermal Printer" : "Standard monthly POS renewal" },
    { key: "yearly", title: withPrinter("Annual Pro"), price: c.yearly_price + p, originalPrice: orig(c.yearly_price, c.yearly_original_price) && c.yearly_original_price + p, currency: "INR", duration: "365 Days Access", tag: "BEST VALUE", description: includePrinter ? "Includes 58mm Thermal Printer" : "Save over 50% vs monthly" },
    { key: "lifetime", title: "Lifetime Pass", price: c.lifetime_price, originalPrice: orig(c.lifetime_price, c.lifetime_original_price), currency: "INR", duration: "Permanent Access", tag: "BEST DEAL", description: "58mm Printer Machine Included" },
  ];
}

export function upiPayLink(upiId: string, amount: number, note: string, payee = "Printigo"): string {
  return `upi://pay?pa=${upiId}&pn=${encodeURIComponent(payee)}&am=${amount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(note)}`;
}

export function formatPrice(amount: number, currency: "INR" | "USD"): string {
  return currency === "INR" ? `₹${amount.toLocaleString("en-IN")}` : `$${amount.toLocaleString("en-US")}`;
}
