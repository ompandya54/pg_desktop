//! ESC/POS byte builder and receipt layouts.
//!
//! Port of `print_service.dart` (+ the logo path of `esc_pos_utils_plus`):
//! 58 mm = 32 columns / 384 dots, 80 mm = 48 columns / 576 dots.

use std::path::Path;

use chrono::DateTime;

use crate::error::{AppError, AppResult};
use crate::models::SaleRecord;

const ESC: u8 = 0x1B;
const GS: u8 = 0x1D;
const LF: u8 = 0x0A;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Paper {
    Mm58,
    Mm80,
}

impl Paper {
    pub fn parse(s: &str) -> Self {
        if s.trim() == "80mm" {
            Paper::Mm80
        } else {
            Paper::Mm58
        }
    }
    pub fn cols(self) -> usize {
        match self {
            Paper::Mm58 => 32,
            Paper::Mm80 => 48,
        }
    }
    pub fn dots(self) -> u32 {
        match self {
            Paper::Mm58 => 384,
            Paper::Mm80 => 576,
        }
    }
    pub fn label(self) -> &'static str {
        match self {
            Paper::Mm58 => "58mm",
            Paper::Mm80 => "80mm",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Align {
    Left,
    Center,
    Right,
}

pub struct EscPos {
    buf: Vec<u8>,
    pub paper: Paper,
}

impl EscPos {
    pub fn new(paper: Paper) -> Self {
        let mut s = Self { buf: Vec::with_capacity(2048), paper };
        s.raw(&[ESC, b'@']); // initialise
        s.raw(&[ESC, b't', 0]); // code page PC437
        s
    }

    pub fn cols(&self) -> usize {
        self.paper.cols()
    }

    pub fn raw(&mut self, bytes: &[u8]) -> &mut Self {
        self.buf.extend_from_slice(bytes);
        self
    }

    pub fn align(&mut self, a: Align) -> &mut Self {
        let n = match a {
            Align::Left => 0,
            Align::Center => 1,
            Align::Right => 2,
        };
        self.raw(&[ESC, b'a', n])
    }

    pub fn bold(&mut self, on: bool) -> &mut Self {
        self.raw(&[ESC, b'E', on as u8])
    }

    /// Character magnification, 1..=8 in each direction.
    pub fn size(&mut self, width: u8, height: u8) -> &mut Self {
        let w = width.clamp(1, 8) - 1;
        let h = height.clamp(1, 8) - 1;
        self.raw(&[GS, b'!', (w << 4) | h])
    }

    pub fn font_b(&mut self, on: bool) -> &mut Self {
        self.raw(&[ESC, b'M', on as u8])
    }

    /// Print `text` followed by a line feed. Non-ASCII is transliterated.
    pub fn line(&mut self, text: &str) -> &mut Self {
        let clean = sanitize(text);
        self.buf.extend_from_slice(clean.as_bytes());
        self.buf.push(LF);
        self
    }

    /// Word-wrap `text` to `width` columns and print each line.
    pub fn wrapped(&mut self, text: &str, width: usize) -> &mut Self {
        for l in wrap(&sanitize(text), width) {
            self.line(&l);
        }
        self
    }

    pub fn separator(&mut self, ch: char) -> &mut Self {
        let s: String = std::iter::repeat_n(ch, self.cols()).collect();
        self.line(&s)
    }

    pub fn feed(&mut self, lines: u8) -> &mut Self {
        self.raw(&[ESC, b'd', lines])
    }

    /// Feed to the cutter and partial-cut.
    pub fn cut(&mut self) -> &mut Self {
        self.raw(&[GS, b'V', 66, 0])
    }

    /// Kick cash drawer on pin 2.
    pub fn open_drawer(&mut self) -> &mut Self {
        self.raw(&[ESC, b'p', 0, 25, 250])
    }

    /// `GS v 0` raster image. `bits` is row-major, 1 = black, `width_bytes` per row.
    pub fn raster(&mut self, width_bytes: usize, height: usize, bits: &[u8]) -> &mut Self {
        // Many printers choke on very tall single images: send in bands.
        const BAND: usize = 64;
        let mut y = 0;
        while y < height {
            let h = BAND.min(height - y);
            self.raw(&[
                GS,
                b'v',
                b'0',
                0,
                (width_bytes & 0xFF) as u8,
                (width_bytes >> 8) as u8,
                (h & 0xFF) as u8,
                (h >> 8) as u8,
            ]);
            self.raw(&bits[y * width_bytes..(y + h) * width_bytes]);
            y += h;
        }
        self
    }

    pub fn finish(self) -> Vec<u8> {
        self.buf
    }
}

// ------------------------------------------------------------ text utils

/// Thermal printers only reliably print ASCII in their default code page.
pub fn sanitize(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            c if c.is_ascii() && !c.is_ascii_control() => c.to_string(),
            '\t' => " ".into(),
            '‘' | '’' | '′' => "'".into(),
            '“' | '”' | '″' => "\"".into(),
            '–' | '—' | '−' => "-".into(),
            '•' | '·' => "*".into(),
            '×' => "x".into(),
            '…' => "...".into(),
            '\u{a0}' => " ".into(),
            c => currency_ascii(&c.to_string()).map(|s| s.trim().to_string()).unwrap_or_else(|| "?".into()),
        })
        .collect()
}

