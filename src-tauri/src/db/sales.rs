//! Sales records and the atomic checkout.

use chrono::{DateTime, Local};
use rusqlite::{params, Connection, OptionalExtension, Row, ToSql};

use super::products::{apply_stock_change, current_stock};
use super::{customers, new_id, now_rfc3339, shop, sync};
use crate::billing::{compute_totals, line_total};
use crate::error::{AppError, AppResult};
use crate::models::{CheckoutInput, SaleItem, SaleRecord, SalesFilter, ShopSnapshot};

pub const PAYMENT_METHODS: &[&str] = &["cash", "card", "upi", "credit"];

const SALE_COLS: &str = "id, bill_number, bill_date, created_at, customer_name, customer_phone, \
    subtotal, discount_amount, tax_rate, tax_label, tax_inclusive, tax_amount, total_amount, \
    paid_amount, customer_id, payment_method, items_json, shop_json";

fn sale_from_row(r: &Row) -> rusqlite::Result<SaleRecord> {
    let items_json: String = r.get(16)?;
    let shop_json: String = r.get(17)?;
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
    })
}

/// Bill numbers follow the mobile app: `YYMMDD-001` where seq restarts at 1
/// each local calendar day (e.g. 261214-001, 261214-002 … 261214-1000).
pub fn next_bill_number(conn: &Connection, now: &DateTime<Local>) -> AppResult<String> {
    let bill_date = now.format("%Y-%m-%d").to_string();
    let prefix = format!("{}-", now.format("%y%m%d"));
    let mut stmt = conn.prepare("SELECT bill_number FROM sales_records WHERE bill_date = ?1")?;
    let max_seq = stmt
        .query_map([&bill_date], |r| r.get::<_, String>(0))?
        .filter_map(Result::ok)
        .filter_map(|n| n.strip_prefix(&prefix).and_then(|s| s.parse::<u64>().ok()))
        .filter(|&seq| seq <= 99_999)
        .max()
        .unwrap_or(0);
    Ok(format!("{prefix}{:03}", max_seq + 1))
}

/// Inside one transaction: validate the cart, compute totals from the
/// authoritative shop settings, insert the sale, decrement stock and log a
/// `sale` stock movement per tracked line. Any failure rolls everything back.
pub fn create_sale(conn: &Connection, input: &CheckoutInput) -> AppResult<SaleRecord> {
    create_sale_at(conn, input, Local::now())
}

