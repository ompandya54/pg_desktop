// Cart ⇄ mobile `Bill.toMap()` (lib/models/bill.dart): the format held
// orders and table bills are stored and synced in, so a bill parked on the
// phone can be finished on the PC and the other way round.
//
// Mobile keys only carry name / variant / price; the desktop adds
// productId / variantId (mobile ignores unknown keys) and falls back to
// matching by name when a bill came from the phone.
import type { Discount, MobileBillMap, OrderChannel, PaymentMethod, Product, ShopProfile, SplitPayment } from "../types";
import { decimalToPct, normalizePaymentMode, pctToDecimal, round2 } from "./billMath";

export interface CartSnapshot {
  lines: {
    key: string;
    productId: string | null;
    variantId: string | null;
    name: string;
    variantName: string | null;
    category: string;
    subCategory: string;
    unitPrice: number;
    quantity: number;
    taxRate?: number | null;
    notes?: string | null;
  }[];
  discount: Discount;
  customerName: string;
  customerPhone: string;
  paymentMethod: PaymentMethod;
  splitPayments: SplitPayment[];
  packagingCharge: number;
  orderChannel: OrderChannel;
  tableOrToken: string;
  billNumber: string | null;
}

const str = (v: unknown) => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v));
const num = (v: unknown, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

export function cartToMobileBill(c: CartSnapshot, shop: ShopProfile, discountAmount: number, at = new Date()): MobileBillMap {
  return {
    storeName: shop.name,
    storeAddress: shop.address,
    storePhone: shop.phone,
    customerName: c.customerName,
    customerPhone: c.customerPhone,
    billNumber: c.billNumber ?? "",
    date: at.toISOString(),
    items: c.lines.map((l) => ({
      name: l.name,
      quantity: l.quantity,
      price: l.unitPrice,
      ...(l.category ? { category: l.category } : {}),
      ...(l.subCategory ? { subCategory: l.subCategory } : {}),
      ...(l.variantName ? { variant: l.variantName } : {}),
      ...(l.notes ? { notes: l.notes } : {}),
      ...(l.taxRate !== null && l.taxRate !== undefined ? { taxRate: pctToDecimal(l.taxRate) } : {}),
      productId: l.productId,
      variantId: l.variantId,
    })),
    taxRate: pctToDecimal(shop.taxRate),
    discount: round2(discountAmount),
    discountKind: c.discount.kind,
    discountValue: c.discount.value,
    footerMessage: shop.footerMessage,
    showOrderTokenSlip: shop.showOrderTokenSlip,
    kitchenSlipMode: shop.kitchenSlipMode,
    paymentMode: normalizePaymentMode(c.paymentMethod),
    upiId: shop.upiId,
    gstNumber: shop.taxId,
    showUpiQrCode: shop.showUpiQrCode,
    showBillBarcode: shop.showBillBarcode,
    showGstDetails: shop.showGstDetails,
    showCustomerInfo: shop.showCustomerInfo,
    showStoreLogo: shop.showStoreLogo,
    showStoreName: shop.showStoreName,
    receiptTemplate: shop.receiptTemplate,
    paperSize: shop.paperWidth,
    ...(c.splitPayments.length ? { splitPayments: c.splitPayments } : {}),
    tableOrToken: c.tableOrToken,
    packagingCharge: c.packagingCharge,
    orderChannel: c.orderChannel,
  };
}

function matchProduct(products: Product[], name: string, variant: string | null): { productId: string | null; variantId: string | null } {
  const p = products.find((x) => x.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (!p) return { productId: null, variantId: null };
  const v = variant ? p.variants.find((x) => x.name.trim().toLowerCase() === variant.trim().toLowerCase()) : undefined;
  return { productId: p.id, variantId: v?.id ?? null };
}

export function mobileBillToCart(bill: MobileBillMap, products: Product[]): CartSnapshot {
  const items = Array.isArray(bill.items) ? (bill.items as Record<string, unknown>[]) : [];
  const lines = items.map((it, i) => {
    const name = str(it.name) || "Item";
    const variantName = str(it.variant) || null;
    const known = products.some((p) => p.id === it.productId);
    const ids = known ? { productId: str(it.productId), variantId: str(it.variantId) || null } : matchProduct(products, name, variantName);
    const rate = it.taxRate === null || it.taxRate === undefined ? null : decimalToPct(num(it.taxRate));
    return {
      key: ids.productId ? `${ids.productId}:${ids.variantId ?? ""}` : `custom:${name}:${i}`,
      ...ids,
      name,
      variantName,
      category: str(it.category),
      subCategory: str(it.subCategory),
      unitPrice: num(it.price),
      quantity: Math.max(1, Math.round(num(it.quantity, 1))),
      taxRate: rate,
      notes: str(it.notes) || null,
    };
  });
  // Merge duplicates that map to the same product line.
  const merged: CartSnapshot["lines"] = [];
  for (const l of lines) {
    const hit = merged.find((m) => m.key === l.key && m.unitPrice === l.unitPrice && (m.notes ?? "") === (l.notes ?? ""));
    if (hit) hit.quantity += l.quantity;
    else merged.push(l);
  }
  const kind = bill.discountKind === "percent" ? "percent" : "flat";
  const splits = Array.isArray(bill.splitPayments)
    ? (bill.splitPayments as Record<string, unknown>[]).map((s) => ({ mode: normalizePaymentMode(str(s.mode)), amount: num(s.amount) }))
    : [];
  const mode = normalizePaymentMode(str(bill.paymentMode) || "Cash") as PaymentMethod;
  return {
    lines: merged,
    discount: { kind, value: bill.discountValue !== undefined ? num(bill.discountValue) : num(bill.discount) },
    customerName: str(bill.customerName),
    customerPhone: str(bill.customerPhone),
    paymentMethod: mode === "Split" && splits.length === 0 ? "Cash" : mode,
    splitPayments: splits as SplitPayment[],
    packagingCharge: num(bill.packagingCharge),
    orderChannel: (["direct", "takeaway", "swiggy", "zomato"].includes(str(bill.orderChannel)) ? str(bill.orderChannel) : "direct") as OrderChannel,
    tableOrToken: str(bill.tableOrToken),
    billNumber: str(bill.billNumber) || null,
  };
}

/** Kitchen key of a line, the same `name::variant` mobile uses for printed KOT quantities. */
export const kotKey = (name: string, variant: string | null) => `${name}::${variant ?? ""}`;

/** Items (and quantities) added since the last KOT. */
export function newKotItems(lines: CartSnapshot["lines"], printed: Record<string, number>) {
  const totals = new Map<string, { name: string; quantity: number; notes: string | null }>();
  for (const l of lines) {
    const k = kotKey(l.name, l.variantName);
    const prev = totals.get(k);
    const display = l.variantName ? `${l.name} (${l.variantName})` : l.name;
    totals.set(k, { name: display, quantity: (prev?.quantity ?? 0) + l.quantity, notes: l.notes ?? prev?.notes ?? null });
  }
  const out: { key: string; name: string; quantity: number; notes: string | null }[] = [];
  for (const [k, v] of totals) {
    const extra = v.quantity - (printed[k] ?? 0);
    if (extra > 0) out.push({ key: k, name: v.name, quantity: extra, notes: v.notes });
  }
  return out;
}
