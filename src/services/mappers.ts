// Local (SQLite / Rust models) ⇄ Printigo backend shapes.
//
// Units: locally every tax rate is a PERCENT (5 = 5 %). On the wire the shop,
// sale and sale-item rates are DECIMALS (0.05); product rates stay PERCENT.
// Identity: a local id is the record's cloud `clientId` (or the server id when
// the record was created by a client that sent none). `serverId` is the Mongo id.
import type {
  DiningTable, HeldOrder, KhataEntry, OutCategory, OutProduct, Product, ProductVariant, SaleItem, SaleRecord,
  ShopProfile, ShopSnapshot, StockMovement, SyncInbox,
} from "../types";
import type {
  ServerHeldOrder, ServerKhataEntry, ServerProduct, ServerSale, ServerSaleItem, ServerShop, ServerTable, SyncPull,
} from "../types/server";
import { decimalToPct, normalizePaymentMode, pctToDecimal, round2 } from "./billMath";

const s = (v: unknown, fallback = ""): string => (v === null || v === undefined ? fallback : String(v));
const n = (v: unknown, fallback = 0): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : fallback;
};
const optN = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const isObjectId = (v: string) => /^[a-f0-9]{24}$/i.test(v);
const localIdOf = (r: { id?: string | null; clientId?: string | null }) => s(r.clientId) || s(r.id);

/* ------------------------------------------------------------------ shop */

/** Fields the cloud owns. Local-only ones (logo path, locale, owner…) are left alone. */
export function shopToServer(p: ShopProfile): Partial<ServerShop> {
  return {
    name: p.name,
    address: p.address,
    phone: p.phone,
    email: p.email,
    footerMessage: p.footerMessage,
    gstNumber: p.taxId,
    fssaiNumber: p.fssaiNumber,
    taxRate: pctToDecimal(p.taxRate),
    taxLabel: p.taxLabel,
    taxIdLabel: p.taxIdLabel,
    taxInclusive: p.taxInclusive,
    splitGstCgstSgst: p.splitGstCgstSgst,
    currencySymbol: p.currencySymbol,
    printerCurrencySymbol: p.printerCurrencySymbol,
    currencyCode: p.currencyCode,
    countryCode: p.countryCode,
    dialCode: p.dialCode,
    locale: p.locale,
    useLocalTimezone: p.useLocalTimezone,
    upiId: p.upiId,
    socialHandle: p.socialHandle,
    showOrderTokenSlip: p.showOrderTokenSlip,
    kitchenSlipMode: p.kitchenSlipMode,
    showUpiQrCode: p.showUpiQrCode,
    showBillBarcode: p.showBillBarcode,
    showGstDetails: p.showGstDetails,
    showCustomerInfo: p.showCustomerInfo,
    showStoreLogo: p.showStoreLogo,
    showStoreName: p.showStoreName,
    receiptTemplate: p.receiptTemplate,
    paperSize: p.paperWidth,
    defaultCustomerName: p.defaultCustomerName,
    stockPolicy: p.stockPolicy,
    swiggyEnabled: p.swiggyEnabled,
    zomatoEnabled: p.zomatoEnabled,
    urbanPiperLocationId: p.urbanPiperLocationId,
    defaultPackagingCharge: p.packagingCharge,
    chargesTaxExcluded: p.chargesTaxExcluded,
    ...(p.logoBase64 ? { logoBase64: p.logoBase64 } : {}),
  };
}

