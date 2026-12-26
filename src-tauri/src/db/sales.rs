//! Sales records and the atomic checkout. Totals use `billing.rs`, an exact
//! port of the backend's `billMath.js`, so `POST /sync/push` never answers
//! `409 TOTAL_MISMATCH`.

use std::collections::HashSet;

use chrono::{DateTime, FixedOffset, Local, Utc};
use rusqlite::{params, Connection, OptionalExtension, Row, ToSql};

use super::products::{apply_stock_change, current_stock};
use super::{customers, khata, now_rfc3339, new_id, shop, sync};
use crate::billing::{
    compute_totals, discount_amount, is_credit_mode, khata_due_amount, normalize_payment_mode, pct_to_decimal, round2,
    split_mismatch, BillLine,
};
use crate::error::{AppError, AppResult};
use crate::models::{CheckoutInput, DiscountKind, SaleItem, SaleRecord, SalesFilter, ShopProfile, ShopSnapshot, SplitPayment};

pub const PAYMENT_MODES: &[&str] = &["Cash", "Card", "UPI / QR", "Split", "Credit / Due"];
pub const ORDER_CHANNELS: &[&str] = &["direct", "takeaway", "swiggy", "zomato"];
const IST_OFFSET_SECS: i32 = 5 * 3600 + 30 * 60;

const SALE_COLS: &str = "id, bill_number, bill_date, created_at, customer_name, customer_phone, \
    subtotal, discount_amount, tax_rate, tax_label, tax_inclusive, tax_amount, total_amount, \
    paid_amount, customer_id, payment_method, items_json, shop_json, \
    discount_kind, discount_value, packaging_charge, split_payments_json, khata_due_amount, \
    table_or_token, order_channel, external_order_id, is_voided, server_id, updated_at";

fn sale_from_row(r: &Row) -> rusqlite::Result<SaleRecord> {
    let items_json: String = r.get(16)?;
    let shop_json: String = r.get(17)?;
    let splits_json: String = r.get(21)?;
    Ok(SaleRecord {
        id: r.get(0)?,
        bill_number: r.get(1)?,
        bill_date: r.get(2)?,
        created_at: r.get(3)?,
        customer_name: r.get(4)?,
        customer_phone: r.get(5)?,
        subtotal: r.get(6)?,
        discount_amount: r.get(7)?,
        tax_rate: r.get(8)?,
        tax_label: r.get(9)?,
        tax_inclusive: r.get(10)?,
        tax_amount: r.get(11)?,
        total_amount: r.get(12)?,
        paid_amount: r.get(13)?,
        customer_id: r.get(14)?,
        payment_method: r.get(15)?,
        items: serde_json::from_str(&items_json).unwrap_or_default(),
        shop: serde_json::from_str(&shop_json).unwrap_or_default(),
        discount_kind: r.get(18)?,
        discount_value: r.get(19)?,
        packaging_charge: r.get(20)?,
        split_payments: serde_json::from_str(&splits_json).unwrap_or_default(),
        khata_due_amount: r.get(22)?,
        table_or_token: r.get(23)?,
        order_channel: r.get(24)?,
        external_order_id: r.get(25)?,
        is_voided: r.get(26)?,
        server_id: r.get(27)?,
        updated_at: r.get(28)?,
    })
}

/// Wall-clock time of the shop: IST, unless the shop uses the computer's zone.
pub fn shop_time(profile: &ShopProfile, at: DateTime<Utc>) -> DateTime<FixedOffset> {
    if profile.use_local_timezone {
        let local = at.with_timezone(&Local);
        at.with_timezone(local.offset())
    } else {
        at.with_timezone(&FixedOffset::east_opt(IST_OFFSET_SECS).expect("valid offset"))
    }
}

/// Sequence part of a mobile bill number `DDMM<seq>` (a `-2` rename suffix is ignored).
fn seq_of(bill_number: &str, prefix: &str) -> Option<u64> {
    let base = bill_number.split('-').next().unwrap_or("");
    let digits: String = base.chars().filter(|c| c.is_ascii_digit()).collect();
    digits.strip_prefix(prefix).filter(|s| !s.is_empty()).and_then(|s| s.parse().ok())
}

/// Numbers held by open table bills and parked orders (mobile never reuses them).
fn reserved_bill_numbers(conn: &Connection) -> AppResult<HashSet<String>> {
    let mut stmt = conn.prepare(
        "SELECT json_extract(active_bill_json, '$.billNumber') FROM dining_tables
          WHERE is_deleted = 0 AND active_bill_json IS NOT NULL
         UNION ALL
         SELECT json_extract(bill_json, '$.billNumber') FROM held_orders WHERE is_deleted = 0",
    )?;
    let rows = stmt.query_map([], |r| r.get::<_, Option<String>>(0))?;
    let mut out = HashSet::new();
    for n in rows.flatten().flatten() {
        out.insert(n);
    }
    Ok(out)
}

