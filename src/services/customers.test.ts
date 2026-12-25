import { describe, expect, it } from "vitest";
import type { SaleRecord } from "../types";
import { groupCustomersFromSales, matchesCustomerQuery } from "./customers";

function makeSale(partial: Partial<SaleRecord>): SaleRecord {
  return {
    id: partial.id ?? "s1",
    billNumber: partial.billNumber ?? "15121",
    billDate: partial.billDate ?? "2026-12-15",
    createdAt: partial.createdAt ?? "2026-12-15T10:00:00+05:30",
    customerName: partial.customerName ?? "",
    customerPhone: partial.customerPhone ?? "",
    items: partial.items ?? [],
    subtotal: partial.subtotal ?? 100,
    discountAmount: partial.discountAmount ?? 0,
    taxRate: 0,
    taxLabel: "Tax",
    taxInclusive: false,
    taxAmount: 0,
    totalAmount: partial.totalAmount ?? 100,
    paymentMethod: partial.paymentMethod ?? "cash",
    shop: {
      name: "Shop",
      address: "",
      phone: "",
      taxId: "",
      footerMessage: "",
      currencySymbol: "₹",
      hideStoreNameWithLogo: false,
      showOrderTokenSlip: false,
    },
  };
}

describe("groupCustomersFromSales", () => {
  it("skips walk-in sales without name or phone", () => {
    const out = groupCustomersFromSales([makeSale({ id: "1" }), makeSale({ id: "2", customerName: "  ", customerPhone: " " })]);
    expect(out).toEqual([]);
  });

  it("groups bills by phone and sorts newest customer first", () => {
    const out = groupCustomersFromSales([
      makeSale({ id: "1", customerName: "Asha", customerPhone: "98765 43210", totalAmount: 120, createdAt: "2026-12-14T09:00:00+05:30" }),
      makeSale({ id: "2", customerName: "Rahul", customerPhone: "", totalAmount: 80, createdAt: "2026-12-15T11:00:00+05:30" }),
      makeSale({ id: "3", customerName: "Asha K", customerPhone: "9876543210", totalAmount: 200, createdAt: "2026-12-15T12:00:00+05:30" }),
    ]);

    expect(out).toHaveLength(2);
    expect(out[0].name).toBe("Asha K");
    expect(out[0].billCount).toBe(2);
    expect(out[0].totalSpent).toBe(320);
    expect(out[0].bills.map((b) => b.id)).toEqual(["3", "1"]);
    expect(out[1].name).toBe("Rahul");
    expect(out[1].billCount).toBe(1);
  });

  it("groups phone-less customers by case-insensitive trimmed name", () => {
    const out = groupCustomersFromSales([
      makeSale({ id: "1", customerName: "  meera ", totalAmount: 50, createdAt: "2026-12-15T09:00:00+05:30" }),
      makeSale({ id: "2", customerName: "Meera", totalAmount: 75, createdAt: "2026-12-15T10:00:00+05:30" }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].billCount).toBe(2);
    expect(out[0].totalSpent).toBe(125);
  });

  it("tracks borrow / credit totals per customer", () => {
    const out = groupCustomersFromSales([
      makeSale({ id: "1", customerName: "Kiran", totalAmount: 250, paymentMethod: "credit", createdAt: "2026-12-15T09:00:00+05:30" }),
      makeSale({ id: "2", customerName: "Kiran", totalAmount: 100, paymentMethod: "cash", createdAt: "2026-12-15T10:00:00+05:30" }),
      makeSale({ id: "3", customerName: "Kiran", totalAmount: 150, paymentMethod: "credit", createdAt: "2026-12-15T11:00:00+05:30" }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].totalSpent).toBe(500);
    expect(out[0].creditAmount).toBe(400);
    expect(out[0].creditCount).toBe(2);
  });
});

describe("matchesCustomerQuery", () => {
  const customer = { name: "Asha Kumar", phone: "+91 98765-43210" };

  it("matches by name, phone digits without punctuation, or combined terms", () => {
    expect(matchesCustomerQuery(customer, "")).toBe(true);
    expect(matchesCustomerQuery(customer, "asha")).toBe(true);
    expect(matchesCustomerQuery(customer, "9876543210")).toBe(true);
    expect(matchesCustomerQuery(customer, "98765 432")).toBe(true);
    expect(matchesCustomerQuery(customer, "kumar 43210")).toBe(true);
    expect(matchesCustomerQuery(customer, "rahul")).toBe(false);
    expect(matchesCustomerQuery(customer, "11111")).toBe(false);
  });
});
