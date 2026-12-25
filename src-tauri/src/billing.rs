//! Bill arithmetic. Kept tiny and pure so it can be mirrored 1:1 in
//! `src/services/billing.ts` (the live preview) and unit-tested on both sides.
//!
//! Rules:
//! - line total = round2(unit price × qty)
//! - subtotal   = Σ line totals
//! - discount   = flat amount or % of subtotal, clamped to [0, subtotal]
//! - tax is charged on (subtotal − discount):
//!   - exclusive: tax = round2(taxable × rate), total = taxable + tax
//!   - inclusive: total = taxable, tax = round2(taxable − taxable / (1 + rate))
//!
//! Note: the Flutter app taxed the pre-discount subtotal. Taxing the amount the
//! customer actually pays is the correct GST/VAT treatment, so desktop does that.

use crate::models::{Discount, DiscountKind};

/// Round half away from zero to 2 dp. The tiny epsilon absorbs binary
/// representation error (e.g. 4.4995 stored as 4.49949999…).
pub fn round2(v: f64) -> f64 {
    let scaled = v * 100.0;
    let r = (scaled + 1e-7_f64.copysign(scaled)).round() / 100.0;
    if r == 0.0 {
        0.0 // normalise -0.0
    } else {
        r
    }
}

pub fn line_total(unit_price: f64, quantity: i64) -> f64 {
    round2(unit_price * quantity as f64)
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Totals {
    pub subtotal: f64,
    pub discount: f64,
    pub tax: f64,
    pub total: f64,
}

pub fn compute_totals(
    line_totals: &[f64],
    discount: &Discount,
    tax_rate_percent: f64,
    tax_inclusive: bool,
) -> Totals {
    let subtotal = round2(line_totals.iter().sum());
    let raw_discount = match discount.kind {
        DiscountKind::Flat => discount.value,
        DiscountKind::Percent => subtotal * discount.value.clamp(0.0, 100.0) / 100.0,
    };
    let discount = round2(raw_discount.clamp(0.0, subtotal.max(0.0)));
    let taxable = round2(subtotal - discount);
    let rate = tax_rate_percent.max(0.0) / 100.0;

    let (tax, total) = if rate == 0.0 {
        (0.0, taxable)
    } else if tax_inclusive {
        (round2(taxable - taxable / (1.0 + rate)), taxable)
    } else {
        let tax = round2(taxable * rate);
        (tax, round2(taxable + tax))
    };

    Totals {
        subtotal,
        discount,
        tax,
        total: total.max(0.0),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn flat(v: f64) -> Discount {
        Discount { kind: DiscountKind::Flat, value: v }
    }

    #[test]
    fn exclusive_tax_after_discount() {
        // 2 × 100 + 250 + 2 × 50 = 550; −50 flat = 500; 10 % = 50 → 550
        let lines = [line_total(100.0, 2), line_total(250.0, 1), line_total(50.0, 2)];
        let t = compute_totals(&lines, &flat(50.0), 10.0, false);
        assert_eq!(t, Totals { subtotal: 550.0, discount: 50.0, tax: 50.0, total: 550.0 });
    }

    #[test]
    fn inclusive_tax_is_extracted_not_added() {
        let t = compute_totals(&[118.0], &flat(0.0), 18.0, true);
        assert_eq!(t.total, 118.0);
        assert_eq!(t.tax, 18.0);
    }

    #[test]
    fn percent_discount_and_rounding() {
        let lines = [line_total(33.33, 3)]; // 99.99
        let t = compute_totals(&lines, &Discount { kind: DiscountKind::Percent, value: 10.0 }, 5.0, false);
        assert_eq!(t.subtotal, 99.99);
        assert_eq!(t.discount, 10.0);
        assert_eq!(t.tax, 4.5); // 89.99 × 5 % = 4.4995
        assert_eq!(t.total, 94.49);
    }

    #[test]
    fn total_never_negative() {
        let t = compute_totals(&[20.0], &flat(500.0), 0.0, false);
        assert_eq!(t.discount, 20.0);
        assert_eq!(t.total, 0.0);
        let t = compute_totals(&[20.0], &flat(-5.0), 0.0, false);
        assert_eq!(t.discount, 0.0);
    }
}
