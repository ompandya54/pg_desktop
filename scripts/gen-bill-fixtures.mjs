// Generates bill-math parity fixtures from the Printigo backend's own code.
// Usage: node scripts/gen-bill-fixtures.mjs "E:/printigo backend"
// Output: src-tauri/tests/fixtures/bill_math.json (read by billMath.test.ts and Rust tests).
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

const backend = process.argv[2] || process.env.PRINTIGO_BACKEND || "../printigo backend";
const mod = await import(pathToFileURL(path.resolve(backend, "src/utils/billMath.js")).href);

const cases = [
  ["exclusive, bill rate", { items: [{ quantity: 2, unitPrice: 100 }, { quantity: 1, unitPrice: 250 }, { quantity: 2, unitPrice: 50 }], discount: 50, taxRate: 0.1 }],
  ["inclusive extracts tax", { items: [{ quantity: 1, unitPrice: 118 }], taxRate: 0.18, taxInclusive: true }],
  ["percent-like discount amount + rounding", { items: [{ quantity: 3, unitPrice: 33.33 }], discount: 9.999, taxRate: 0.05 }],
  ["discount clamped to subtotal", { items: [{ quantity: 1, unitPrice: 20 }], discount: 500, taxRate: 0.05 }],
  ["no tax", { items: [{ quantity: 4, unitPrice: 12.5 }] }],
  ["per-item rates override bill rate", { items: [{ quantity: 2, unitPrice: 99.99, taxRate: 0.05 }, { quantity: 1, unitPrice: 199, taxRate: 0.18 }, { quantity: 3, unitPrice: 10, taxRate: 0 }, { quantity: 1, unitPrice: 45 }], discount: 30, taxRate: 0.12 }],
  ["packaging untaxed (default)", { items: [{ quantity: 1, unitPrice: 240 }], taxRate: 0.05, packagingCharge: 20 }],
  ["packaging taxed", { items: [{ quantity: 1, unitPrice: 240 }], taxRate: 0.05, packagingCharge: 20, chargesTaxExcluded: false }],
  ["packaging taxed, inclusive", { items: [{ quantity: 2, unitPrice: 105 }], taxRate: 0.05, packagingCharge: 21, chargesTaxExcluded: false, taxInclusive: true }],
  ["inclusive per-item + discount", { items: [{ quantity: 1, unitPrice: 590, taxRate: 0.18 }, { quantity: 2, unitPrice: 52.5, taxRate: 0.05 }], discount: 75.5, taxInclusive: true }],
  ["half-cent rounding", { items: [{ quantity: 1, unitPrice: 1.005 }, { quantity: 1, unitPrice: 2.675 }], taxRate: 0.025 }],
  ["fractional quantity (kg)", { items: [{ quantity: 1.25, unitPrice: 64 }, { quantity: 0.5, unitPrice: 37.9 }], taxRate: 0.05 }],
  ["empty bill", { items: [] , taxRate: 0.05, packagingCharge: 10 }],
  ["legacy percent shop rate normalised", { items: [{ quantity: 1, unitPrice: 100 }], taxRate: 5 }],
  ["large restaurant bill", { items: Array.from({ length: 25 }, (_, i) => ({ quantity: (i % 4) + 1, unitPrice: 37.5 + i * 11.11, taxRate: i % 3 === 0 ? null : 0.05 })), discount: 123.45, taxRate: 0.05, packagingCharge: 35, chargesTaxExcluded: false }],
];

const out = cases.map(([name, input]) => {
  const r = mod.computeTotals(input);
  return {
    name,
    input,
    expected: {
      lineTotals: r.lines.map((l) => l.lineTotal),
      subtotal: r.subtotal,
      discountAmount: r.discountAmount,
      packagingCharge: r.packagingCharge,
      taxRate: r.taxRate,
      taxAmount: r.taxAmount,
      grandTotal: r.grandTotal,
    },
  };
});

const modes = ["cash", "CARD", "upi", "UPI/QR", "split", "credit", "Udhar", "khata", "Credit / Due", "Paytm", ""].map((m) => ({ input: m, normalized: mod.normalizePaymentMode(m), isCredit: mod.isCreditMode(m) }));
const khata = [
  { paymentMode: "Credit / Due", grandTotal: 436.5 },
  { paymentMode: "Cash", grandTotal: 100 },
  { paymentMode: "Split", grandTotal: 231, splitPayments: [{ mode: "Cash", amount: 100 }, { mode: "Credit", amount: 131 }] },
].map((i) => ({ input: i, expected: mod.khataDueAmount(i) }));
const dates = ["2026-12-25T18:29:59.000Z", "2026-12-25T18:30:00.000Z", "2027-01-01T00:00:00.000Z"].map((d) => ({ input: d, ddmm: mod.dateKeyDDMM(d), ymd: mod.ymd(d) }));

writeFileSync(
  "src-tauri/tests/fixtures/bill_math.json",
  JSON.stringify({ generatedFrom: "printigo backend src/utils/billMath.js", totals: out, paymentModes: modes, khataDue: khata, dates }, null, 2) + "\n",
);
console.log(`wrote ${out.length} totals cases, ${modes.length} payment modes`);