/** Cloud profile merged over the local one (fields the cloud doesn't send stay). */
export function shopFromServer(sv: ServerShop, local: ShopProfile): ShopProfile {
  const out: ShopProfile = { ...local };
  const set = <K extends keyof ShopProfile>(k: K, v: ShopProfile[K] | undefined) => {
    if (v !== undefined && v !== null) out[k] = v;
  };
  set("name", sv.name);
  set("address", sv.address);
  set("phone", sv.phone);
  set("email", sv.email);
  set("footerMessage", sv.footerMessage);
  set("taxId", sv.gstNumber);
  set("fssaiNumber", sv.fssaiNumber);
  if (sv.taxRate !== undefined && sv.taxRate !== null) out.taxRate = decimalToPct(n(sv.taxRate));
  set("taxLabel", sv.taxLabel);
  set("taxIdLabel", sv.taxIdLabel);
  set("taxInclusive", sv.taxInclusive);
  set("splitGstCgstSgst", sv.splitGstCgstSgst);
  set("currencySymbol", sv.currencySymbol);
  set("printerCurrencySymbol", sv.printerCurrencySymbol);
  set("currencyCode", sv.currencyCode);
  set("countryCode", sv.countryCode);
  set("dialCode", sv.dialCode);
  set("locale", sv.locale);
  set("useLocalTimezone", sv.useLocalTimezone);
  set("upiId", sv.upiId);
  set("socialHandle", sv.socialHandle);
  set("showOrderTokenSlip", sv.showOrderTokenSlip);
  set("kitchenSlipMode", sv.kitchenSlipMode);
  set("showUpiQrCode", sv.showUpiQrCode);
  set("showBillBarcode", sv.showBillBarcode);
  set("showGstDetails", sv.showGstDetails);
  set("showCustomerInfo", sv.showCustomerInfo);
  set("showStoreLogo", sv.showStoreLogo);
  set("showStoreName", sv.showStoreName);
  set("receiptTemplate", sv.receiptTemplate);
  set("paperWidth", sv.paperSize);
  set("defaultCustomerName", sv.defaultCustomerName);
  set("stockPolicy", sv.stockPolicy);
  set("swiggyEnabled", sv.swiggyEnabled);
  set("zomatoEnabled", sv.zomatoEnabled);
  set("urbanPiperLocationId", sv.urbanPiperLocationId);
  if (sv.defaultPackagingCharge !== undefined && sv.defaultPackagingCharge !== null) out.packagingCharge = n(sv.defaultPackagingCharge);
  set("chargesTaxExcluded", sv.chargesTaxExcluded);
  if (sv.logoBase64) out.logoBase64 = sv.logoBase64;
  if (sv.updatedAt) out.updatedAt = sv.updatedAt;
  return out;
}

/* -------------------------------------------------------------- products */

/**
 * `stockQty` only for a product the cloud has never seen (it starts from the
 * base stock; the unpushed movements then bring it up to date). Known
 * products never carry stock: it only moves as deltas.
 */
export function productToServer(p: OutProduct): Record<string, unknown> {
  const isNew = !p.serverId;
  const out: Record<string, unknown> = {
    id: p.serverId || p.id,
    clientId: p.id,
    name: p.name,
    price: p.price,
    costPrice: p.costPrice,
    mrp: p.mrp ?? null,
    taxRate: p.taxRate ?? null,
    category: p.category,
    subCategory: p.subCategory,
    sku: p.sku,
    barcode: p.barcode,
    unit: p.unit,
    lowStockThreshold: p.lowStockThreshold,
    trackInventory: p.trackInventory,
    isActive: p.isActive,
    variants: p.variants.map((v) => {
      const vo: Record<string, unknown> = {
        id: v.serverId || v.id,
        clientId: v.id,
        name: v.name,
        sku: v.sku,
        barcode: v.barcode,
        price: v.price,
        costPrice: v.costPrice,
        lowStockThreshold: v.lowStockThreshold,
      };
      if (!v.serverId && p.trackInventory) vo.stockQty = round2(p.variantBaseStock[v.id] ?? v.stockQty);
      return vo;
    }),
  };
  if (p.imageUrl) out.imageUrl = p.imageUrl;
  if (isNew && p.trackInventory) out.stockQty = round2(p.baseStock);
  return out;
}

export function productFromServer(sp: ServerProduct): Product {
  const id = localIdOf(sp);
  const stock = optN(sp.stockQty);
  const variants: ProductVariant[] = (sp.variants ?? []).map((v) => ({
    id: localIdOf(v),
    productId: id,
    name: s(v.name),
    sku: s(v.sku),
    barcode: s(v.barcode),
    price: n(v.price),
    costPrice: n(v.costPrice),
    stockQty: n(v.stockQty),
    lowStockThreshold: n(v.lowStockThreshold),
    serverId: s(v.id),
  }));
  return {
    id,
    name: s(sp.name),
    sku: s(sp.sku),
    barcode: s(sp.barcode),
    price: n(sp.price),
    costPrice: n(sp.costPrice),
    category: s(sp.category, "General") || "General",
    subCategory: s(sp.subCategory),
    unit: s(sp.unit, "item") || "item",
    imagePath: "",
    trackInventory: sp.trackInventory ?? stock !== null,
    stockQty: stock ?? 0,
    lowStockThreshold: n(sp.lowStockThreshold),
    isActive: sp.isActive !== false,
    variants,
    createdAt: s(sp.createdAt),
    updatedAt: s(sp.updatedAt),
    mrp: optN(sp.mrp),
    taxRate: optN(sp.taxRate),
    imageUrl: s(sp.imageUrl),
    serverId: s(sp.id),
  };
}

export function stockMovementToServer(m: StockMovement): Record<string, unknown> {
  return {
    clientId: m.id,
    productId: m.productId,
    variantId: m.variantId,
    changeQty: m.changeQty,
    reason: m.reason,
    note: m.note,
    createdAt: m.createdAt,
  };
}

/* ----------------------------------------------------------------- sales */

