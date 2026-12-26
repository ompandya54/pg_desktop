//! Bill arithmetic — an exact port of the Printigo backend `src/utils/billMath.js`
//! (which mirrors mobile `lib/models/bill.dart`), mirrored again in
//! `src/services/billMath.ts`. All three are checked against the same fixture
//! file generated from the backend: `tests/fixtures/bill_math.json`.
//!
//! Rules (tax rates here are DECIMAL 0..1):
//! - subtotal = Σ qty × price (raw, not per-line rounded)
//! - discount = clamp(discount, 0, subtotal); percent = share of the raw subtotal (≤ 100 %)
//! - factor   = (subtotal − discount) / subtotal
//! - each line is taxed on `line × factor` at its own rate (else the bill rate)
//! - exclusive: total = subtotal − discount + packaging + tax
//! - inclusive: tax is extracted; total = subtotal − discount + packaging
//! - packaging is taxed (at the bill rate) only when `charges_tax_excluded` is false

use crate::models::{Discount, DiscountKind, SplitPayment};

/// JavaScript `Math.round((n + Number.EPSILON) * 100) / 100`, bit-for-bit.
pub fn round2(v: f64) -> f64 {
    let x = (v + f64::EPSILON) * 100.0;
    // JS Math.round: nearest integer, halves go towards +∞.
    let floor = x.floor();
    let r = if x - floor >= 0.5 { floor + 1.0 } else { floor };
    let out = r / 100.0;
    if out == 0.0 {
        0.0 // normalise -0.0
    } else {
        out
    }
}

/// Backend `normalizeDecimalRate`: legacy percents (> 1) become decimals.
pub fn normalize_decimal_rate(rate: f64) -> f64 {
    if !rate.is_finite() || rate <= 0.0 {
        0.0
    } else if rate > 1.0 {
        rate / 100.0
    } else {
        rate
    }
}

/// PERCENT (desktop storage) → DECIMAL (math & wire).
pub fn pct_to_decimal(pct: f64) -> f64 {
    if pct.is_finite() && pct > 0.0 {
        pct / 100.0
    } else {
        0.0
    }
}

/// Line total shown on receipts.
pub fn line_total(unit_price: f64, quantity: f64) -> f64 {
    round2(unit_price * quantity)
}