fn currency_ascii(sym: &str) -> Option<&'static str> {
    Some(match sym {
        "₹" => "Rs. ",
        "€" => "EUR ",
        "£" => "GBP ",
        "₽" => "RUB ",
        "₱" => "PHP ",
        "₩" => "KRW ",
        "₦" => "NGN ",
        "৳" => "BDT ",
        "¥" => "JPY ",
        "฿" => "THB ",
        "₫" => "VND ",
        "₺" => "TRY ",
        "₴" => "UAH ",
        "₪" => "ILS ",
        "₡" => "CRC ",
        "₲" => "PYG ",
        _ => return None,
    })
}

/// ASCII currency prefix (mirrors `CurrencyUtils.asciiSafePrefix`).
pub fn ascii_currency_prefix(symbol: &str) -> String {
    let t = symbol.trim();
    if t.is_empty() {
        return String::new();
    }
    if let Some(s) = currency_ascii(t) {
        return s.to_string();
    }
    let clean = sanitize(t);
    if clean.chars().count() > 1 && !clean.ends_with('$') {
        format!("{clean} ")
    } else {
        clean
    }
}

/// `1234.5` → `1,234.50`
pub fn format_amount(v: f64) -> String {
    let neg = v < 0.0;
    let cents = (v.abs() * 100.0).round() as u64;
    let int = (cents / 100).to_string();
    let mut grouped = String::new();
    for (i, ch) in int.chars().enumerate() {
        if i > 0 && (int.len() - i).is_multiple_of(3) {
            grouped.push(',');
        }
        grouped.push(ch);
    }
    format!("{}{}.{:02}", if neg { "-" } else { "" }, grouped, cents % 100)
}

pub fn format_qty(v: f64) -> String {
    if v.fract() == 0.0 {
        format!("{}", v as i64)
    } else {
        format!("{v:.2}")
    }
}

pub fn wrap(text: &str, width: usize) -> Vec<String> {
    let width = width.max(1);
    let mut out = vec![];
    for para in text.split('\n') {
        let mut cur = String::new();
        for word in para.split_whitespace() {
            let mut word = word.to_string();
            // Hard-break words longer than a line.
            while word.chars().count() > width {
                if !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
                let head: String = word.chars().take(width).collect();
                word = word.chars().skip(width).collect();
                out.push(head);
            }
            let needed = if cur.is_empty() { word.len() } else { cur.len() + 1 + word.len() };
            if needed > width && !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
            if !cur.is_empty() {
                cur.push(' ');
            }
            cur.push_str(&word);
        }
        if !cur.is_empty() || out.is_empty() {
            out.push(cur);
        }
    }
    out
}

