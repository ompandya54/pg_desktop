//! Pure-Rust receipt PDF 1.4 generator (58mm / 80mm thermal layout).
//! Produces a self-contained vector-text PDF with zero external dependencies.

use chrono::{DateTime, Local};
use serde::Deserialize;

use super::escpos::Paper;
use crate::models::SaleRecord;

struct PdfLine {
    text: String,
    bold: bool,
    size: f32,
    center: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatementBillRow {
    pub bill_number: String,
    pub date: String,
    pub payment_label: String,
    pub amount: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatementPdfInput {
    pub shop_name: String,
    pub shop_address: String,
    pub shop_phone: String,
    pub customer_name: String,
    pub customer_phone: String,
    pub range_label: String,
    pub bill_count: usize,
    pub period_spent: String,
    pub pending_due: String,
    pub bills: Vec<StatementBillRow>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuesReportRow {
    pub name: String,
    pub phone: String,
    pub bill_count: usize,
    pub total_spent: String,
    pub pending_due: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuesReportPdfInput {
    pub shop_name: String,
    pub shop_phone: String,
    pub total_due: String,
    pub rows: Vec<DuesReportRow>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SalesStatementRow {
    pub bill_number: String,
    pub date: String,
    pub customer: String,
    pub payment_label: String,
    pub amount: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SalesStatementPdfInput {
    pub shop_name: String,
    pub shop_phone: String,
    pub period_label: String,
    pub bill_count: usize,
    pub total_revenue: String,
    pub total_profit: String,
    pub payment_summary: String,
    pub bills: Vec<SalesStatementRow>,
}

fn sanitize_pdf_text(s: &str) -> String {
    let replaced = s
        .replace('₹', "Rs.")
        .replace('×', "x")
        .replace(['—', '–'], "-")
        .replace(['’', '‘'], "'")
        .replace(['“', '”'], "\"");
    let mut out = String::with_capacity(replaced.len());
    for ch in replaced.chars() {
        let c = if ch.is_ascii() && !ch.is_ascii_control() { ch } else { ' ' };
        match c {
            '\\' => out.push_str("\\\\"),
            '(' => out.push_str("\\("),
            ')' => out.push_str("\\)"),
            _ => out.push(c),
        }
    }
    out
}

fn fmt_amt(v: f64) -> String {
    format!("{:.2}", v)
}

fn currency_prefix(sym: &str) -> String {
    let clean = sanitize_pdf_text(sym.trim());
    if clean.is_empty() {
        "Rs.".into()
    } else if clean == "Rs." || clean == "Rs" {
        "Rs.".into()
    } else {
        clean
    }
}

fn left_right(left: &str, right: &str, cols: usize) -> String {
    let l = sanitize_pdf_text(left);
    let r = sanitize_pdf_text(right);
    let l_len = l.chars().count();
    let r_len = r.chars().count();
    if l_len + r_len + 1 <= cols {
        format!("{l}{}{r}", " ".repeat(cols - l_len - r_len))
    } else {
        format!("{l} {r}")
    }
}

fn wrap_text(s: &str, max_cols: usize) -> Vec<String> {
    let mut lines = Vec::new();
    for raw in s.lines() {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut cur = String::new();
        for word in trimmed.split_whitespace() {
            if cur.is_empty() {
                if word.chars().count() <= max_cols {
                    cur.push_str(word);
                } else {
                    for chunk in word.chars().collect::<Vec<_>>().chunks(max_cols) {
                        lines.push(chunk.iter().collect());
                    }
                }
            } else if cur.chars().count() + 1 + word.chars().count() <= max_cols {
                cur.push(' ');
                cur.push_str(word);
            } else {
                lines.push(cur);
                cur = word.to_string();
            }
        }
        if !cur.is_empty() {
            lines.push(cur);
        }
    }
    lines
}

fn format_date_time(iso: &str) -> (String, String) {
    if let Ok(dt) = DateTime::parse_from_rfc3339(iso) {
        (dt.format("%d %b %Y").to_string(), dt.format("%I:%M %p").to_string())
    } else {
        (iso.chars().take(10).collect(), String::new())
    }
}

fn payment_label(m: &str) -> String {
    crate::billing::normalize_payment_mode(m)
}

pub fn render_receipt_pdf(sale: &SaleRecord, paper: Paper) -> Vec<u8> {
    let cols = paper.cols();
    let dash = "-".repeat(cols);
    let cur = currency_prefix(&sale.shop.currency_symbol);
    let money = |v: f64| format!("{cur}{}", fmt_amt(v));
    let mut lines: Vec<PdfLine> = Vec::new();

    let push_normal = |lines: &mut Vec<PdfLine>, text: String, bold: bool, center: bool| {
        lines.push(PdfLine { text, bold, size: 8.0, center });
    };

    if !sale.shop.name.trim().is_empty() {
        for w in wrap_text(&sale.shop.name, cols.saturating_sub(4).max(16)) {
            lines.push(PdfLine { text: w, bold: true, size: 10.5, center: true });
        }
    }
    if !sale.shop.address.trim().is_empty() {
        for w in wrap_text(&sale.shop.address, cols) {
            push_normal(&mut lines, w, false, true);
        }
    }
    if !sale.shop.phone.trim().is_empty() {
        push_normal(&mut lines, sale.shop.phone.trim().to_string(), false, true);
    }
    if !sale.shop.tax_id.trim().is_empty() {
        let label = if sale.tax_label.to_uppercase().contains("GST") { "GSTIN" } else { "Tax ID" };
        push_normal(&mut lines, format!("{label}: {}", sale.shop.tax_id.trim()), false, true);
    }

    push_normal(&mut lines, dash.clone(), false, false);
    let (date_str, time_str) = format_date_time(&sale.created_at);
    push_normal(&mut lines, left_right(&format!("Bill No: {}", sale.bill_number), &date_str, cols), true, false);
    if !time_str.is_empty() {
        push_normal(&mut lines, left_right("", &time_str, cols), false, false);
    }
    if !sale.customer_name.trim().is_empty() {
        push_normal(
            &mut lines,
            left_right(&format!("Cust: {}", sale.customer_name.trim()), sale.customer_phone.trim(), cols),
            false,
            false,
        );
    }

    push_normal(&mut lines, dash.clone(), false, false);
    let is80 = paper == Paper::Mm80;
    let header = if is80 {
        format!("{:<24} {:>4} {:>8} {:>9}", "Item", "Qty", "Rate", "Amount")
    } else {
        format!("{:<16} {:>4} {:>10}", "Item", "Qty", "Amount")
    };
    push_normal(&mut lines, header, true, false);
    push_normal(&mut lines, dash.clone(), false, false);

    let name_w = if is80 { 24 } else { 16 };
    for item in &sale.items {
        let display = match &item.variant_name {
            Some(v) if !v.trim().is_empty() => format!("{} ({})", item.name, v.trim()),
            _ => item.name.clone(),
        };
        let wrapped = wrap_text(&display, name_w);
        let first = wrapped.first().cloned().unwrap_or_default();
        let line = if is80 {
            format!("{:<24} {:>4} {:>8} {:>9}", first, item.quantity, fmt_amt(item.unit_price), fmt_amt(item.line_total))
        } else {
            format!("{:<16} {:>4} {:>10}", first, item.quantity, fmt_amt(item.line_total))
        };
        push_normal(&mut lines, line, false, false);
        for extra in wrapped.into_iter().skip(1) {
            push_normal(&mut lines, extra, false, false);
        }
    }

    push_normal(&mut lines, dash.clone(), false, false);
    let total_qty: i64 = sale.items.iter().map(|i| i.quantity).sum();
    push_normal(&mut lines, left_right(&format!("Items: {}  Qty: {}", sale.items.len(), total_qty), &money(sale.subtotal), cols), false, false);
    if sale.discount_amount > 0.0 {
        push_normal(&mut lines, left_right("Discount", &format!("-{}", money(sale.discount_amount)), cols), false, false);
    }
    if sale.packaging_charge > 0.0 {
        push_normal(&mut lines, left_right("Packaging", &money(sale.packaging_charge), cols), false, false);
    }
    if sale.tax_amount > 0.0 {
        let tl = if sale.tax_label.trim().is_empty() { "Tax" } else { sale.tax_label.trim() };
        let incl = if sale.tax_inclusive { " incl." } else { "" };
        if sale.shop.split_gst_cgst_sgst && tl.eq_ignore_ascii_case("gst") {
            let (cgst, sgst) = crate::billing::split_gst(sale.tax_amount);
            push_normal(&mut lines, left_right(&format!("CGST{incl}"), &money(cgst), cols), false, false);
            push_normal(&mut lines, left_right(&format!("SGST{incl}"), &money(sgst), cols), false, false);
        } else {
            push_normal(&mut lines, left_right(&format!("{tl} ({}%){incl}", sale.tax_rate), &money(sale.tax_amount), cols), false, false);
        }
    }

    push_normal(&mut lines, dash.clone(), false, false);
    lines.push(PdfLine {
        text: left_right("TOTAL", &money(sale.total_amount), cols),
        bold: true,
        size: 9.0,
        center: false,
    });
    if sale.split_payments.is_empty() {
        push_normal(&mut lines, left_right("Paid by", &payment_label(&sale.payment_method), cols), false, false);
    } else {
        for sp in &sale.split_payments {
            push_normal(&mut lines, left_right(&payment_label(&sp.mode), &money(sp.amount), cols), false, false);
        }
    }
    if sale.khata_due_amount > 0.0 {
        if sale.paid_amount > 0.0 {
            push_normal(&mut lines, left_right("Paid now", &money(sale.paid_amount), cols), false, false);
        }
        push_normal(&mut lines, left_right("Due (Khata)", &money(sale.khata_due_amount), cols), true, false);
    }
    push_normal(&mut lines, dash, false, false);

    if !sale.shop.footer_message.trim().is_empty() {
        for w in wrap_text(&sale.shop.footer_message, cols) {
            push_normal(&mut lines, w, true, true);
        }
    }
    lines.push(PdfLine {
        text: "Thank You!".into(),
        bold: false,
        size: 7.0,
        center: true,
    });

    let page_w: f32 = if is80 { 226.77 } else { 164.41 };
    let margin_x: f32 = 8.0;
    let margin_y: f32 = 14.0;
    let line_h: f32 = 11.5;
    let page_h: f32 = margin_y * 2.0 + (lines.len() as f32) * line_h + 6.0;
    build_pdf_document(page_w, page_h, margin_x, margin_y, line_h, &lines)
}

fn build_pdf_document(
    page_w: f32,
    page_h: f32,
    margin_x: f32,
    margin_y: f32,
    line_h: f32,
    lines: &[PdfLine],
) -> Vec<u8> {
    let mut stream = String::new();
    stream.push_str("BT\n");
    let mut y = page_h - margin_y - 8.0;
    for l in lines {
        let font = if l.bold { "F2" } else { "F1" };
        let safe = sanitize_pdf_text(&l.text);
        let char_w = l.size * 0.6;
        let text_w = (l.text.chars().count() as f32) * char_w;
        let x = if l.center {
            ((page_w - text_w) * 0.5).max(margin_x)
        } else {
            margin_x
        };
        stream.push_str(&format!("/{font} {:.1} Tf\n1 0 0 1 {:.2} {:.2} Tm\n({safe}) Tj\n", l.size, x, y));
        y -= line_h;
    }
    stream.push_str("ET\n");

    let mut pdf = Vec::<u8>::new();
    pdf.extend_from_slice(b"%PDF-1.4\n");
    let mut offsets: Vec<usize> = Vec::with_capacity(7);

    let push_obj = |pdf: &mut Vec<u8>, offsets: &mut Vec<usize>, id: usize, body: &str| {
        offsets.push(pdf.len());
        pdf.extend_from_slice(format!("{id} 0 obj\n{body}\nendobj\n").as_bytes());
    };

    push_obj(&mut pdf, &mut offsets, 1, "<< /Type /Catalog /Pages 2 0 R >>");
    push_obj(&mut pdf, &mut offsets, 2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
    push_obj(
        &mut pdf,
        &mut offsets,
        3,
        &format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {page_w:.2} {page_h:.2}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>"
        ),
    );
    push_obj(&mut pdf, &mut offsets, 4, "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>");
    push_obj(&mut pdf, &mut offsets, 5, "<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>");
    push_obj(
        &mut pdf,
        &mut offsets,
        6,
        &format!("<< /Length {} >>\nstream\n{stream}endstream", stream.len()),
    );

    let xref_pos = pdf.len();
    pdf.extend_from_slice(format!("xref\n0 {}\n0000000000 65535 f \n", offsets.len() + 1).as_bytes());
    for off in offsets {
        pdf.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
    }
    pdf.extend_from_slice(
        format!("trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n").as_bytes(),
    );
    pdf
}

fn fit_col(s: &str, width: usize) -> String {
    let clean = sanitize_pdf_text(s);
    let chars: Vec<char> = clean.chars().collect();
    if chars.len() <= width {
        format!("{clean:<width$}")
    } else if width > 1 {
        let mut out: String = chars.into_iter().take(width - 1).collect();
        out.push('.');
        out
    } else {
        chars.into_iter().take(width).collect()
    }
}

pub fn render_statement_pdf(input: &StatementPdfInput) -> Vec<u8> {
    let cols = 88usize;
    let dash = "-".repeat(cols);
    let mut lines: Vec<PdfLine> = Vec::new();
    let push = |lines: &mut Vec<PdfLine>, text: String, bold: bool, size: f32, center: bool| {
        lines.push(PdfLine { text, bold, size, center });
    };

    push(&mut lines, input.shop_name.trim().to_string(), true, 13.0, false);
    if !input.shop_address.trim().is_empty() {
        for w in wrap_text(&input.shop_address, cols) {
            push(&mut lines, w, false, 9.0, false);
        }
    }
    if !input.shop_phone.trim().is_empty() {
        push(&mut lines, format!("Phone: {}", input.shop_phone.trim()), false, 9.0, false);
    }
    push(&mut lines, dash.clone(), false, 9.0, false);
    push(&mut lines, format!("CUSTOMER STATEMENT: {}", input.customer_name.trim()), true, 11.0, false);
    if !input.customer_phone.trim().is_empty() {
        push(&mut lines, format!("Phone: {}", input.customer_phone.trim()), false, 9.0, false);
    }
    push(
        &mut lines,
        left_right(&format!("Period: {}", input.range_label), &format!("Generated: {}", Local::now().format("%d %b %Y")), cols),
        false,
        9.0,
        false,
    );
    push(&mut lines, dash.clone(), false, 9.0, false);
    push(
        &mut lines,
        format!(
            "Bills: {:<8}   Period Spend: {:<18}   Pending Due: {}",
            input.bill_count,
            sanitize_pdf_text(&input.period_spent),
            sanitize_pdf_text(&input.pending_due)
        ),
        true,
        9.5,
        false,
    );
    push(&mut lines, dash.clone(), false, 9.0, false);
    push(
        &mut lines,
        format!("{:<16} {:<16} {:<24} {:>29}", "Bill #", "Date", "Payment", "Amount"),
        true,
        9.0,
        false,
    );
    push(&mut lines, dash.clone(), false, 9.0, false);

    if input.bills.is_empty() {
        push(&mut lines, "No bills found in the selected date range.".into(), false, 9.0, true);
    } else {
        for b in &input.bills {
            push(
                &mut lines,
                format!(
                    "{} {} {} {:>29}",
                    fit_col(&format!("#{}", b.bill_number), 16),
                    fit_col(&b.date, 16),
                    fit_col(&b.payment_label, 24),
                    sanitize_pdf_text(&b.amount),
                ),
                false,
                9.0,
                false,
            );
        }
    }
    push(&mut lines, dash, false, 9.0, false);
    push(&mut lines, "Generated by Printigo".into(), false, 8.0, true);

    let line_h = 13.5f32;
    let margin_y = 28.0f32;
    let page_w = 595.28f32;
    let page_h = (841.89f32).max(margin_y * 2.0 + (lines.len() as f32) * line_h + 16.0);
    build_pdf_document(page_w, page_h, 32.0, margin_y, line_h, &lines)
}

pub fn render_sales_statement_pdf(input: &SalesStatementPdfInput) -> Vec<u8> {
    let cols = 88usize;
    let dash = "-".repeat(cols);
    let mut lines: Vec<PdfLine> = Vec::new();
    let push = |lines: &mut Vec<PdfLine>, text: String, bold: bool, size: f32, center: bool| {
        lines.push(PdfLine { text, bold, size, center });
    };

    push(&mut lines, input.shop_name.trim().to_string(), true, 13.0, false);
    if !input.shop_phone.trim().is_empty() {
        push(&mut lines, format!("Phone: {}", input.shop_phone.trim()), false, 9.0, false);
    }
    push(&mut lines, dash.clone(), false, 9.0, false);
    push(
        &mut lines,
        left_right("SALES STATEMENT", &format!("Generated: {}", Local::now().format("%d %b %Y")), 72),
        true,
        11.0,
        false,
    );
    push(&mut lines, format!("Period: {}", input.period_label), false, 9.0, false);
    push(
        &mut lines,
        format!(
            "Bills: {:<8}   Revenue: {:<18}   Profit: {}",
            input.bill_count,
            sanitize_pdf_text(&input.total_revenue),
            sanitize_pdf_text(&input.total_profit),
        ),
        true,
        9.5,
        false,
    );
    if !input.payment_summary.trim().is_empty() {
        for w in wrap_text(&input.payment_summary, cols) {
            push(&mut lines, w, false, 8.5, false);
        }
    }
    push(&mut lines, dash.clone(), false, 9.0, false);
    push(
        &mut lines,
        format!("{:<14} {:<14} {:<24} {:<16} {:>16}", "Bill #", "Date", "Customer", "Payment", "Amount"),
        true,
        9.0,
        false,
    );
    push(&mut lines, dash.clone(), false, 9.0, false);

    if input.bills.is_empty() {
        push(&mut lines, "No bills found in this period.".into(), false, 9.0, true);
    } else {
        for b in &input.bills {
            push(
                &mut lines,
                format!(
                    "{} {} {} {} {:>16}",
                    fit_col(&format!("#{}", b.bill_number), 14),
                    fit_col(&b.date, 14),
                    fit_col(if b.customer.trim().is_empty() { "Walk-in" } else { b.customer.trim() }, 24),
                    fit_col(&b.payment_label, 16),
                    sanitize_pdf_text(&b.amount),
                ),
                false,
                9.0,
                false,
            );
        }
    }
    push(&mut lines, dash, false, 9.0, false);
    push(&mut lines, "Generated by Printigo".into(), false, 8.0, true);

    let line_h = 13.5f32;
    let margin_y = 28.0f32;
    let page_w = 595.28f32;
    let page_h = (841.89f32).max(margin_y * 2.0 + (lines.len() as f32) * line_h + 16.0);
    build_pdf_document(page_w, page_h, 32.0, margin_y, line_h, &lines)
}

pub fn render_dues_report_pdf(input: &DuesReportPdfInput) -> Vec<u8> {
    let cols = 88usize;
    let dash = "-".repeat(cols);
    let mut lines: Vec<PdfLine> = Vec::new();
    let push = |lines: &mut Vec<PdfLine>, text: String, bold: bool, size: f32, center: bool| {
        lines.push(PdfLine { text, bold, size, center });
    };

    push(&mut lines, input.shop_name.trim().to_string(), true, 13.0, false);
    if !input.shop_phone.trim().is_empty() {
        push(&mut lines, format!("Phone: {}", input.shop_phone.trim()), false, 9.0, false);
    }
    push(&mut lines, dash.clone(), false, 9.0, false);
    push(
        &mut lines,
        left_right("CUSTOMER DUES REPORT", &format!("Date: {}", Local::now().format("%d %b %Y")), 72),
        true,
        11.0,
        false,
    );
    push(
        &mut lines,
        format!("Customers with Due: {}   Total Pending Due: {}", input.rows.len(), sanitize_pdf_text(&input.total_due)),
        true,
        9.5,
        false,
    );
    push(&mut lines, dash.clone(), false, 9.0, false);
    push(
        &mut lines,
        format!("{:<26} {:<16} {:>7} {:>17} {:>18}", "Customer", "Phone", "Bills", "Total Spent", "Pending Due"),
        true,
        9.0,
        false,
    );
    push(&mut lines, dash.clone(), false, 9.0, false);

    for r in &input.rows {
        push(
            &mut lines,
            format!(
                "{} {} {:>7} {:>17} {:>18}",
                fit_col(&r.name, 26),
                fit_col(if r.phone.is_empty() { "-" } else { &r.phone }, 16),
                r.bill_count,
                sanitize_pdf_text(&r.total_spent),
                sanitize_pdf_text(&r.pending_due),
            ),
            false,
            9.0,
            false,
        );
    }
    push(&mut lines, dash, false, 9.0, false);
    push(&mut lines, "Generated by Printigo".into(), false, 8.0, true);

    let line_h = 13.5f32;
    let margin_y = 28.0f32;
    let page_w = 595.28f32;
    let page_h = (841.89f32).max(margin_y * 2.0 + (lines.len() as f32) * line_h + 16.0);
    build_pdf_document(page_w, page_h, 32.0, margin_y, line_h, &lines)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{SaleItem, ShopSnapshot};

    #[test]
    fn generates_valid_receipt_pdf() {
        let sale = SaleRecord {
            id: "s1".into(),
            bill_number: "261224-007".into(),
            bill_date: "2026-12-24".into(),
            created_at: "2026-12-24T10:58:00+05:30".into(),
            customer_name: "".into(),
            customer_phone: "".into(),
            items: vec![SaleItem {
                product_id: Some("p1".into()),
                variant_id: None,
                name: "Amul Lassi 200ml".into(),
                variant_name: None,
                category: "Drinks".into(),
                sub_category: "".into(),
                quantity: 1,
                unit_price: 25.0,
                cost_price: 15.0,
                line_total: 25.0,
                ..Default::default()
            }],
            subtotal: 25.0,
            discount_amount: 0.0,
            tax_rate: 0.0,
            tax_label: "Tax".into(),
            tax_inclusive: false,
            tax_amount: 0.0,
            total_amount: 25.0,
            paid_amount: 25.0,
            customer_id: "".into(),
            payment_method: "cash".into(),
            shop: ShopSnapshot::default(),
            ..Default::default()
        };

        let bytes = render_receipt_pdf(&sale, Paper::Mm58);
        let text = String::from_utf8_lossy(&bytes);
        assert!(text.starts_with("%PDF-1.4"));
        assert!(text.contains("261224-007"));
        assert!(text.contains("TOTAL"));
        assert!(text.trim_end().ends_with("%%EOF"));
    }

    #[test]
    fn generates_valid_statement_and_dues_pdfs() {
        let st_bytes = render_statement_pdf(&StatementPdfInput {
            shop_name: "Spice Garden".into(),
            shop_address: "MG Road".into(),
            shop_phone: "9876543210".into(),
            customer_name: "Asha".into(),
            customer_phone: "9999988888".into(),
            range_label: "2026-12-01 to 2026-12-31".into(),
            bill_count: 1,
            period_spent: "₹250.00".into(),
            pending_due: "₹100.00".into(),
            bills: vec![StatementBillRow {
                bill_number: "261224-007".into(),
                date: "24 Dec 2026".into(),
                payment_label: "Borrow / Credit".into(),
                amount: "₹250.00".into(),
            }],
        });
        let st_text = String::from_utf8_lossy(&st_bytes);
        assert!(st_text.starts_with("%PDF-1.4"));
        assert!(st_text.contains("CUSTOMER STATEMENT: Asha"));
        assert!(st_text.contains("Rs.250.00"));
        assert!(st_text.trim_end().ends_with("%%EOF"));

        let dues_bytes = render_dues_report_pdf(&DuesReportPdfInput {
            shop_name: "Spice Garden".into(),
            shop_phone: "9876543210".into(),
            total_due: "₹100.00".into(),
            rows: vec![DuesReportRow {
                name: "Asha".into(),
                phone: "9999988888".into(),
                bill_count: 1,
                total_spent: "₹250.00".into(),
                pending_due: "₹100.00".into(),
            }],
        });
        let dues_text = String::from_utf8_lossy(&dues_bytes);
        assert!(dues_text.starts_with("%PDF-1.4"));
        assert!(dues_text.contains("CUSTOMER DUES REPORT"));
        assert!(dues_text.contains("Asha"));
        assert!(dues_text.trim_end().ends_with("%%EOF"));

        let sales_bytes = render_sales_statement_pdf(&SalesStatementPdfInput {
            shop_name: "Spice Garden".into(),
            shop_phone: "9876543210".into(),
            period_label: "Today".into(),
            bill_count: 1,
            total_revenue: "₹500.00".into(),
            total_profit: "₹150.00".into(),
            payment_summary: "Cash: ₹300.00 | UPI: ₹200.00".into(),
            bills: vec![SalesStatementRow {
                bill_number: "261224-007".into(),
                date: "24 Dec 2026".into(),
                customer: "Walk-in".into(),
                payment_label: "Cash".into(),
                amount: "₹500.00".into(),
            }],
        });
        let sales_text = String::from_utf8_lossy(&sales_bytes);
        assert!(sales_text.starts_with("%PDF-1.4"));
        assert!(sales_text.contains("SALES STATEMENT"));
        assert!(sales_text.contains("Rs.500.00"));
        assert!(sales_text.trim_end().ends_with("%%EOF"));
    }
}