/// Backend `parseDiscount`: percent of the raw subtotal (capped at 100 %), else flat.
pub fn discount_amount(discount: &Discount, subtotal_raw: f64) -> f64 {
    let value = discount.value;
    if !value.is_finite() || value <= 0.0 {
        return 0.0;
    }
    match discount.kind {
        DiscountKind::Percent => subtotal_raw * value.min(100.0) / 100.0,
        DiscountKind::Flat => value,
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BillLine {
    pub quantity: f64,
    pub unit_price: f64,
    /// DECIMAL; `None` = bill rate.
    pub tax_rate: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Totals {
    pub line_totals: Vec<f64>,
    pub subtotal: f64,
    pub discount: f64,
    pub packaging: f64,
    /// Normalised bill rate (DECIMAL).
    pub tax_rate: f64,
    pub tax: f64,
    pub total: f64,
}

/// `discount` is an amount (resolve percent with [`discount_amount`] first).
pub fn compute_totals(
    lines: &[BillLine],
    discount: f64,
    bill_tax_rate: f64,
    tax_inclusive: bool,
    packaging_charge: f64,
    charges_tax_excluded: bool,
) -> Totals {
    let bill_rate = normalize_decimal_rate(bill_tax_rate);
    let raws: Vec<f64> = lines.iter().map(|l| l.quantity * l.unit_price).collect();
    // Same left-to-right summation order as the JS reducer.
    let mut subtotal_raw = 0.0;
    for r in &raws {
        subtotal_raw += r;
    }

    let disc = if discount > 0.0 && subtotal_raw > 0.0 { discount.min(subtotal_raw) } else { 0.0 };
    let factor = if subtotal_raw > 0.0 { (subtotal_raw - disc) / subtotal_raw } else { 1.0 };
    let pkg = if packaging_charge.is_finite() { packaging_charge.max(0.0) } else { 0.0 };

    let mut tax = 0.0;
    for (line, raw) in lines.iter().zip(&raws) {
        let rate = line.tax_rate.unwrap_or(bill_rate);
        if !(rate > 0.0) {
            continue;
        }
        let taxable = raw * factor;
        tax += if tax_inclusive { taxable - taxable / (1.0 + rate) } else { taxable * rate };
    }
    if pkg > 0.0 && !charges_tax_excluded && bill_rate > 0.0 {
        tax += if tax_inclusive { pkg - pkg / (1.0 + bill_rate) } else { pkg * bill_rate };
    }

    let after_discount = subtotal_raw - disc;
    let grand = if tax_inclusive { after_discount + pkg } else { after_discount + pkg + tax };

    Totals {
        line_totals: raws.iter().map(|r| round2(*r)).collect(),
        subtotal: round2(subtotal_raw),
        discount: round2(disc),
        packaging: round2(pkg),
        tax_rate: bill_rate,
        tax: round2(tax),
        total: round2(grand),
    }
}

/// CGST/SGST halves that always add back to `tax`.
pub fn split_gst(tax: f64) -> (f64, f64) {
    let cgst = round2(tax / 2.0);
    (cgst, round2(tax - cgst))
}

// ------------------------------------------------------------ payments

pub fn is_credit_mode(mode: &str) -> bool {
    let lower = mode.to_lowercase();
    lower.contains("credit") || lower.contains("due") || lower.contains("khata") || lower.contains("udhar")
}

/// Backend `normalizePaymentMode` (also maps the old desktop `cash|card|upi|credit`).
pub fn normalize_payment_mode(mode: &str) -> String {
    let raw = mode.trim();
    if raw.is_empty() {
        return "Cash".into();
    }
    match raw.to_lowercase().as_str() {
        "cash" => "Cash".into(),
        "card" | "debit card" | "credit card" => "Card".into(),
        "upi" | "qr" | "upi / qr" | "upi/qr" | "upi qr" => "UPI / QR".into(),
        "split" => "Split".into(),
        "credit" | "due" | "credit / due" | "credit/due" | "khata" | "udhar" => "Credit / Due".into(),
        _ => raw.chars().take(40).collect(),
    }
}

/// Mobile `Bill.khataDueAmount`.
pub fn khata_due_amount(payment_mode: &str, splits: &[SplitPayment], grand_total: f64) -> f64 {
    if !splits.is_empty() {
        return round2(splits.iter().filter(|s| is_credit_mode(&s.mode)).map(|s| s.amount).sum());
    }
    if is_credit_mode(payment_mode) {
        round2(grand_total)
    } else {
        0.0
    }
}

/// `None` when the split adds up to the total within 0.05, else the (rounded) sum.
pub fn split_mismatch(splits: &[SplitPayment], grand_total: f64) -> Option<f64> {
    if splits.is_empty() {
        return None;
    }
    let sum: f64 = splits.iter().map(|s| s.amount).sum();
    if (sum - grand_total).abs() < 0.05 {
        None
    } else {
        Some(round2(sum))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Item {
        quantity: f64,
        unit_price: f64,
        #[serde(default)]
        tax_rate: Option<f64>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Input {
        items: Vec<Item>,
        #[serde(default)]
        discount: f64,
        #[serde(default)]
        tax_rate: f64,
        #[serde(default)]
        tax_inclusive: bool,
        #[serde(default)]
        packaging_charge: f64,
        #[serde(default = "yes")]
        charges_tax_excluded: bool,
    }
    fn yes() -> bool {
        true
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Expected {
        line_totals: Vec<f64>,
        subtotal: f64,
        discount_amount: f64,
        packaging_charge: f64,
        tax_rate: f64,
        tax_amount: f64,
        grand_total: f64,
    }
    #[derive(Deserialize)]
    struct Case {
        name: String,
        input: Input,
        expected: Expected,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Mode {
        input: String,
        normalized: String,
        is_credit: bool,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Fixtures {
        totals: Vec<Case>,
        payment_modes: Vec<Mode>,
    }

    fn fixtures() -> Fixtures {
        serde_json::from_str(include_str!("../tests/fixtures/bill_math.json")).expect("fixture json")
    }

    #[test]
    fn parity_with_backend_bill_math() {
        for c in fixtures().totals {
            let lines: Vec<BillLine> = c
                .input
                .items
                .iter()
                .map(|i| BillLine { quantity: i.quantity, unit_price: i.unit_price, tax_rate: i.tax_rate })
                .collect();
            let t = compute_totals(
                &lines,
                c.input.discount,
                c.input.tax_rate,
                c.input.tax_inclusive,
                c.input.packaging_charge,
                c.input.charges_tax_excluded,
            );
            let e = &c.expected;
            assert_eq!(t.line_totals, e.line_totals, "{}: line totals", c.name);
            assert_eq!(t.subtotal, e.subtotal, "{}: subtotal", c.name);
            assert_eq!(t.discount, e.discount_amount, "{}: discount", c.name);
            assert_eq!(t.packaging, e.packaging_charge, "{}: packaging", c.name);
            assert_eq!(t.tax_rate, e.tax_rate, "{}: rate", c.name);
            assert_eq!(t.tax, e.tax_amount, "{}: tax", c.name);
            assert_eq!(t.total, e.grand_total, "{}: total", c.name);
        }
    }

    #[test]
    fn payment_modes_match_backend() {
        for m in fixtures().payment_modes {
            assert_eq!(normalize_payment_mode(&m.input), m.normalized, "{}", m.input);
            assert_eq!(is_credit_mode(&m.input), m.is_credit, "{}", m.input);
        }
    }

    #[test]
    fn js_rounding_semantics() {
        assert_eq!(round2(1.005), 1.01); // EPSILON nudge, same as JS
        assert_eq!(round2(4.4995), 4.5);
        assert_eq!(round2(-0.001), 0.0);
        assert_eq!(round2(2.675), 2.68);
    }

    #[test]
    fn percent_discount_and_split_helpers() {
        let d = Discount { kind: DiscountKind::Percent, value: 150.0 };
        assert_eq!(discount_amount(&d, 80.0), 80.0);
        let splits = vec![
            SplitPayment { mode: "Cash".into(), amount: 100.0 },
            SplitPayment { mode: "Credit / Due".into(), amount: 131.0 },
        ];
        assert_eq!(split_mismatch(&splits, 231.03), None);
        assert_eq!(split_mismatch(&splits, 240.0), Some(231.0));
        assert_eq!(khata_due_amount("Split", &splits, 231.0), 131.0);
        assert_eq!(khata_due_amount("Credit / Due", &[], 99.5), 99.5);
        let (c, s) = split_gst(4.51);
        assert_eq!(round2(c + s), 4.51);
    }
}