fn pad(text: &str, width: usize, align: Align) -> String {
    let t: String = text.chars().take(width).collect();
    let len = t.chars().count();
    let space = width - len;
    match align {
        Align::Left => format!("{t}{}", " ".repeat(space)),
        Align::Right => format!("{}{t}", " ".repeat(space)),
        Align::Center => {
            let l = space / 2;
            format!("{}{t}{}", " ".repeat(l), " ".repeat(space - l))
        }
    }
}

/// Fixed-width columns. Widths must sum to the line width.
pub fn columns(cells: &[(&str, usize, Align)]) -> String {
    cells.iter().map(|(t, w, a)| pad(&sanitize(t), *w, *a)).collect()
}

/// Left text and right text on one line; left is truncated to fit.
pub fn left_right(left: &str, right: &str, width: usize) -> String {
    let right = sanitize(right);
    let r_len = right.chars().count().min(width);
    let l_width = width.saturating_sub(r_len + 1);
    if l_width == 0 {
        return right.chars().take(width).collect();
    }
    format!("{} {}", pad(&sanitize(left), l_width, Align::Left), right)
        .chars()
        .take(width)
        .collect()
}

// ---------------------------------------------------------------- logo

/// Load a PNG/JPG and convert it to a centred 1-bit bitmap the width of the
/// print head. Mirrors `_renderLogoBytes` (alpha < 40 → paper, luminance < 200 → ink).
pub fn logo_bitmap(path: &Path, paper: Paper) -> AppResult<(usize, usize, Vec<u8>)> {
    let img = image::open(path).map_err(|e| AppError::Image(e.to_string()))?;
    let (max_w, max_h) = match paper {
        Paper::Mm58 => (160u32, 140u32),
        Paper::Mm80 => (240u32, 180u32),
    };
    let img = if img.width() > max_w || img.height() > max_h {
        img.resize(max_w, max_h, image::imageops::FilterType::CatmullRom)
    } else {
        img
    };
    let rgba = img.to_rgba8();
    let (w, h) = (rgba.width() as usize, rgba.height() as usize);
    let roll = paper.dots() as usize;
    let width_bytes = roll / 8;
    let x0 = (roll - w.min(roll)) / 2;
    let mut bits = vec![0u8; width_bytes * h];
    for (x, y, px) in rgba.enumerate_pixels() {
        let [r, g, b, a] = px.0;
        if a < 40 {
            continue;
        }
        let lum = 0.299 * r as f32 + 0.587 * g as f32 + 0.114 * b as f32;
        if lum < 200.0 {
            let dx = x0 + x as usize;
            if dx < roll {
                bits[y as usize * width_bytes + dx / 8] |= 0x80 >> (dx % 8);
            }
        }
    }
    Ok((width_bytes, h, bits))
}

// ------------------------------------------------------------- layouts

pub struct ReceiptOptions<'a> {
    pub paper: Paper,
    pub logo: Option<&'a Path>,
    pub auto_cut: bool,
    pub open_drawer: bool,
}

fn payment_label(m: &str) -> String {
    crate::billing::normalize_payment_mode(m)
}

fn parse_time(rfc3339: &str) -> (String, String) {
    match DateTime::parse_from_rfc3339(rfc3339) {
        Ok(dt) => (dt.format("%d %b %Y").to_string(), dt.format("%I:%M %p").to_string()),
        Err(_) => (rfc3339.to_string(), String::new()),
    }
}

