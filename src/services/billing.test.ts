import { describe, expect, it } from "vitest";
import { billTotals, lineTotal, parseQuickCodeInput, round2 } from "./billing";

const shop = (taxRate: number, taxInclusive = false, chargesTaxExcluded = true) => ({ taxRate, taxInclusive, chargesTaxExcluded });
const flat = (value: number) => ({ kind: "flat" as const, value });

// Same math as the backend billMath.js and src-tauri/src/billing.rs.
describe("billing preview", () => {
  it("exclusive tax after discount", () => {
    const t = billTotals([{ quantity: 2, unitPrice: 100 }, { quantity: 1, unitPrice: 250 }, { quantity: 2, unitPrice: 50 }], flat(50), shop(10));
    expect([t.subtotal, t.discount, t.tax, t.total]).toEqual([550, 50, 50, 550]);
  });

  it("inclusive tax is extracted", () => {
    const t = billTotals([{ quantity: 1, unitPrice: 118 }], flat(0), shop(18, true));
    expect([t.total, t.tax]).toEqual([118, 18]);
  });

  it("percent discount and rounding", () => {
    const t = billTotals([{ quantity: 3, unitPrice: 33.33 }], { kind: "percent", value: 10 }, shop(5));
    expect([t.subtotal, t.discount, t.tax, t.total]).toEqual([99.99, 10, 4.5, 94.49]);
  });

  it("per-item tax and taxed packaging", () => {
    const t = billTotals(
      [{ quantity: 1, unitPrice: 200, taxRate: 18 }, { quantity: 2, unitPrice: 50 }],
      { kind: "percent", value: 10 },
      shop(5, false, false),
      20,
    );
    expect([t.subtotal, t.discount, t.packaging, t.tax, t.total]).toEqual([300, 30, 20, 37.9, 327.9]);
  });

  it("packaging is untaxed by default", () => {
    const t = billTotals([{ quantity: 1, unitPrice: 100 }], flat(0), shop(5), 10);
    expect([t.tax, t.total]).toEqual([5, 115]);
  });

  it("never negative", () => {
    const t = billTotals([{ quantity: 1, unitPrice: 20 }], flat(500), shop(0));
    expect([t.subtotal, t.discount, t.tax, t.total]).toEqual([20, 20, 0, 0]);
    expect(billTotals([{ quantity: 1, unitPrice: 20 }], flat(-5), shop(0)).discount).toBe(0);
  });

  it("round2 and lineTotal", () => {
    expect(round2(1.005)).toBe(1.01);
    expect(lineTotal(33.33, 3)).toBe(99.99);
  });

  it("parseQuickCodeInput parses code and optional *qty", () => {
    expect(parseQuickCodeInput("12")).toEqual({ code: "12", qty: 1 });
    expect(parseQuickCodeInput("12*3")).toEqual({ code: "12", qty: 3 });
    expect(parseQuickCodeInput("MC * 5")).toEqual({ code: "MC", qty: 5 });
    expect(parseQuickCodeInput("12*0")).toEqual({ code: "12*0", qty: 1 });
  });
});