/// Mobile format: `DDMM<seq>`, seq restarting at 1 each shop day (28091, 28092 … 2809100).
pub fn next_bill_number(conn: &Connection, at: &DateTime<FixedOffset>) -> AppResult<String> {
    let bill_date = at.format("%Y-%m-%d").to_string();
    let prefix = at.format("%d%m").to_string();
    let mut stmt = conn.prepare("SELECT bill_number FROM sales_records WHERE bill_date = ?1")?;
    let used: HashSet<String> = stmt.query_map([&bill_date], |r| r.get::<_, String>(0))?.filter_map(Result::ok).collect();
    let reserved = reserved_bill_numbers(conn)?;
    let mut seq = used
        .iter()
        .chain(reserved.iter())
        .filter_map(|n| seq_of(n, &prefix))
        .filter(|&s| s <= 999_999)
        .max()
        .unwrap_or(0)
        + 1;
    loop {
        let candidate = format!("{prefix}{seq}");
        if !used.contains(&candidate) && !reserved.contains(&candidate) {
            return Ok(candidate);
        }
        seq += 1;
    }
}

/// Pick up the next bill number for the POS screen (shown before checkout).
pub fn peek_bill_number(conn: &Connection) -> AppResult<String> {
    let profile = shop::get_shop_profile(conn)?;
    next_bill_number(conn, &shop_time(&profile, Utc::now()))
}

fn snapshot_of(p: &ShopProfile) -> ShopSnapshot {
    ShopSnapshot {
        name: p.name.clone(),
        address: p.address.clone(),
        phone: p.phone.clone(),
        tax_id: p.tax_id.clone(),
        footer_message: p.footer_message.clone(),
        currency_symbol: p.currency_symbol.clone(),
        hide_store_name_with_logo: p.hide_store_name_with_logo,
        show_order_token_slip: p.show_order_token_slip,
        tax_id_label: p.tax_id_label.clone(),
        fssai_number: p.fssai_number.clone(),
        upi_id: p.upi_id.clone(),
        social_handle: p.social_handle.clone(),
        printer_currency_symbol: p.printer_currency_symbol.clone(),
        receipt_template: p.receipt_template.clone(),
        kitchen_slip_mode: p.kitchen_slip_mode.clone(),
        show_upi_qr_code: p.show_upi_qr_code,
        show_bill_barcode: p.show_bill_barcode,
        show_gst_details: p.show_gst_details,
        show_customer_info: p.show_customer_info,
        show_store_logo: p.show_store_logo,
        show_store_name: p.show_store_name,
        split_gst_cgst_sgst: p.split_gst_cgst_sgst,
    }
}

fn normalize_splits(splits: &[SplitPayment]) -> Vec<SplitPayment> {
    splits
        .iter()
        .filter(|s| s.amount.is_finite() && s.amount > 0.0)
        .map(|s| SplitPayment { mode: normalize_payment_mode(&s.mode), amount: round2(s.amount) })
        .collect()
}

fn has_customer(profile: &ShopProfile, name: &str, phone: &str) -> bool {
    let name = name.trim();
    !phone.trim().is_empty()
        || (!name.is_empty()
            && !name.eq_ignore_ascii_case(profile.default_customer_name.trim())
            && !name.eq_ignore_ascii_case("walk-in customer")
            && !name.eq_ignore_ascii_case("walk-in"))
}

/// Resolve payment mode + splits. Legacy part-paid credit (`paid_amount`)
/// becomes a `Cash + Credit / Due` split, like mobile.
fn resolve_payment(input: &CheckoutInput, total: f64) -> AppResult<(String, Vec<SplitPayment>)> {
    let mut mode = normalize_payment_mode(&input.payment_method);
    let mut splits = normalize_splits(&input.split_payments);
    if splits.is_empty() && is_credit_mode(&mode) {
        if let Some(paid) = input.paid_amount.filter(|p| p.is_finite() && *p > 0.004) {
            let paid = round2(paid.min(total));
            if paid >= total - 0.004 {
                mode = "Cash".into();
            } else {
                splits = vec![
                    SplitPayment { mode: "Cash".into(), amount: paid },
                    SplitPayment { mode: "Credit / Due".into(), amount: round2(total - paid) },
                ];
            }
        }
    }
    if !splits.is_empty() {
        mode = "Split".into();
        if let Some(sum) = split_mismatch(&splits, total) {
            return Err(AppError::validation(format!(
                "Split payments add up to {sum:.2} but the bill total is {total:.2}"
            )));
        }
    } else if mode == "Split" {
        return Err(AppError::validation("Add the split amounts before saving a split payment."));
    }
    Ok((mode, splits))
}

