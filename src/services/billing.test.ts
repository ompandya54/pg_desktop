import { describe, expect, it } from "vitest";
import { computeTotals, lineTotal, parseQuickCodeInput, round2 } from "./billing";

// Same cases as src-tauri/src/billing.rs so the preview never disagrees with the saved sale.
describe("billing (mirror of billing.rs)", () => {
  it("exclusive tax after discount", () => {
    const lines = [lineTotal(100, 2), lineTotal(250, 1), lineTotal(50, 2)];
    expect(computeTotals(lines, { kind: "flat", value: 50 }, 10, false)).toEqual({ subtotal: 550, discount: 50, tax: 50, total: 550 });
  });

  it("inclusive tax is extracted", () => {
    const t = computeTotals([118], { kind: "flat", value: 0 }, 18, true);
    expect(t.total).toBe(118);
    expect(t.tax).toBe(18);
  });

  it("percent discount and rounding", () => {
    const t = computeTotals([lineTotal(33.33, 3)], { kind: "percent", value: 10 }, 5, false);
    expect(t).toEqual({ subtotal: 99.99, discount: 10, tax: 4.5, total: 94.49 });
  });

  it("never negative", () => {
    expect(computeTotals([20], { kind: "flat", value: 500 }, 0, false)).toEqual({ subtotal: 20, discount: 20, tax: 0, total: 0 });
    expect(computeTotals([20], { kind: "flat", value: -5 }, 0, false).discount).toBe(0);
  });

  it("round2 matches Rust half-away-from-zero", () => {
    expect(round2(1.005)).toBe(1.01);
    expect(round2(-1.005)).toBe(-1.01);
    expect(round2(-0.001)).toBe(0);
  });

  it("parseQuickCodeInput parses code and optional *qty", () => {
    expect(parseQuickCodeInput("12")).toEqual({ code: "12", qty: 1 });
    expect(parseQuickCodeInput("12*3")).toEqual({ code: "12", qty: 3 });
    expect(parseQuickCodeInput("MC * 5")).toEqual({ code: "MC", qty: 5 });
    expect(parseQuickCodeInput("12*0")).toEqual({ code: "12*0", qty: 1 });
  });
});