pub fn create_sale_at(conn: &Connection, input: &CheckoutInput, now: DateTime<Local>) -> AppResult<SaleRecord> {
    if input.items.is_empty() {
        return Err(AppError::validation("Cart is empty. Add items before checkout."));
    }
    let payment = input.payment_method.trim().to_lowercase();
    if !PAYMENT_METHODS.contains(&payment.as_str()) {
        return Err(AppError::validation(format!("Unknown payment method '{}'", input.payment_method)));
    }
    if payment == "credit" && input.customer_name.trim().is_empty() && input.customer_phone.trim().is_empty() {
        return Err(AppError::validation("Select a customer before using Borrow / Credit."));
    }
    let profile = shop::get_shop_profile(conn)?;
    let block_oversell = profile.stock_policy == "block" && !input.allow_oversell;

    let mut items = Vec::with_capacity(input.items.len());
    for it in &input.items {
        if it.quantity <= 0 {
            return Err(AppError::validation(format!("Quantity for '{}' must be at least 1", it.name)));
        }
        if !it.unit_price.is_finite() || it.unit_price < 0.0 {
            return Err(AppError::validation(format!("Price for '{}' cannot be negative", it.name)));
        }
        // Snapshot cost price for profit reports; custom items have none.
        let cost_price = match (&it.product_id, &it.variant_id) {
            (Some(pid), Some(vid)) => conn
                .query_row(
                    "SELECT cost_price FROM product_variants WHERE id = ?1 AND product_id = ?2",
                    params![vid, pid],
                    |r| r.get(0),
                )
                .optional()?
                .unwrap_or(0.0),
            (Some(pid), None) => conn
                .query_row("SELECT cost_price FROM products WHERE id = ?1", [pid], |r| r.get(0))
                .optional()?
                .unwrap_or(0.0),
            _ => 0.0,
        };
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
            line_total: line_total(it.unit_price, it.quantity),
        });
    }

    let lines: Vec<f64> = items.iter().map(|i| i.line_total).collect();
    let totals = compute_totals(&lines, &input.discount, profile.tax_rate, profile.tax_inclusive);

    let id = new_id();
    let bill_number = next_bill_number(conn, &now)?;
    let snapshot = ShopSnapshot {
        name: profile.name.clone(),
        address: profile.address.clone(),
        phone: profile.phone.clone(),
        tax_id: profile.tax_id.clone(),
        footer_message: profile.footer_message.clone(),
        currency_symbol: profile.currency_symbol.clone(),
        hide_store_name_with_logo: profile.hide_store_name_with_logo,
        show_order_token_slip: profile.show_order_token_slip,
    };
    let paid_amount = if payment == "credit" {
        input.paid_amount.unwrap_or(0.0).clamp(0.0, totals.total)
    } else {
        totals.total
    };
    let final_payment = if payment == "credit" && paid_amount >= totals.total - 0.001 && totals.total > 0.0 {
        "cash".to_string()
    } else {
        payment
    };
    let customer_id = customers::record_sale_for_customer(
        conn,
        &input.customer_name,
        &input.customer_phone,
        totals.total,
        paid_amount,
    )?;

    let record = SaleRecord {
        id: id.clone(),
        bill_number,
        bill_date: now.format("%Y-%m-%d").to_string(),
        created_at: now.to_rfc3339_opts(chrono::SecondsFormat::Secs, false),
        customer_name: input.customer_name.trim().to_string(),
        customer_phone: input.customer_phone.trim().to_string(),
        items,
        subtotal: totals.subtotal,
        discount_amount: totals.discount,
        tax_rate: profile.tax_rate,
        tax_label: profile.tax_label.clone(),
        tax_inclusive: profile.tax_inclusive,
        tax_amount: totals.tax,
        total_amount: totals.total,
        paid_amount,
        customer_id,
        payment_method: final_payment,
        shop: snapshot,
    };

    conn.execute(
        &format!("INSERT INTO sales_records ({SALE_COLS}, sync_status, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,'dirty',?4)"),
        params![
            record.id, record.bill_number, record.bill_date, record.created_at, record.customer_name,
            record.customer_phone, record.subtotal, record.discount_amount, record.tax_rate,
            record.tax_label, record.tax_inclusive, record.tax_amount, record.total_amount,
            record.paid_amount, record.customer_id, record.payment_method,
            serde_json::to_string(&record.items)?, serde_json::to_string(&record.shop)?
        ],
    )?;
    sync::enqueue_sync(conn, "sale", &record.id, "upsert", &serde_json::to_string(&record)?)?;

    // Decrement stock for tracked products.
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

pub fn get_sale(conn: &Connection, id: &str) -> AppResult<SaleRecord> {
    conn.query_row(&format!("SELECT {SALE_COLS} FROM sales_records WHERE id = ?1"), [id], sale_from_row)
        .optional()?
        .ok_or_else(|| AppError::not_found("Sale not found"))
}

pub fn update_sale_payment(conn: &Connection, id: &str, payment_method: &str) -> AppResult<SaleRecord> {
    let payment = payment_method.trim().to_lowercase();
    if !PAYMENT_METHODS.contains(&payment.as_str()) {
        return Err(AppError::validation(format!("Unknown payment method '{payment_method}'")));
    }
    let existing = get_sale(conn, id)?;
    if payment == "credit" && existing.customer_name.trim().is_empty() && existing.customer_phone.trim().is_empty() {
        return Err(AppError::validation("Select a customer before using Borrow / Credit."));
    }
    let paid_amount = if payment == "credit" { 0.0 } else { existing.total_amount };
    let now = now_rfc3339();
    conn.execute(
        "UPDATE sales_records SET payment_method = ?1, paid_amount = ?2, updated_at = ?3, sync_status = 'dirty' WHERE id = ?4",
        params![payment, paid_amount, now, id],
    )?;
    let due_change = existing.paid_amount - paid_amount;
    if due_change.abs() > 0.0001 && !existing.customer_id.is_empty() {
        conn.execute(
            "UPDATE customers SET due_balance = MAX(0, due_balance + ?1), updated_at = ?2, sync_status = 'dirty'
             WHERE id = ?3 AND is_deleted = 0",
            params![due_change, now, existing.customer_id],
        )?;
        if let Ok(cust) = customers::get_customer(conn, &existing.customer_id) {
            sync::enqueue_sync(
                conn,
                "customer",
                &existing.customer_id,
                "upsert",
                &serde_json::to_string(&cust)?,
            )?;
        }
    }
    let updated = get_sale(conn, id)?;
    sync::enqueue_sync(conn, "sale", id, "upsert", &serde_json::to_string(&updated)?)?;
    Ok(updated)
}