/// Inside one transaction: validate the cart, compute totals from the shop
/// settings, insert the sale, post the khata debit, decrement stock and log a
/// `sale` movement per tracked line. Any failure rolls everything back.
pub fn create_sale(conn: &Connection, input: &CheckoutInput) -> AppResult<SaleRecord> {
    create_sale_at(conn, input, Utc::now())
}

pub fn create_sale_at(conn: &Connection, input: &CheckoutInput, now: DateTime<Utc>) -> AppResult<SaleRecord> {
    if input.items.is_empty() {
        return Err(AppError::validation("Cart is empty. Add items before checkout."));
    }
    let profile = shop::get_shop_profile(conn)?;
    let block_oversell = profile.stock_policy == "block" && !input.allow_oversell;
    if !input.packaging_charge.is_finite() || input.packaging_charge < 0.0 {
        return Err(AppError::validation("Packaging charge cannot be negative"));
    }

    let mut items = Vec::with_capacity(input.items.len());
    let mut lines = Vec::with_capacity(input.items.len());
    for it in &input.items {
        if it.quantity <= 0 {
            return Err(AppError::validation(format!("Quantity for '{}' must be at least 1", it.name)));
        }
        if !it.unit_price.is_finite() || it.unit_price < 0.0 {
            return Err(AppError::validation(format!("Price for '{}' cannot be negative", it.name)));
        }
        if let Some(rate) = it.tax_rate {
            if !(rate.is_finite() && (0.0..=100.0).contains(&rate)) {
                return Err(AppError::validation(format!("Tax rate for '{}' must be 0–100 %", it.name)));
            }
        }
        // Cost snapshot for profit reports, product tax as the line default.
        let (cost_price, product_tax): (f64, Option<f64>) = match (&it.product_id, &it.variant_id) {
            (Some(pid), vid) => conn
                .query_row(
                    "SELECT COALESCE((SELECT v.cost_price FROM product_variants v WHERE v.id = ?2 AND v.product_id = p.id), p.cost_price),
                            p.tax_rate
                       FROM products p WHERE p.id = ?1",
                    params![pid, vid.as_deref().unwrap_or("")],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?
                .unwrap_or((0.0, None)),
            _ => (0.0, None),
        };
        let tax_pct = it.tax_rate.or(product_tax);
        let quantity = it.quantity as f64;
        lines.push(BillLine { quantity, unit_price: it.unit_price, tax_rate: tax_pct.map(pct_to_decimal) });
        items.push(SaleItem {
            product_id: it.product_id.clone(),
            variant_id: it.variant_id.clone(),
            name: it.name.trim().to_string(),
            variant_name: it.variant_name.clone().filter(|v| !v.trim().is_empty()),
            category: it.category.clone(),
            sub_category: it.sub_category.clone(),
            quantity: it.quantity,
            unit_price: it.unit_price,
            cost_price,
            line_total: 0.0,
            tax_rate: tax_pct,
            notes: it.notes.clone().filter(|n| !n.trim().is_empty()),
        });
    }

    let subtotal_raw: f64 = lines.iter().map(|l| l.quantity * l.unit_price).sum();
    let disc = discount_amount(&input.discount, subtotal_raw);
    let totals = compute_totals(
        &lines,
        disc,
        pct_to_decimal(profile.tax_rate),
        profile.tax_inclusive,
        input.packaging_charge,
        profile.charges_tax_excluded,
    );
    for (item, lt) in items.iter_mut().zip(&totals.line_totals) {
        item.line_total = *lt;
    }

    let (payment_mode, splits) = resolve_payment(input, totals.total)?;
    let due = khata_due_amount(&payment_mode, &splits, totals.total);
    if due > 0.004 && !has_customer(&profile, &input.customer_name, &input.customer_phone) {
        return Err(AppError::validation("Select a customer before using Credit / Due."));
    }

    let at = shop_time(&profile, now);
    let bill_date = at.format("%Y-%m-%d").to_string();
    let bill_number = match input.bill_number.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(n) => {
            let taken: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM sales_records WHERE bill_date = ?1 AND bill_number = ?2)",
                params![bill_date, n],
                |r| r.get(0),
            )?;
            if taken {
                next_bill_number(conn, &at)?
            } else {
                n.to_string()
            }
        }
        None => next_bill_number(conn, &at)?,
    };

    let customer_name = {
        let n = input.customer_name.trim();
        if n.is_empty() && input.customer_phone.trim().is_empty() { String::new() } else { n.to_string() }
    };
    let customer_id = if has_customer(&profile, &customer_name, &input.customer_phone) {
        customers::record_sale_for_customer(conn, &customer_name, &input.customer_phone, totals.total)?
    } else {
        String::new()
    };
    let channel = input
        .order_channel
        .as_deref()
        .map(|c| c.trim().to_lowercase())
        .filter(|c| ORDER_CHANNELS.contains(&c.as_str()))
        .unwrap_or_else(|| "direct".into());
    let created_at = at.to_rfc3339_opts(chrono::SecondsFormat::Secs, false);

    let record = SaleRecord {
        id: new_id(),
        bill_number,
        bill_date,
        created_at: created_at.clone(),
        customer_name,
        customer_phone: input.customer_phone.trim().to_string(),
        items,
        subtotal: totals.subtotal,
        discount_amount: totals.discount,
        tax_rate: profile.tax_rate,
        tax_label: profile.tax_label.clone(),
        tax_inclusive: profile.tax_inclusive,
        tax_amount: totals.tax,
        total_amount: totals.total,
        paid_amount: round2(totals.total - due),
        customer_id,
        payment_method: payment_mode,
        shop: snapshot_of(&profile),
        discount_kind: match input.discount.kind {
            DiscountKind::Flat => "flat".into(),
            DiscountKind::Percent => "percent".into(),
        },
        discount_value: if input.discount.value.is_finite() { input.discount.value.max(0.0) } else { 0.0 },
        packaging_charge: totals.packaging,
        split_payments: splits,
        khata_due_amount: due,
        table_or_token: input.table_or_token.clone().unwrap_or_default().trim().to_string(),
        order_channel: channel,
        external_order_id: input.external_order_id.clone().unwrap_or_default().trim().to_string(),
        is_voided: false,
        server_id: String::new(),
        updated_at: created_at,
    };
    insert_sale(conn, &record, "dirty")?;

    if due > 0.004 {
        khata::set_sale_debit(
            conn,
            &record.id,
            &record.bill_number,
            &record.customer_name,
            &record.customer_phone,
            due,
            &record.created_at,
        )?;
    }

    for item in &record.items {
        let Some(pid) = &item.product_id else { continue };
        let tracked: Option<bool> = conn
            .query_row("SELECT track_inventory FROM products WHERE id = ?1", [pid], |r| r.get(0))
            .optional()?;
        if tracked != Some(true) {
            continue;
        }
        let vid = item.variant_id.as_deref();
        if block_oversell {
            let available = current_stock(conn, pid, vid)?;
            if (item.quantity as f64) > available {
                return Err(AppError::InsufficientStock(format!(
                    "'{}' has {} in stock, bill needs {}",
                    item.display_name(),
                    available,
                    item.quantity
                )));
            }
        }
        apply_stock_change(
            conn,
            pid,
            vid,
            -(item.quantity as f64),
            "sale",
            &record.id,
            &format!("Bill {}", record.bill_number),
            true,
        )?;
    }
    Ok(record)
}

