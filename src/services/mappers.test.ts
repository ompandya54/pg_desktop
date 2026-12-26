import { describe, expect, it } from "vitest";
import { inboxFromPull, productToServer, saleFromServer, saleToServer, shopFromServer, shopToServer } from "./mappers";
import { computeTotals } from "./billMath";
import type { OutProduct, SaleRecord, ShopProfile } from "../types";
import type { ServerSale, ServerShop, SyncPull } from "../types/server";

const shop = { name: "Fresh Mart", taxRate: 18, taxId: "24ABCDE1234F1Z5", paperWidth: "80mm", packagingCharge: 10 } as unknown as ShopProfile;

describe("tax units at the API boundary", () => {
  it("shop rate is percent locally and decimal on the wire", () => {
    const out = shopToServer(shop);
    expect(out.taxRate).toBe(0.18);
    expect(out.gstNumber).toBe("24ABCDE1234F1Z5");
    expect(out.paperSize).toBe("80mm");
    const back = shopFromServer({ ...out, taxRate: 0.05 } as ServerShop, shop);
    expect(back.taxRate).toBe(5);
    expect(back.taxId).toBe("24ABCDE1234F1Z5");
  });

  it("sale and item rates go out as decimals, with explicit taxInclusive", () => {
    const sale = {
      id: "local-1", billNumber: "28091", billDate: "2026-09-28", createdAt: "2026-09-28T10:00:00+05:30",
      customerName: "", customerPhone: "", subtotal: 300, discountAmount: 30, taxRate: 5, taxLabel: "GST", taxInclusive: false,
      taxAmount: 37.9, totalAmount: 327.9, paymentMethod: "cash", packagingCharge: 20, shop: {},
      items: [
        { productId: "p1", variantId: null, name: "Tea", variantName: null, category: "", subCategory: "", quantity: 1, unitPrice: 200, costPrice: 0, lineTotal: 200, taxRate: 18 },
        { productId: "p2", variantId: null, name: "Bun", variantName: null, category: "", subCategory: "", quantity: 2, unitPrice: 50, costPrice: 0, lineTotal: 100, taxRate: null },
      ],
    } as unknown as SaleRecord;
    const out = saleToServer(sale) as Record<string, any>;
    expect(out.taxRate).toBe(0.05);
    expect(out.items[0].taxRate).toBe(0.18);
    expect(out.items[1].taxRate).toBeNull();
    expect(out.taxInclusive).toBe(false);
    expect(out.paymentMode).toBe("Cash");
    expect(out.clientId).toBe("local-1");
    expect(out.date).toBe("2026-09-28T04:30:00.000Z");

    // The server recomputes with its billMath: our totals must match (409 TOTAL_MISMATCH otherwise).
    const server = computeTotals({
      items: out.items, discount: { kind: "flat", value: out.discountAmount }, taxRate: out.taxRate,
      taxInclusive: out.taxInclusive, packagingCharge: out.packagingCharge, chargesTaxExcluded: false,
    });
    expect(Math.abs(server.grandTotal - out.grandTotal)).toBeLessThanOrEqual(0.05);
  });

  it("pulled sales come back to percent and keep their clientId as local id", () => {
    const sv = {
      id: "65f0c0ffee0000000000abcd", clientId: "local-9", billNumber: "28092", date: "2026-09-28T05:00:00.000Z",
      items: [{ name: "Tea", quantity: 2, unitPrice: 10, taxRate: 0.12 }], subtotal: 20, taxRate: 0.05, taxAmount: 1,
      grandTotal: 21, paymentMode: "UPI / QR", taxInclusive: false,
    } as unknown as ServerSale;
    const r = saleFromServer(sv);
    expect(r.id).toBe("local-9");
    expect(r.serverId).toBe("65f0c0ffee0000000000abcd");
    expect(r.taxRate).toBe(5);
    expect(r.items[0].taxRate).toBe(12);
    expect(r.items[0].lineTotal).toBe(20);
    expect(r.totalAmount).toBe(21);
  });
});

describe("product stock travels as deltas", () => {
  const base = {
    id: "local-p", name: "Milk", price: 30, costPrice: 25, category: "Dairy", subCategory: "", sku: "", barcode: "", unit: "item",
    lowStockThreshold: 2, trackInventory: true, isActive: true, imageUrl: "", stockQty: 12, baseStock: 10, variantBaseStock: {},
    variants: [],
  };
  it("a new product starts from its base stock", () => {
    const out = productToServer({ ...base, serverId: "" } as unknown as OutProduct);
    expect(out.stockQty).toBe(10);
    expect(out.id).toBe("local-p");
  });
  it("a known product never sends stock", () => {
    const out = productToServer({ ...base, serverId: "65f0c0ffee0000000000beef" } as unknown as OutProduct);
    expect(out).not.toHaveProperty("stockQty");
    expect(out.id).toBe("65f0c0ffee0000000000beef");
    expect(out.clientId).toBe("local-p");
  });
});

describe("pull pages", () => {
  it("map categories, subcategories and deletes", () => {
    const page = {
      products: [], sales: [], khata: [], tables: [], heldOrders: [], shop: null,
      categories: [{ name: "Tea", isCustom: true, isDeleted: false }],
      subcategories: [{ categoryName: "Tea", name: "Masala", isDeleted: true }],
      deleted: [{ entity: "sale", id: "abc", clientId: "local-1", deletedAt: "2026-09-28T00:00:00Z" }],
      syncTime: "", nextCursor: null,
    } as unknown as SyncPull;
    const inbox = inboxFromPull(page, null);
    expect(inbox.categories).toEqual([
      { name: "Tea", categoryName: null, deleted: false },
      { name: "Masala", categoryName: "Tea", deleted: true },
    ]);
    expect(inbox.deleted?.[0]).toMatchObject({ entity: "sale", clientId: "local-1" });
    expect(inbox.shop).toBeNull();
  });
});
