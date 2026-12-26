// Contract test against a real Printigo backend (opt-in):
//   PRINTIGO_CONTRACT=path/to/{base,token}.json npx vitest run src/services/contract.test.ts
// Pushes exactly what the desktop sync sends, pulls it back and checks that
// ids, units (percent ⇄ decimal), stock deltas, khata, tables, held orders,
// bill-number clashes and deletes survive the round trip.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pushBody } from "./syncEngine";
import { inboxFromPull, shopFromServer, shopToServer } from "./mappers";
import { cartToMobileBill, mobileBillToCart, type CartSnapshot } from "./mobileBill";
import type { OutProduct, SaleRecord, ShopProfile, StockMovement, SyncOutbox } from "../types";

const cfgPath = process.env.PRINTIGO_CONTRACT;
const cfg = cfgPath ? (JSON.parse(readFileSync(cfgPath, "utf8")) as { base: string; token: string }) : null;

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(cfg!.base + path, {
    method,
    headers: { Authorization: `Bearer ${cfg!.token}`, "x-device-time": new Date().toISOString(), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json()) as { success: boolean; data: any; message?: string; code?: string };
  if (!json.success) throw new Error(`${method} ${path} → ${res.status} ${json.code}: ${json.message}`);
  return json.data;
}

const empty = (): SyncOutbox => ({ products: [], sales: [], khata: [], tables: [], heldOrders: [], stockMovements: [], categories: [], shop: null, deleted: [] });
const now = new Date().toISOString();
const shop = { name: "Desk Shop", address: "MG Road", phone: "999", email: "", taxId: "24AAAAA0000A1Z5", footerMessage: "Visit again", taxRate: 5, taxLabel: "GST", taxInclusive: false, currencyCode: "INR", currencySymbol: "₹", locale: "en-IN", paperWidth: "58mm", countryCode: "IN", taxIdLabel: "GSTIN", splitGstCgstSgst: true, useLocalTimezone: false, chargesTaxExcluded: true, packagingCharge: 0, receiptTemplate: "modern", kitchenSlipMode: "combined", upiId: "", fssaiNumber: "", socialHandle: "", printerCurrencySymbol: "Rs.", dialCode: "91", defaultCustomerName: "", swiggyEnabled: false, zomatoEnabled: false, urbanPiperLocationId: "", showUpiQrCode: false, showBillBarcode: false, showGstDetails: true, showCustomerInfo: true, showStoreLogo: true, showStoreName: true, showOrderTokenSlip: false, hideStoreNameWithLogo: false, logoPath: null, stockPolicy: "warn" } as unknown as ShopProfile;

const product: OutProduct = {
  id: "desk-prod-1", name: "Masala Chai", sku: "CHAI", barcode: "890001", price: 20, costPrice: 8, category: "Tea", subCategory: "",
  unit: "item", imagePath: "", trackInventory: true, stockQty: 8, lowStockThreshold: 2, isActive: true, variants: [],
  createdAt: now, updatedAt: now, mrp: 25, taxRate: 12, imageUrl: "", serverId: "", baseStock: 10, variantBaseStock: {},
} as unknown as OutProduct;

const sale = (id: string, billNumber: string): SaleRecord =>
  ({
    id, billNumber, billDate: now.slice(0, 10), createdAt: now, customerName: "Ravi", customerPhone: "9876500000",
    items: [{ productId: "desk-prod-1", variantId: null, name: "Masala Chai", variantName: null, category: "Tea", subCategory: "", quantity: 2, unitPrice: 20, costPrice: 8, lineTotal: 40, taxRate: 12, notes: null }],
    subtotal: 40, discountAmount: 0, taxRate: 5, taxLabel: "GST", taxInclusive: false, taxAmount: 4.8, totalAmount: 44.8,
    paymentMethod: "Split", splitPayments: [{ mode: "Cash", amount: 20 }, { mode: "Credit / Due", amount: 24.8 }], khataDueAmount: 24.8,
    packagingCharge: 0, orderChannel: "direct", tableOrToken: "", externalOrderId: "", shop: { name: "Desk Shop", currencySymbol: "₹" },
  }) as unknown as SaleRecord;

const movement: StockMovement = { id: "desk-mv-1", productId: "desk-prod-1", variantId: null, changeQty: -2, previousStock: 10, newStock: 8, reason: "sale", referenceId: "desk-sale-1", note: "", createdAt: now } as StockMovement;

const cart: CartSnapshot = {
  lines: [{ key: "desk-prod-1:", productId: "desk-prod-1", variantId: null, name: "Masala Chai", variantName: null, category: "Tea", subCategory: "", unitPrice: 20, quantity: 3, taxRate: 12, notes: "less sugar" }],
  discount: { kind: "flat", value: 0 }, customerName: "", customerPhone: "", paymentMethod: "Cash", splitPayments: [], packagingCharge: 0,
  orderChannel: "direct", tableOrToken: "T1", billNumber: "99991",
};

describe.skipIf(!cfg)("desktop ⇄ backend sync contract", () => {
  it("first push: product with base stock + its movement, split/due sale, khata, table, held order, shop", async () => {
    await call("PUT", "/shop/profile", shopToServer(shop));
    const out = empty();
    out.products = [product];
    out.stockMovements = [movement];
    out.sales = [sale("desk-sale-1", "26121")];
    out.khata = [{ id: "khata_desk-sale-1", customerKey: "9876500000", customerName: "Ravi", customerPhone: "9876500000", type: "debit", amount: 24.8, note: "Bill 26121", billNumber: "26121", date: now, updatedAt: now }];
    out.tables = [{ id: "desk-table-1", name: "T1", section: "Main Hall", seats: 4, sortOrder: 0, status: "occupied", activeBill: cartToMobileBill(cart, shop, 0), printedKotQuantities: { "Masala Chai::": 3 }, kotCount: 1, occupiedAt: now, note: "", updatedAt: now }];
    out.heldOrders = [{ id: "desk-held-1", tag: "Asha", note: "", bill: cartToMobileBill({ ...cart, tableOrToken: "", billNumber: "99992" }, shop, 0), itemCount: 3, estimatedTotal: 60, createdAt: now, updatedAt: now }];
    const res = await call("POST", "/sync/push", pushBody(out));
    expect(res.products.failed ?? 0).toBe(0);
    expect(res.sales.failed ?? 0).toBe(0);
    expect(res.khata.failed ?? 0).toBe(0);
    expect(res.tables.failed ?? 0).toBe(0);
    expect(res.heldOrders.failed ?? 0).toBe(0);
    expect(res.stockMovements.applied).toBe(1);
  });

  it("pull brings everything back in local shape", async () => {
    const page = await call("GET", "/sync/pull?limit=200");
    const inbox = inboxFromPull(page, shop);
    const p = inbox.products!.find((x) => x.id === "desk-prod-1");
    expect(p).toBeTruthy();
    expect(p!.stockQty).toBe(8); // 10 base − 2 sold
    expect(p!.taxRate).toBe(12); // product rate stays a percent
    expect(p!.serverId).toMatch(/^[a-f0-9]{24}$/);
    const s = inbox.sales!.find((x) => x.id === "desk-sale-1");
    expect(s).toBeTruthy();
    expect([s!.totalAmount, s!.taxRate, s!.items[0].taxRate, s!.khataDueAmount]).toEqual([44.8, 5, 12, 24.8]);
    expect(String(s!.paymentMethod)).toBe("Split");
    expect(s!.splitPayments?.map((x) => x.amount)).toEqual([20, 24.8]);
    expect(inbox.khata!.find((k) => k.id === "khata_desk-sale-1")?.amount).toBe(24.8);
    const t = inbox.tables!.find((x) => x.id === "desk-table-1");
    expect(t?.kotCount).toBe(1);
    const fromTable = mobileBillToCart(t!.activeBill!, [product]);
    expect(fromTable.lines[0]).toMatchObject({ productId: "desk-prod-1", quantity: 3, notes: "less sugar", taxRate: 12 });
    expect(fromTable.billNumber).toBe("99991");
    expect(inbox.heldOrders!.find((h) => h.id === "desk-held-1")?.tag).toBe("Asha");
    const sh = shopFromServer(page.shop, shop);
    expect([sh.taxRate, sh.taxId, sh.splitGstCgstSgst]).toEqual([5, "24AAAAA0000A1Z5", true]);
  });

  it("re-push is idempotent: stock does not move twice, the known product sends no stock", async () => {
    const page = await call("GET", "/sync/pull?limit=200");
    const serverId = page.products.find((x: any) => x.clientId === "desk-prod-1").id;
    const out = empty();
    out.products = [{ ...product, serverId, price: 22 }];
    out.stockMovements = [movement];
    const res = await call("POST", "/sync/push", pushBody(out));
    expect(res.stockMovements.duplicate).toBe(1);
    const again = inboxFromPull(await call("GET", "/sync/pull?limit=200"), shop).products!.find((x) => x.id === "desk-prod-1")!;
    expect([again.stockQty, again.price]).toEqual([8, 22]);
  });

  it("the same bill number from another device is renamed, not lost", async () => {
    const out = empty();
    out.sales = [sale("phone-sale-9", "26121")];
    const res = await call("POST", "/sync/push", pushBody(out));
    expect(res.sales.renamed).toEqual([expect.objectContaining({ clientId: "phone-sale-9", from: "26121" })]);
    expect(res.sales.renamed[0].billNumber).not.toBe("26121");
  });

  it("deletes travel as tombstones keyed by clientId", async () => {
    const before = await call("GET", "/sync/pull?limit=200");
    const out = empty();
    out.deleted = [{ entity: "heldOrder", ref: "desk-held-1" }, { entity: "sale", ref: "phone-sale-9" }];
    await call("POST", "/sync/push", pushBody(out));
    const after = await call("GET", `/sync/pull?limit=200&since=${encodeURIComponent(before.syncTime)}`);
    const inbox = inboxFromPull(after, null);
    const gone = (inbox.deleted ?? []).map((d) => `${d.entity}:${d.clientId ?? d.id}`);
    expect(gone).toEqual(expect.arrayContaining(["heldOrder:desk-held-1", "sale:phone-sale-9"]));
  });
});