fn insert_sale(conn: &Connection, s: &SaleRecord, status: &str) -> AppResult<()> {
    conn.execute(
        &format!(
            "INSERT INTO sales_records ({SALE_COLS}, sync_status) VALUES
             (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,?26,?27,?28,?29,?30)
             ON CONFLICT(id) DO UPDATE SET bill_number=excluded.bill_number, bill_date=excluded.bill_date,
               created_at=excluded.created_at, customer_name=excluded.customer_name, customer_phone=excluded.customer_phone,
               subtotal=excluded.subtotal, discount_amount=excluded.discount_amount, tax_rate=excluded.tax_rate,
               tax_label=excluded.tax_label, tax_inclusive=excluded.tax_inclusive, tax_amount=excluded.tax_amount,
               total_amount=excluded.total_amount, paid_amount=excluded.paid_amount, customer_id=excluded.customer_id,
               payment_method=excluded.payment_method, items_json=excluded.items_json, shop_json=excluded.shop_json,
               discount_kind=excluded.discount_kind, discount_value=excluded.discount_value,
               packaging_charge=excluded.packaging_charge, split_payments_json=excluded.split_payments_json,
               khata_due_amount=excluded.khata_due_amount, table_or_token=excluded.table_or_token,
               order_channel=excluded.order_channel, external_order_id=excluded.external_order_id,
               is_voided=excluded.is_voided, server_id=excluded.server_id, updated_at=excluded.updated_at,
               sync_status=excluded.sync_status"
        ),
        params![
            s.id, s.bill_number, s.bill_date, s.created_at, s.customer_name, s.customer_phone,
            s.subtotal, s.discount_amount, s.tax_rate, s.tax_label, s.tax_inclusive, s.tax_amount,
            s.total_amount, s.paid_amount, s.customer_id, s.payment_method,
            serde_json::to_string(&s.items)?, serde_json::to_string(&s.shop)?,
            s.discount_kind, s.discount_value, s.packaging_charge, serde_json::to_string(&s.split_payments)?,
            s.khata_due_amount, s.table_or_token, s.order_channel, s.external_order_id, s.is_voided,
            s.server_id, s.updated_at, status
        ],
    )?;
    Ok(())
}