const SNAPSHOT_KEYS: (keyof ShopSnapshot)[] = [
  "name", "address", "phone", "taxId", "footerMessage", "currencySymbol", "hideStoreNameWithLogo", "showOrderTokenSlip",
  "taxIdLabel", "fssaiNumber", "upiId", "socialHandle", "printerCurrencySymbol", "receiptTemplate", "kitchenSlipMode",
  "showUpiQrCode", "showBillBarcode", "showGstDetails", "showCustomerInfo", "showStoreLogo", "showStoreName", "splitGstCgstSgst",
];

function snapshotFromServer(raw: Record<string, unknown> | undefined): ShopSnapshot {
  const r = raw ?? {};
  const out: Record<string, unknown> = {
    name: "", address: "", phone: "", taxId: s(r.gstNumber ?? r.taxId), footerMessage: "", currencySymbol: "₹",
    hideStoreNameWithLogo: false, showOrderTokenSlip: false,
  };
  for (const k of SNAPSHOT_KEYS) if (r[k] !== undefined && r[k] !== null) out[k] = r[k];
  return out as unknown as ShopSnapshot;
}

export function saleToServer(sale: SaleRecord): Record<string, unknown> {
  return {
    id: sale.serverId || sale.id,
    clientId: sale.id,
    billNumber: sale.billNumber,
    billDate: sale.billDate,
    date: new Date(sale.createdAt).toISOString(),
    customerName: sale.customerName,
    customerPhone: sale.customerPhone,
    items: sale.items.map((i): ServerSaleItem => ({
      productId: i.productId,
      variantId: i.variantId,
      name: i.name,
      variantName: i.variantName,
      category: i.category,
      subCategory: i.subCategory,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      costPrice: i.costPrice || null,
      notes: i.notes ?? null,
      taxRate: i.taxRate === null || i.taxRate === undefined ? null : pctToDecimal(i.taxRate),
      lineTotal: i.lineTotal,
    })),
    subtotal: sale.subtotal,
    discountAmount: sale.discountAmount,
    taxRate: pctToDecimal(sale.taxRate),
    taxLabel: sale.taxLabel,
    // Always explicit: the server's default would change the totals.
    taxInclusive: sale.taxInclusive === true,
    taxAmount: sale.taxAmount,
    packagingCharge: sale.packagingCharge ?? 0,
    grandTotal: sale.totalAmount,
    paymentMode: normalizePaymentMode(sale.paymentMethod),
    ...(sale.splitPayments?.length ? { splitPayments: sale.splitPayments } : {}),
    khataDueAmount: sale.khataDueAmount ?? 0,
    tableOrToken: sale.tableOrToken || null,
    orderChannel: sale.orderChannel || "direct",
    externalOrderId: sale.externalOrderId ?? "",
    shop: sale.shop,
  };
}

export function saleFromServer(sv: ServerSale): SaleRecord {
  const items: SaleItem[] = (sv.items ?? []).map((i) => {
    const quantity = Math.max(1, Math.round(n(i.quantity, 1)));
    const unitPrice = n(i.unitPrice);
    return {
      productId: i.productId ?? null,
      variantId: i.variantId ?? null,
      name: s(i.name, "Item"),
      variantName: i.variantName ?? null,
      category: s(i.category),
      subCategory: s(i.subCategory),
      quantity,
      unitPrice,
      costPrice: n(i.costPrice),
      lineTotal: i.lineTotal !== undefined ? n(i.lineTotal) : round2(quantity * unitPrice),
      taxRate: i.taxRate === null || i.taxRate === undefined ? null : decimalToPct(n(i.taxRate)),
      notes: i.notes ?? null,
    };
  });
  const total = n(sv.grandTotal);
  const due = n(sv.khataDueAmount);
  const createdAt = s(sv.date) || new Date().toISOString();
  return {
    id: localIdOf(sv),
    serverId: s(sv.id),
    billNumber: s(sv.billNumber),
    billDate: s(sv.billDate) || createdAt.slice(0, 10),
    createdAt,
    customerName: s(sv.customerName),
    customerPhone: s(sv.customerPhone),
    items,
    subtotal: n(sv.subtotal),
    discountAmount: n(sv.discountAmount),
    taxRate: decimalToPct(n(sv.taxRate)),
    taxLabel: s(sv.taxLabel, "GST"),
    taxInclusive: sv.taxInclusive === true,
    taxAmount: n(sv.taxAmount),
    totalAmount: total,
    paidAmount: round2(total - due),
    customerId: "",
    paymentMethod: normalizePaymentMode(sv.paymentMode),
    shop: snapshotFromServer(sv.shop),
    discountKind: "flat",
    discountValue: n(sv.discountAmount),
    packagingCharge: n(sv.packagingCharge),
    splitPayments: (sv.splitPayments ?? []).map((p) => ({ mode: normalizePaymentMode(p.mode), amount: n(p.amount) })),
    khataDueAmount: due,
    tableOrToken: s(sv.tableOrToken),
    orderChannel: sv.orderChannel ?? "direct",
    externalOrderId: s(sv.externalOrderId),
    isVoided: false,
    updatedAt: s(sv.updatedAt) || createdAt,
  };
}