/// Full customer receipt for a saved sale.
pub fn bill_receipt(sale: &SaleRecord, opts: &ReceiptOptions) -> Vec<u8> {
    let mut p = EscPos::new(opts.paper);
    let cols = p.cols();
    let shop = &sale.shop;
    let cur = ascii_currency_prefix(&shop.currency_symbol);
    let money = |v: f64| format!("{cur}{}", format_amount(v));
    let (date, time) = parse_time(&sale.created_at);

    // Logo
    let mut has_logo = false;
    if let Some(path) = opts.logo {
        match logo_bitmap(path, opts.paper) {
            Ok((wb, h, bits)) if h > 0 => {
                p.align(Align::Left).raster(wb, h, &bits).feed(1);
                has_logo = true;
            }
            Ok(_) => {}
            Err(e) => log::warn!("Logo skipped: {e}"),
        }
    }

    // Header
    p.align(Align::Center);
    let hide_name = has_logo && shop.hide_store_name_with_logo;
    if !hide_name && !shop.name.trim().is_empty() {
        p.bold(true).size(2, 2).wrapped(&shop.name, cols / 2).size(1, 1).bold(false);
    }
    if !shop.address.trim().is_empty() {
        p.wrapped(&shop.address, cols);
    }
    if !shop.phone.trim().is_empty() {
        p.line(&shop.phone);
    }
    if !shop.tax_id.trim().is_empty() {
        let label = if sale.tax_label.to_uppercase().contains("GST") { "GSTIN" } else { "Tax ID" };
        p.line(&format!("{label}: {}", shop.tax_id.trim()));
    }
    p.align(Align::Left).separator('-');

    // Meta
    p.bold(true).line(&left_right(&format!("Bill No: {}", sale.bill_number), &date, cols)).bold(false);
    p.line(&left_right("", &time, cols));
    if !sale.customer_name.trim().is_empty() {
        p.line(&left_right(&format!("Cust: {}", sale.customer_name.trim()), sale.customer_phone.trim(), cols));
    }
    p.separator('-');

    // Item table
    let (qty_w, amt_w, rate_w) = match opts.paper {
        Paper::Mm58 => (5, 11, 0),
        Paper::Mm80 => (6, 12, 11),
    };
    let name_w = cols - qty_w - amt_w - rate_w;
    let header: Vec<(&str, usize, Align)> = if rate_w > 0 {
        vec![("Item", name_w, Align::Left), ("Qty", qty_w, Align::Center), ("Rate", rate_w, Align::Right), ("Amount", amt_w, Align::Right)]
    } else {
        vec![("Item", name_w, Align::Left), ("Qty", qty_w, Align::Center), ("Amount", amt_w, Align::Right)]
    };
    p.bold(true).line(&columns(&header)).bold(false).separator('-');

    for item in &sale.items {
        let title = item.display_name();
        let qty = item.quantity.to_string();
        let rate = format_amount(item.unit_price);
        let amt = format_amount(item.line_total);
        let lines = wrap(&sanitize(&title), name_w - 1);
        // Last wrapped name line shares the row with the numbers.
        for l in &lines[..lines.len() - 1] {
            p.line(l);
        }
        let last = lines.last().cloned().unwrap_or_default();
        let row: Vec<(&str, usize, Align)> = if rate_w > 0 {
            vec![(&last, name_w, Align::Left), (&qty, qty_w, Align::Center), (&rate, rate_w, Align::Right), (&amt, amt_w, Align::Right)]
        } else {
            vec![(&last, name_w, Align::Left), (&qty, qty_w, Align::Center), (&amt, amt_w, Align::Right)]
        };
        p.line(&columns(&row));
    }
    p.separator('-');

    // Totals
    let total_qty: i64 = sale.items.iter().map(|i| i.quantity).sum();
    p.line(&left_right(
        &format!("Items: {}  Qty: {}", sale.items.len(), total_qty),
        &money(sale.subtotal),
        cols,
    ));
    if sale.discount_amount > 0.0 {
        p.line(&left_right("Discount", &format!("-{}", money(sale.discount_amount)), cols));
    }
    if sale.packaging_charge > 0.0 {
        p.line(&left_right("Packaging", &money(sale.packaging_charge), cols));
    }
    if sale.tax_amount > 0.0 {
        let label = if sale.tax_label.trim().is_empty() { "Tax" } else { sale.tax_label.trim() };
        let incl = if sale.tax_inclusive { " incl." } else { "" };
        if sale.shop.split_gst_cgst_sgst && label.eq_ignore_ascii_case("gst") {
            let (cgst, sgst) = crate::billing::split_gst(sale.tax_amount);
            p.line(&left_right(&format!("CGST{incl}"), &money(cgst), cols));
            p.line(&left_right(&format!("SGST{incl}"), &money(sgst), cols));
        } else {
            p.line(&left_right(&format!("{label} ({}%){incl}", format_qty(sale.tax_rate)), &money(sale.tax_amount), cols));
        }
    }
    p.separator('-');
    p.bold(true).size(1, 2).line(&left_right("TOTAL", &money(sale.total_amount), cols)).size(1, 1).bold(false);
    if sale.split_payments.is_empty() {
        p.line(&left_right("Paid by", &payment_label(&sale.payment_method), cols));
    } else {
        for sp in &sale.split_payments {
            p.line(&left_right(&payment_label(&sp.mode), &money(sp.amount), cols));
        }
    }
    if sale.khata_due_amount > 0.0 {
        if sale.paid_amount > 0.0 {
            p.line(&left_right("Paid now", &money(sale.paid_amount), cols));
        }
        p.bold(true).line(&left_right("Due (Khata)", &money(sale.khata_due_amount), cols)).bold(false);
    }
    p.separator('-').feed(1);

    // Footer
    p.align(Align::Center);
    if !shop.footer_message.trim().is_empty() {
        p.bold(true).wrapped(&shop.footer_message, cols).bold(false);
    }
    p.font_b(true).line("Thank You!").font_b(false);
    p.align(Align::Left).feed(2);

    // Tear-off kitchen / order token slip
    if shop.show_order_token_slip {
        let dashed: String = "- ".repeat(cols / 2);
        p.line(dashed.trim_end());
        p.bold(true)
            .line(&left_right(&format!("TOKEN: {} ({time})", sale.bill_number), &format!("Qty: {total_qty}"), cols));
        for item in &sale.items {
            p.line(&left_right(&item.display_name(), &format!("x{}", item.quantity), cols));
        }
        p.bold(false).feed(2);
    }

    if opts.auto_cut {
        p.feed(2).cut();
    }
    if opts.open_drawer {
        p.open_drawer();
    }
    p.finish()
}

