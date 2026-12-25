import { describe, expect, it } from "vitest";
import type { SaleRecord } from "../types";
import { receiptHtml } from "./printDialog";

function makeSale(overrides?: Partial<SaleRecord>): SaleRecord {
  return {
    id: "s1",
    billNumber: "171201",
    billDate: "2026-12-17",
    createdAt: "2026-12-17T11:00:00+05:30",
    customerName: "Asha",
    customerPhone: "9876543210",
    items: [
      {
        productId: "p1",
        variantId: null,
        name: "Masala Chai",
        variantName: "Large",
        category: "Beverages",
        subCategory: "",
        quantity: 2,
        unitPrice: 30,
        costPrice: 10,
        lineTotal: 60,
      },
    ],
    subtotal: 60,
    discountAmount: 0,
    taxRate: 5,
    taxLabel: "GST",
    taxInclusive: false,
    taxAmount: 3,
    totalAmount: 63,
    paymentMethod: "cash",
    shop: {
      name: "Chai Point",
      address: "12 MG Road\nBengaluru",
      phone: "080-123456",
      taxId: "29ABCDE1234F1Z5",
      footerMessage: "Thank you!\nVisit again",
      currencySymbol: "₹",
      hideStoreNameWithLogo: false,
      showOrderTokenSlip: false,
    },
    ...overrides,
  };
}

describe("receiptHtml", () => {
  it("renders 58mm receipt without Rate column and omits token slip when disabled", () => {
    const html = receiptHtml(makeSale(), "58mm");
    expect(html).toContain("size: 58mm auto");
    expect(html).toContain("Masala Chai (Large)");
    expect(html).not.toContain('<span class="num">Rate</span>');
    expect(html).not.toContain("TOKEN:");
  });

  it("renders 80mm receipt with Rate column and token slip when enabled", () => {
    const sale = makeSale({
      shop: {
        ...makeSale().shop,
        showOrderTokenSlip: true,
        hideStoreNameWithLogo: true,
      },
    });
    const html = receiptHtml(sale, "80mm", "data:image/png;base64,AAA");
    expect(html).toContain("size: 80mm auto");
    expect(html).toContain('<span class="num">Rate</span>');
    expect(html).toContain("30.00");
    expect(html).toContain("TOKEN: 171201");
    expect(html).not.toContain("Chai Point");
  });
});
