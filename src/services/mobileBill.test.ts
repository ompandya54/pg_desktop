import { describe, expect, it } from "vitest";
import { cartToMobileBill, mobileBillToCart, newKotItems, type CartSnapshot } from "./mobileBill";
import type { Product, ShopProfile } from "../types";

const shop = { name: "Cafe", address: "", phone: "", taxRate: 5, footerMessage: "", taxId: "", paperWidth: "58mm" } as unknown as ShopProfile;
const products = [
  { id: "p-dosa", name: "Masala Dosa", variants: [] },
  { id: "p-tea", name: "Tea", variants: [{ id: "v-large", name: "Large" }] },
] as unknown as Product[];

const cart: CartSnapshot = {
  lines: [
    { key: "p-dosa:", productId: "p-dosa", variantId: null, name: "Masala Dosa", variantName: null, category: "Food", subCategory: "", unitPrice: 80, quantity: 2, taxRate: 12, notes: "less spicy" },
    { key: "p-tea:v-large", productId: "p-tea", variantId: "v-large", name: "Tea", variantName: "Large", category: "", subCategory: "", unitPrice: 20, quantity: 1, taxRate: null },
  ],
  discount: { kind: "percent", value: 10 },
  customerName: "Ravi",
  customerPhone: "98",
  paymentMethod: "Cash",
  splitPayments: [],
  packagingCharge: 10,
  orderChannel: "takeaway",
  tableOrToken: "T4",
  billNumber: "28091",
};

describe("mobile Bill map", () => {
  it("uses mobile keys and decimal item tax", () => {
    const m = cartToMobileBill(cart, shop, 18);
    expect(m.taxRate).toBe(0.05);
    expect(m.discount).toBe(18);
    expect(m.billNumber).toBe("28091");
    expect(m.tableOrToken).toBe("T4");
    const items = m.items as Record<string, unknown>[];
    expect(items[0]).toMatchObject({ name: "Masala Dosa", quantity: 2, price: 80, taxRate: 0.12, notes: "less spicy" });
    expect(items[1]).toMatchObject({ name: "Tea", variant: "Large" });
    expect(items[1]).not.toHaveProperty("taxRate");
  });

  it("round-trips through the desktop", () => {
    const back = mobileBillToCart(cartToMobileBill(cart, shop, 18), products);
    expect(back.lines.map((l) => [l.productId, l.variantId, l.quantity, l.taxRate])).toEqual([
      ["p-dosa", null, 2, 12],
      ["p-tea", "v-large", 1, null],
    ]);
    expect(back.discount).toEqual({ kind: "percent", value: 10 });
    expect([back.packagingCharge, back.orderChannel, back.billNumber]).toEqual([10, "takeaway", "28091"]);
  });

  it("matches a bill parked on the phone by name", () => {
    const fromPhone = { billNumber: "28093", items: [{ name: "tea", variant: "large", quantity: 3, price: 20 }, { name: "Water", quantity: 1, price: 10 }], discount: 5, paymentMode: "UPI" };
    const c = mobileBillToCart(fromPhone, products);
    expect(c.lines[0]).toMatchObject({ productId: "p-tea", variantId: "v-large", quantity: 3 });
    expect(c.lines[1]).toMatchObject({ productId: null, name: "Water" });
    expect(c.discount).toEqual({ kind: "flat", value: 5 });
    expect(c.paymentMethod).toBe("UPI / QR");
  });
});

describe("KOT", () => {
  it("prints only what the kitchen hasn't seen", () => {
    expect(newKotItems(cart.lines, {}).map((i) => [i.name, i.quantity])).toEqual([["Masala Dosa", 2], ["Tea (Large)", 1]]);
    const more = [{ ...cart.lines[0], quantity: 3 }, cart.lines[1]];
    expect(newKotItems(more, { "Masala Dosa::": 2, "Tea::Large": 1 })).toEqual([{ key: "Masala Dosa::", name: "Masala Dosa", quantity: 1, notes: "less spicy" }]);
  });
});