/// Kitchen order ticket (mobile `generateKotReceipt`): no prices, big quantities.
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KotInput {
    /// Table name or token; falls back to the customer name, then "Takeaway".
    pub table_or_token: String,
    #[serde(default)]
    pub customer_name: String,
    #[serde(default)]
    pub bill_number: String,
    /// 1 for the first ticket of a table, 2 for the next round, ...
    #[serde(default)]
    pub kot_number: u32,
    pub items: Vec<KotItem>,
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KotItem {
    pub name: String,
    pub quantity: f64,
    #[serde(default)]
    pub notes: Option<String>,
}

pub fn kot_ticket(input: &KotInput, paper: Paper, auto_cut: bool) -> Vec<u8> {
    let mut p = EscPos::new(paper);
    let cols = p.cols();
    let title = [input.table_or_token.trim(), input.customer_name.trim()]
        .into_iter()
        .find(|s| !s.is_empty())
        .unwrap_or("Takeaway")
        .to_uppercase();
    p.align(Align::Center).bold(true).line("*** KITCHEN ORDER TICKET ***");
    p.size(2, 2).wrapped(&title, cols / 2).size(1, 1);
    if !input.bill_number.is_empty() {
        p.line(&format!("Bill #: {}", input.bill_number));
    }
    if input.kot_number > 1 {
        p.line(&format!("KOT #{}", input.kot_number));
    }
    p.bold(false).line(&chrono::Local::now().format("%d %b %Y, %H:%M").to_string());
    p.align(Align::Left).separator('=');
    p.bold(true).line(&left_right("ITEM", "QTY", cols)).bold(false).separator('-');
    let qty_w = 6;
    for item in &input.items {
        let lines = wrap(&item.name, (cols / 2).saturating_sub(qty_w / 2).max(8));
        p.bold(true).size(1, 2);
        for (i, l) in lines.iter().enumerate() {
            if i == 0 {
                p.line(&left_right(l, &format!("x{}", format_qty(item.quantity)), cols));
            } else {
                p.line(l);
            }
        }
        p.size(1, 1).bold(false);
        if let Some(n) = item.notes.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
            p.wrapped(&format!("  >> {n}"), cols);
        }
    }
    p.separator('=');
    let total: f64 = input.items.iter().map(|i| i.quantity).sum();
    p.bold(true).line(&left_right("Total items", &format_qty(total), cols)).bold(false);
    p.feed(2);
    if auto_cut {
        p.feed(2).cut();
    }
    p.finish()
}

