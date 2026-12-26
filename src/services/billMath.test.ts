import { describe, expect, it } from "vitest";
import fixtures from "../../src-tauri/tests/fixtures/bill_math.json";
import { computeTotals, dateKeyDDMM, discountAmount, isCreditMode, khataDueAmount, normalizePaymentMode, splitGst, splitMismatch, ymd, type TotalsInput } from "./billMath";

describe("bill math parity with the Printigo backend", () => {
  for (const c of fixtures.totals) {
    it(c.name, () => {
      expect(computeTotals(c.input as TotalsInput)).toEqual(c.expected);
    });
  }
  it("payment modes normalise exactly like the backend", () => {
    for (const m of fixtures.paymentModes) {
      expect(normalizePaymentMode(m.input)).toBe(m.normalized);
      expect(isCreditMode(m.input)).toBe(m.isCredit);
    }
  });
  it("khata due amount", () => {
    for (const k of fixtures.khataDue) expect(khataDueAmount(k.input)).toBe(k.expected);
  });
  it("shop-time bill date keys (IST)", () => {
    for (const d of fixtures.dates) {
      expect(dateKeyDDMM(d.input)).toBe(d.ddmm);
      expect(ymd(d.input)).toBe(d.ymd);
    }
  });
});

describe("desktop helpers", () => {
  it("percent discount is a share of the raw subtotal, capped at 100 %", () => {
    expect(discountAmount({ kind: "percent", value: 10 }, 99.99)).toBeCloseTo(9.999, 10);
    expect(discountAmount({ kind: "percent", value: 150 }, 80)).toBe(80);
    expect(discountAmount({ kind: "flat", value: -5 }, 80)).toBe(0);
  });
  it("split validation uses the 0.05 tolerance", () => {
    expect(splitMismatch([{ mode: "Cash", amount: 100 }, { mode: "UPI / QR", amount: 136.46 }], 236.5)).toBeNull();
    expect(splitMismatch([{ mode: "Cash", amount: 100 }], 236.5)).toBe(100);
  });
  it("CGST + SGST always add back to the tax", () => {
    for (const t of [0.01, 4.5, 4.51, 99.99, 18.03]) {
      const { cgst, sgst } = splitGst(t);
      expect(Math.round((cgst + sgst) * 100) / 100).toBe(t);
    }
  });
});