/// A sale pulled from the cloud. Stock already arrived with the products and
/// the khata debit arrives as its own entry, so nothing else changes here.
pub fn upsert_synced_sale(conn: &Connection, sale: &SaleRecord) -> AppResult<()> {
    let mut s = sale.clone();
    if s.updated_at.is_empty() {
        s.updated_at = if s.created_at.is_empty() { now_rfc3339() } else { s.created_at.clone() };
    }
    if s.bill_date.is_empty() {
        s.bill_date = s.created_at.get(..10).unwrap_or("").to_string();
    }
    if s.order_channel.is_empty() {
        s.order_channel = "direct".into();
    }
    if s.discount_kind.is_empty() {
        s.discount_kind = "flat".into();
    }
    insert_sale(conn, &s, "synced")
}

pub fn get_sale(conn: &Connection, id: &str) -> AppResult<SaleRecord> {
    conn.query_row(&format!("SELECT {SALE_COLS} FROM sales_records WHERE id = ?1"), [id], sale_from_row)
        .optional()?
        .ok_or_else(|| AppError::not_found("Sale not found"))
}

/// Change how a bill was paid. The khata debit follows the new credit part.
pub fn update_sale_payment(
    conn: &Connection,
    id: &str,
    payment_method: &str,
    split_payments: &[SplitPayment],
) -> AppResult<SaleRecord> {
    let existing = get_sale(conn, id)?;
    if existing.is_voided {
        return Err(AppError::validation("This bill was voided."));
    }
    let mode = normalize_payment_mode(payment_method);
    if !PAYMENT_MODES.contains(&mode.as_str()) {
        return Err(AppError::validation(format!("Unknown payment method '{payment_method}'")));
    }
    let probe = CheckoutInput {
        payment_method: mode,
        split_payments: split_payments.to_vec(),
        ..Default::default()
    };
    let (mode, splits) = resolve_payment(&probe, existing.total_amount)?;
    let due = khata_due_amount(&mode, &splits, existing.total_amount);
    let profile = shop::get_shop_profile(conn)?;
    if due > 0.004 && !has_customer(&profile, &existing.customer_name, &existing.customer_phone) {
        return Err(AppError::validation("Select a customer before using Credit / Due."));
    }
    conn.execute(
        "UPDATE sales_records SET payment_method = ?1, split_payments_json = ?2, khata_due_amount = ?3,
            paid_amount = ?4, updated_at = ?5, sync_status = 'dirty'
          WHERE id = ?6",
        params![mode, serde_json::to_string(&splits)?, due, round2(existing.total_amount - due), now_rfc3339(), id],
    )?;
    khata::set_sale_debit(
        conn,
        id,
        &existing.bill_number,
        &existing.customer_name,
        &existing.customer_phone,
        due,
        &existing.created_at,
    )?;
    get_sale(conn, id)
}

/// Void (cancel) a bill: kept for the audit trail, left out of reports, its
/// khata debit removed and (optionally) its stock put back.
pub fn void_sale(conn: &Connection, id: &str, restock: bool) -> AppResult<SaleRecord> {
    let sale = get_sale(conn, id)?;
    if sale.is_voided {
        return Ok(sale);
    }
    conn.execute(
        "UPDATE sales_records SET is_voided = 1, updated_at = ?2, sync_status = 'dirty' WHERE id = ?1",
        params![id, now_rfc3339()],
    )?;
    khata::set_sale_debit(conn, id, &sale.bill_number, &sale.customer_name, &sale.customer_phone, 0.0, "")?;
    // Mobile has no voided bills: the cloud copy is deleted, this one stays for the audit trail.
    sync::add_tombstone(conn, "sale", id)?;
    if restock {
        for item in &sale.items {
            let Some(pid) = &item.product_id else { continue };
            let tracked: Option<bool> = conn
                .query_row("SELECT track_inventory FROM products WHERE id = ?1", [pid], |r| r.get(0))
                .optional()?;
            if tracked == Some(true) {
                apply_stock_change(
                    conn,
                    pid,
                    item.variant_id.as_deref(),
                    item.quantity as f64,
                    "return",
                    id,
                    &format!("Voided bill {}", sale.bill_number),
                    true,
                )?;
            }
        }
    }
    get_sale(conn, id)
}