pub fn test_receipt(printer_name: &str, connection: &str, paper: Paper, auto_cut: bool) -> Vec<u8> {
    let mut p = EscPos::new(paper);
    let now = chrono::Local::now();
    p.align(Align::Center).separator('*');
    p.bold(true).size(2, 2).line("TEST PRINT").size(1, 1).bold(false);
    p.separator('*').feed(1);
    p.line(&format!("{connection} connection working")).feed(1);
    p.align(Align::Left);
    p.bold(true).line(&format!("Printer: {printer_name}")).bold(false);
    p.line(&format!("Paper: {} ({} cols)", paper.label(), paper.cols()));
    p.line(&format!("Date: {}", now.format("%d %b %Y")));
    p.line(&format!("Time: {}", now.format("%I:%M %p")));
    p.line(&"0123456789".repeat(paper.cols() / 10 + 1)[..paper.cols()]);
    p.align(Align::Center).separator('*');
    p.bold(true).line("PRINT SUCCESS").bold(false);
    p.separator('*').feed(1).line("Thank You!");
    p.align(Align::Left).feed(2);
    if auto_cut {
        p.feed(1).cut();
    }
    p.finish()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{SaleItem, ShopSnapshot};

    fn sale() -> SaleRecord {
        SaleRecord {
            id: "s1".into(),
            bill_number: "14121".into(),
            bill_date: "2026-12-14".into(),
            created_at: "2026-12-14T15:30:00+05:30".into(),
            customer_name: "John Doe".into(),
            customer_phone: "98765".into(),
            paid_amount: 0.0,
            customer_id: String::new(),
            items: vec![
                SaleItem {
                    product_id: None,
                    variant_id: None,
                    name: "Classic Aloo Tikki Burger".into(),
                    variant_name: Some("Double Patty".into()),
                    category: String::new(),
                    sub_category: String::new(),
                    quantity: 2,
                    unit_price: 99.0,
                    cost_price: 0.0,
                    line_total: 198.0,
                    ..Default::default()
                },
                SaleItem {
                    product_id: None,
                    variant_id: None,
                    name: "Chai".into(),
                    variant_name: None,
                    category: String::new(),
                    sub_category: String::new(),
                    quantity: 1,
                    unit_price: 1250.5,
                    cost_price: 0.0,
                    line_total: 1250.5,
                    ..Default::default()
                },
            ],
            subtotal: 1448.5,
            discount_amount: 48.5,
            tax_rate: 5.0,
            tax_label: "GST".into(),
            tax_inclusive: false,
            tax_amount: 70.0,
            total_amount: 1470.0,
            payment_method: "upi".into(),
            shop: ShopSnapshot {
                name: "Chai Point".into(),
                currency_symbol: "₹".into(),
                footer_message: "Thank you!".into(),
                show_order_token_slip: true,
                ..Default::default()
            },
            ..Default::default()
        }
    }

    fn printable(bytes: &[u8]) -> String {
        String::from_utf8_lossy(bytes).to_string()
    }

    #[test]
    fn amounts_and_currency() {
        assert_eq!(format_amount(1234567.5), "1,234,567.50");
        assert_eq!(format_amount(0.0), "0.00");
        assert_eq!(format_amount(-12.345), "-12.35");
        assert_eq!(ascii_currency_prefix("₹"), "Rs. ");
        assert_eq!(ascii_currency_prefix("$"), "$");
        assert_eq!(ascii_currency_prefix("AED"), "AED ");
    }

    #[test]
    fn kot_ticket_has_title_items_and_notes() {
        let input = KotInput {
            table_or_token: "T4".into(),
            customer_name: String::new(),
            bill_number: "28091".into(),
            kot_number: 2,
            items: vec![
                KotItem { name: "Masala Dosa".into(), quantity: 2.0, notes: Some("less spicy".into()) },
                KotItem { name: "Filter Coffee".into(), quantity: 1.0, notes: None },
            ],
        };
        let text = String::from_utf8_lossy(&kot_ticket(&input, Paper::Mm58, false)).to_string();
        for needle in ["KITCHEN ORDER TICKET", "T4", "Bill #: 28091", "KOT #2", "Masala Dosa", "x2", ">> less spicy", "Total items"] {
            assert!(text.contains(needle), "missing {needle}");
        }
        assert!(!text.contains("Rs"), "no prices on a KOT");
    }

    #[test]
    fn wrap_respects_width() {
        let w = wrap("Classic Aloo Tikki Burger Double", 12);
        assert!(w.iter().all(|l| l.len() <= 12), "{w:?}");
        assert_eq!(w.join(" "), "Classic Aloo Tikki Burger Double");
        assert_eq!(wrap("ABCDEFGHIJKLMNOP", 5), vec!["ABCDE", "FGHIJ", "KLMNO", "P"]);
    }

    #[test]
    fn left_right_handles_long_right_text() {
        let line = left_right("Left", "12345678901234567890123456789012", 32);
        assert_eq!(line, "12345678901234567890123456789012");
        assert_eq!(line.chars().count(), 32);
    }

    #[test]
    fn bill_lines_fit_paper_and_contain_totals() {
        for paper in [Paper::Mm58, Paper::Mm80] {
            let bytes = bill_receipt(&sale(), &ReceiptOptions { paper, logo: None, auto_cut: true, open_drawer: true });
            assert_eq!(&bytes[..2], &[ESC, b'@']);
            assert!(bytes.ends_with(&[ESC, b'p', 0, 25, 250]));
            // Everything before the drawer kick (whose timing byte is 250) is ASCII.
            let text = printable(&bytes[..bytes.len() - 5]);
            assert!(text.contains("Bill No: 14121"));
            assert!(text.contains("Rs. 1,470.00"));
            assert!(text.contains("GST (5%)"));
            assert!(text.contains("TOKEN: 14121"));
            assert!(text.is_ascii());
            for l in text.split('\n') {
                // Strip ESC/GS sequences: printable runs only.
                let visible: String = l.chars().filter(|c| !c.is_control()).collect();
                let visible = visible.trim_start_matches(|c: char| !c.is_ascii_graphic() && c != ' ');
                assert!(visible.chars().count() <= paper.cols() + 6, "line too long for {paper:?}: {l:?}");
            }
        }
    }

    #[test]
    fn raster_bands_split_tall_images() {
        let mut p = EscPos::new(Paper::Mm58);
        let bits = vec![0xFFu8; 48 * 300];
        p.raster(48, 300, &bits);
        let out = p.finish();
        let headers = out.windows(4).filter(|w| *w == [GS, b'v', b'0', 0]).count();
        assert_eq!(headers, 5); // 64 * 4 + 44
    }
}