/* ----------------------------------------------------------------- khata */

export function khataToServer(k: KhataEntry): Record<string, unknown> {
  return {
    id: k.id,
    clientId: k.id,
    customerName: k.customerName,
    customerPhone: k.customerPhone,
    type: k.type,
    amount: k.amount,
    billNumber: k.billNumber || null,
    note: k.note || null,
    date: new Date(k.date).toISOString(),
  };
}

export function khataFromServer(k: ServerKhataEntry): KhataEntry {
  const name = s(k.customerName);
  const phone = s(k.customerPhone);
  return {
    id: localIdOf(k),
    customerKey: s(k.customerKey) || phone.trim() || name.trim().toLowerCase(),
    customerName: name,
    customerPhone: phone,
    type: k.type === "debit" ? "debit" : "credit",
    amount: n(k.amount),
    note: s(k.note),
    billNumber: s(k.billNumber),
    date: s(k.date),
    updatedAt: s(k.updatedAt),
  };
}

/* ------------------------------------------------------- tables & held */

export function tableToServer(t: DiningTable): Record<string, unknown> {
  return {
    id: t.id,
    clientId: t.id,
    name: t.name,
    section: t.section,
    seats: t.seats,
    sortOrder: t.sortOrder,
    status: t.status,
    activeBill: t.activeBill,
    printedKotQuantities: t.printedKotQuantities,
    kotCount: t.kotCount,
    occupiedAt: t.occupiedAt,
    note: t.note || null,
  };
}

export function tableFromServer(t: ServerTable): DiningTable {
  return {
    id: s(t.clientId) || s(t.id),
    name: s(t.name),
    section: s(t.section, "Main Hall") || "Main Hall",
    seats: n(t.seats, 4),
    sortOrder: n(t.sortOrder),
    status: t.activeBill ? t.status : "available",
    activeBill: (t.activeBill as Record<string, unknown> | null | undefined) ?? null,
    printedKotQuantities: t.printedKotQuantities ?? {},
    kotCount: n(t.kotCount),
    occupiedAt: t.occupiedAt ?? null,
    note: s(t.note),
    updatedAt: s(t.updatedAt),
  };
}

export function heldToServer(h: HeldOrder): Record<string, unknown> {
  return { id: h.id, clientId: h.id, tag: h.tag, note: h.note || null, bill: h.bill, createdAt: h.createdAt };
}

export function heldFromServer(h: ServerHeldOrder): HeldOrder {
  return {
    id: localIdOf(h),
    tag: s(h.tag, "Order"),
    note: s(h.note),
    bill: (h.bill as Record<string, unknown> | undefined) ?? {},
    itemCount: n(h.itemCount),
    estimatedTotal: n(h.estimatedTotal),
    createdAt: s(h.createdAt),
    updatedAt: s(h.updatedAt),
  };
}

/* ------------------------------------------------------------- pull page */

export function inboxFromPull(page: SyncPull, localShop: ShopProfile | null): SyncInbox {
  return {
    products: page.products.map(productFromServer),
    sales: page.sales.map(saleFromServer),
    khata: page.khata.map(khataFromServer),
    tables: page.tables.map(tableFromServer),
    heldOrders: page.heldOrders.map(heldFromServer),
    categories: [
      ...(page.categories ?? []).map((c) => ({ name: c.name, categoryName: null, deleted: c.isDeleted === true })),
      ...(page.subcategories ?? []).map((c) => ({ name: c.name, categoryName: c.categoryName, deleted: c.isDeleted === true })),
    ],
    shop: page.shop && localShop ? shopFromServer(page.shop, localShop) : null,
    deleted: (page.deleted ?? []).map((d) => ({ entity: d.entity, id: d.id, clientId: d.clientId ?? null, deletedAt: d.deletedAt })),
  };
}

/** Categories are not part of `/sync/push`; they go through the categories API. */
export type CategoryOp =
  | { kind: "create"; name: string; categoryName?: string; row: OutCategory }
  | { kind: "delete"; name: string; categoryName?: string; row: OutCategory };

export function categoryOps(rows: OutCategory[]): CategoryOp[] {
  return rows.map((row) => ({
    kind: row.deleted ? "delete" : "create",
    name: row.name,
    ...(row.categoryName ? { categoryName: row.categoryName } : {}),
    row,
  }));
}

export { isObjectId };