pub fn list_sales(conn: &Connection, f: &SalesFilter) -> AppResult<Vec<SaleRecord>> {
    let mut sql = format!("SELECT {SALE_COLS} FROM sales_records WHERE 1=1");
    let mut args: Vec<Box<dyn ToSql>> = vec![];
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
        args.push(Box::new(pm.clone()));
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
                variant_id: None,
                name: "Masala Chai".into(),
                variant_name: None,
                category: "Beverages".into(),
                sub_category: String::new(),
                quantity: qty,
                unit_price: 30.0,
            }],
            discount: Discount::default(),
            customer_name: "Walk-in".into(),
            customer_phone: String::new(),
            payment_method: "cash".into(),
            paid_amount: None,
            allow_oversell: false,
        }
    }

    #[test]
    fn checkout_decrements_stock_and_logs_movement() {
        let db = Db::open_in_memory().unwrap();
        let p = { upsert_product(&db.conn().unwrap(), &tea(10.0)).unwrap() };
        let sale = db.transaction(|tx| create_sale(tx, &cart(&p.id, 3))).unwrap();
        assert_eq!(sale.total_amount, 90.0);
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
            shop::save_shop_profile(&conn, &ShopProfile { stock_policy: "block".into(), ..Default::default() }).unwrap();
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
    fn bill_numbers_follow_yymmdd_sequence_and_reset_daily() {
        let db = Db::open_in_memory().unwrap();
        let p = { upsert_product(&db.conn().unwrap(), &ProductInput { name: "X".into(), price: 1.0, ..Default::default() }).unwrap() };
        let day1 = Local.with_ymd_and_hms(2026, 12, 14, 10, 0, 0).unwrap();
        let day2 = Local.with_ymd_and_hms(2026, 12, 15, 10, 0, 0).unwrap();
        let mk = |at| db.transaction(|tx| create_sale_at(tx, &cart(&p.id, 1), at)).unwrap().bill_number;
        assert_eq!(mk(day1), "261214-001");
        assert_eq!(mk(day1), "261214-002");
        assert_eq!(mk(day2), "261215-001");
        let next_year = Local.with_ymd_and_hms(2027, 12, 14, 10, 0, 0).unwrap();
        assert_eq!(mk(next_year), "271214-001");
    }

    #[test]
    fn filters_by_search_and_date() {
        let db = Db::open_in_memory().unwrap();
        let p = { upsert_product(&db.conn().unwrap(), &tea(0.0)).unwrap() };
        let mut c = cart(&p.id, 1);
        c.customer_name = "Asha".into();
        c.payment_method = "upi".into();
        let at = Local.with_ymd_and_hms(2026, 12, 1, 9, 0, 0).unwrap();
        db.transaction(|tx| create_sale_at(tx, &c, at)).unwrap();
        db.transaction(|tx| create_sale(tx, &cart(&p.id, 1))).unwrap();
        let conn = db.conn().unwrap();
        let by_name = list_sales(&conn, &SalesFilter { search: Some("ash".into()), ..Default::default() }).unwrap();
        assert_eq!(by_name.len(), 1);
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
        // Historical receipt still intact.
        assert_eq!(get_sale(&conn, &sale.id).unwrap().items[0].name, "Masala Chai");
    }

    #[test]
    fn credit_sale_can_be_settled_via_update_payment() {
        let db = Db::open_in_memory().unwrap();
        let p = { upsert_product(&db.conn().unwrap(), &tea(5.0)).unwrap() };
        let mut c = cart(&p.id, 1);
        c.payment_method = "credit".into();
        let sale = db.transaction(|tx| create_sale(tx, &c)).unwrap();
        assert_eq!(sale.payment_method, "credit");

        {
            let conn = db.conn().unwrap();
            let updated = update_sale_payment(&conn, &sale.id, "upi").unwrap();
            assert_eq!(updated.payment_method, "upi");
            assert!(update_sale_payment(&conn, &sale.id, "invalid").is_err());
        }

        // Borrow / Credit without a customer is rejected.
        let mut walkin = cart(&p.id, 1);
        walkin.customer_name = String::new();
        walkin.customer_phone = String::new();
        walkin.payment_method = "credit".into();
        assert!(db.transaction(|tx| create_sale(tx, &walkin)).is_err());

        walkin.payment_method = "cash".into();
        let walkin_sale = db.transaction(|tx| create_sale(tx, &walkin)).unwrap();
        let conn = db.conn().unwrap();
        assert!(update_sale_payment(&conn, &walkin_sale.id, "credit").is_err());
    }
}