/// Delete bills for good (also from the cloud). Stock is not touched.
pub fn delete_sales(conn: &Connection, ids: &[String]) -> AppResult<usize> {
    let mut n = 0;
    for id in ids {
        if conn.execute("DELETE FROM sales_records WHERE id = ?1", [id])? > 0 {
            khata::set_sale_debit(conn, id, "", "", "", 0.0, "")?;
            sync::add_tombstone(conn, "sale", id)?;
            n += 1;
        }
    }
    Ok(n)
}

pub fn list_sales(conn: &Connection, f: &SalesFilter) -> AppResult<Vec<SaleRecord>> {
    let mut sql = format!("SELECT {SALE_COLS} FROM sales_records WHERE 1=1");
    let mut args: Vec<Box<dyn ToSql>> = vec![];
    if !f.include_voided {
        sql.push_str(" AND is_voided = 0");
    }
    if let Some(from) = f.from.as_ref().filter(|s| !s.is_empty()) {
        sql.push_str(" AND bill_date >= ?");
        args.push(Box::new(from.clone()));
    }
    if let Some(to) = f.to.as_ref().filter(|s| !s.is_empty()) {
        sql.push_str(" AND bill_date <= ?");
        args.push(Box::new(to.clone()));
    }
    if let Some(pm) = f.payment_method.as_ref().filter(|s| !s.is_empty()) {
        sql.push_str(" AND payment_method = ?");
        args.push(Box::new(normalize_payment_mode(pm)));
    }
    if let Some(ch) = f.order_channel.as_ref().filter(|s| !s.is_empty()) {
        sql.push_str(" AND order_channel = ?");
        args.push(Box::new(ch.to_lowercase()));
    }
    if let Some(q) = f.search.as_ref().map(|s| s.trim()).filter(|s| !s.is_empty()) {
        sql.push_str(
            " AND (bill_number LIKE ? ESCAPE '\\' OR customer_name LIKE ? ESCAPE '\\' \
             OR customer_phone LIKE ? ESCAPE '\\')",
        );
        let escaped = q.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
        let like = format!("%{escaped}%");
        for _ in 0..3 {
            args.push(Box::new(like.clone()));
        }
    }
    sql.push_str(" ORDER BY created_at DESC, rowid DESC LIMIT ?");
    args.push(Box::new(f.limit.unwrap_or(5000)));

    let mut stmt = conn.prepare(&sql)?;
    let params: Vec<&dyn ToSql> = args.iter().map(|b| b.as_ref()).collect();
    let rows = stmt.query_map(params.as_slice(), sale_from_row)?.collect::<Result<_, _>>()?;
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::products::{list_stock_movements, tests::tea, upsert_product};
    use crate::db::Db;
    use crate::models::{CartItemInput, Discount, ProductInput, ShopProfile};
    use chrono::TimeZone;

    fn cart(pid: &str, qty: i64) -> CheckoutInput {
        CheckoutInput {
            items: vec![CartItemInput {
                product_id: Some(pid.into()),
                name: "Masala Chai".into(),
                category: "Beverages".into(),
                quantity: qty,
                unit_price: 30.0,
                ..Default::default()
            }],
            customer_name: "Walk-in Customer".into(),
            ..Default::default()
        }
    }

    fn utc(y: i32, m: u32, d: u32, h: u32, min: u32) -> DateTime<Utc> {
        Utc.with_ymd_and_hms(y, m, d, h, min, 0).unwrap()
    }

    #[test]
    fn checkout_decrements_stock_and_logs_movement() {
        let db = Db::open_in_memory().unwrap();
        let p = { upsert_product(&db.conn().unwrap(), &tea(10.0)).unwrap() };
        let sale = db.transaction(|tx| create_sale(tx, &cart(&p.id, 3))).unwrap();
        assert_eq!(sale.total_amount, 90.0);
        assert_eq!(sale.payment_method, "Cash");
        let conn = db.conn().unwrap();
        assert_eq!(current_stock(&conn, &p.id, None).unwrap(), 7.0);
        let moves = list_stock_movements(&conn, &p.id, 10).unwrap();
        assert_eq!(moves[0].reason, "sale");
        assert_eq!(moves[0].reference_id, sale.id);
        assert_eq!(get_sale(&conn, &sale.id).unwrap(), sale);
    }

    #[test]
    fn blocked_oversell_rolls_back_everything() {
        let db = Db::open_in_memory().unwrap();
        let p = {
            let conn = db.conn().unwrap();
            shop::save_shop_profile(&conn, &ShopProfile { name: "S".into(), stock_policy: "block".into(), ..Default::default() }).unwrap();
            upsert_product(&conn, &tea(2.0)).unwrap()
        };
        let err = db.transaction(|tx| create_sale(tx, &cart(&p.id, 5))).unwrap_err();
        assert!(matches!(err, AppError::InsufficientStock(_)));
        let conn = db.conn().unwrap();
        assert_eq!(current_stock(&conn, &p.id, None).unwrap(), 2.0);
        assert!(list_sales(&conn, &SalesFilter::default()).unwrap().is_empty());
    }

    #[test]
    fn warn_policy_allows_negative_stock() {
        let db = Db::open_in_memory().unwrap();
        let p = { upsert_product(&db.conn().unwrap(), &tea(1.0)).unwrap() };
        db.transaction(|tx| create_sale(tx, &cart(&p.id, 3))).unwrap();
        assert_eq!(current_stock(&db.conn().unwrap(), &p.id, None).unwrap(), -2.0);
    }

    #[test]
    fn bill_numbers_follow_mobile_ddmm_seq_in_ist() {
        let db = Db::open_in_memory().unwrap();
        let p = { upsert_product(&db.conn().unwrap(), &ProductInput { name: "X".into(), price: 1.0, ..Default::default() }).unwrap() };
        let mk = |at| db.transaction(|tx| create_sale_at(tx, &cart(&p.id, 1), at)).unwrap();
        // 20:00 UTC on 13 Dec is 01:30 IST on 14 Dec.
        let s = mk(utc(2026, 12, 13, 20, 0));
        assert_eq!((s.bill_number.as_str(), s.bill_date.as_str()), ("14121", "2026-12-14"));
        assert!(s.created_at.ends_with("+05:30"));
        assert_eq!(mk(utc(2026, 12, 14, 5, 0)).bill_number, "14122");
        assert_eq!(mk(utc(2026, 12, 15, 5, 0)).bill_number, "15121");
        // Same DDMM next year starts again.
        assert_eq!(mk(utc(2027, 12, 14, 5, 0)).bill_number, "14121");
        // A cloud rename suffix does not confuse the sequence.
        db.conn().unwrap().execute("UPDATE sales_records SET bill_number = '15121-2' WHERE bill_number = '15121'", []).unwrap();
        assert_eq!(mk(utc(2026, 12, 15, 6, 0)).bill_number, "15122");
    }

    #[test]
    fn reserved_numbers_are_skipped() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        conn.execute(
            "INSERT INTO held_orders (id, tag, bill_json, created_at, updated_at) VALUES ('h1', 'T', '{\"billNumber\":\"25121\"}', '', '')",
            [],
        )
        .unwrap();
        let at = shop_time(&ShopProfile::default(), utc(2026, 12, 25, 6, 0));
        assert_eq!(next_bill_number(&conn, &at).unwrap(), "25122");
        // The held bill keeps its own number at checkout.
        let mut c = cart("none", 1);
        c.items[0].product_id = None;
        c.bill_number = Some("25121".into());
        assert_eq!(create_sale_at(&conn, &c, utc(2026, 12, 25, 6, 0)).unwrap().bill_number, "25121");
    }

    #[test]
    fn per_item_tax_packaging_and_discount_match_bill_math() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        shop::save_shop_profile(
            &conn,
            &ShopProfile { name: "S".into(), tax_rate: 5.0, charges_tax_excluded: false, ..Default::default() },
        )
        .unwrap();
        let p = upsert_product(&conn, &ProductInput { name: "Cake".into(), price: 200.0, tax_rate: Some(18.0), ..Default::default() }).unwrap();
        let s = create_sale(
            &conn,
            &CheckoutInput {
                items: vec![
                    CartItemInput { product_id: Some(p.id.clone()), name: "Cake".into(), quantity: 1, unit_price: 200.0, ..Default::default() },
                    CartItemInput { name: "Tea".into(), quantity: 2, unit_price: 50.0, ..Default::default() },
                ],
                discount: Discount { kind: DiscountKind::Percent, value: 10.0 },
                packaging_charge: 20.0,
                ..Default::default()
            },
        )
        .unwrap();
        // raw 300, disc 30, factor 0.9 → tax 180×0.18 + 90×0.05 + pkg 20×0.05 = 32.4 + 4.5 + 1 = 37.9
        assert_eq!((s.subtotal, s.discount_amount, s.tax_amount), (300.0, 30.0, 37.9));
        assert_eq!(s.total_amount, 327.9);
        assert_eq!(s.items[0].tax_rate, Some(18.0));
        assert_eq!(s.items[1].tax_rate, None);
    }

    #[test]
    fn split_and_credit_post_khata_and_validate() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let mut c = cart("none", 2);
        c.items[0].product_id = None;
        c.payment_method = "Credit / Due".into();
        assert!(create_sale(&conn, &c).is_err(), "walk-in can't take credit");

        c.customer_name = "Ravi".into();
        c.split_payments = vec![
            SplitPayment { mode: "Cash".into(), amount: 20.0 },
            SplitPayment { mode: "Credit / Due".into(), amount: 30.0 },
        ];
        assert!(create_sale(&conn, &c).is_err(), "20+30 ≠ 60");
        c.split_payments[1].amount = 40.0;
        let s = create_sale(&conn, &c).unwrap();
        assert_eq!((s.payment_method.as_str(), s.khata_due_amount, s.paid_amount), ("Split", 40.0, 20.0));
        assert_eq!(khata::due_for(&conn, "ravi").unwrap(), 40.0);

        let paid = update_sale_payment(&conn, &s.id, "UPI / QR", &[]).unwrap();
        assert_eq!((paid.payment_method.as_str(), paid.khata_due_amount), ("UPI / QR", 0.0));
        assert_eq!(khata::due_for(&conn, "ravi").unwrap(), 0.0);
        assert!(update_sale_payment(&conn, &s.id, "Bitcoin", &[]).is_err());
    }

    #[test]
    fn legacy_part_paid_credit_becomes_split() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let mut c = cart("none", 2);
        c.items[0].product_id = None;
        c.customer_name = "Asha".into();
        c.payment_method = "credit".into();
        c.paid_amount = Some(25.0);
        let s = create_sale(&conn, &c).unwrap();
        assert_eq!(s.payment_method, "Split");
        assert_eq!(s.split_payments, vec![
            SplitPayment { mode: "Cash".into(), amount: 25.0 },
            SplitPayment { mode: "Credit / Due".into(), amount: 35.0 },
        ]);
    }

    #[test]
    fn void_restocks_drops_khata_and_hides_from_lists() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let p = upsert_product(&conn, &tea(5.0)).unwrap();
        let mut c = cart(&p.id, 2);
        c.customer_name = "Ravi".into();
        c.payment_method = "Credit / Due".into();
        let s = create_sale(&conn, &c).unwrap();
        assert_eq!(current_stock(&conn, &p.id, None).unwrap(), 3.0);
        let v = void_sale(&conn, &s.id, true).unwrap();
        assert!(v.is_voided);
        assert_eq!(current_stock(&conn, &p.id, None).unwrap(), 5.0);
        assert_eq!(khata::due_for(&conn, "ravi").unwrap(), 0.0);
        assert!(list_sales(&conn, &SalesFilter::default()).unwrap().is_empty());
        assert_eq!(list_sales(&conn, &SalesFilter { include_voided: true, ..Default::default() }).unwrap().len(), 1);
    }

    #[test]
    fn filters_by_search_date_and_mode() {
        let db = Db::open_in_memory().unwrap();
        let p = { upsert_product(&db.conn().unwrap(), &tea(0.0)).unwrap() };
        let mut c = cart(&p.id, 1);
        c.customer_name = "Asha".into();
        c.payment_method = "upi".into();
        db.transaction(|tx| create_sale_at(tx, &c, utc(2026, 12, 1, 4, 0))).unwrap();
        db.transaction(|tx| create_sale(tx, &cart(&p.id, 1))).unwrap();
        let conn = db.conn().unwrap();
        let by_name = list_sales(&conn, &SalesFilter { search: Some("ash".into()), ..Default::default() }).unwrap();
        assert_eq!(by_name.len(), 1);
        assert_eq!(by_name[0].payment_method, "UPI / QR");
        let by_date = list_sales(&conn, &SalesFilter { from: Some("2026-12-01".into()), to: Some("2026-12-01".into()), ..Default::default() }).unwrap();
        assert_eq!(by_date.len(), 1);
        let by_pm = list_sales(&conn, &SalesFilter { payment_method: Some("cash".into()), ..Default::default() }).unwrap();
        assert_eq!(by_pm.len(), 1);
    }

    #[test]
    fn sold_products_are_archived_not_deleted() {
        use crate::db::products::{delete_products, list_products};
        let db = Db::open_in_memory().unwrap();
        let (sold, unsold) = {
            let conn = db.conn().unwrap();
            (upsert_product(&conn, &tea(5.0)).unwrap(), upsert_product(&conn, &ProductInput { name: "Y".into(), ..Default::default() }).unwrap())
        };
        let sale = db.transaction(|tx| create_sale(tx, &cart(&sold.id, 1))).unwrap();
        let conn = db.conn().unwrap();
        let out = delete_products(&conn, &[sold.id.clone(), unsold.id.clone()]).unwrap();
        assert_eq!((out.deleted, out.archived), (1, 1));
        assert!(list_products(&conn, true).unwrap().is_empty());
        assert_eq!(get_sale(&conn, &sale.id).unwrap().items[0].name, "Masala Chai");
    }
}
