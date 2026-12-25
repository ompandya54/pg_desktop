//! Customer directory & FIFO due settlement.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::{new_id, now_rfc3339, sync};
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomerLedger {
    pub id: String,
    pub name: String,
    pub phone: String,
    pub email: String,
    pub address: String,
    pub notes: String,
    pub due_balance: f64,
    pub total_spent: f64,
    pub visit_count: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomerInput {
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub phone: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub address: String,
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettlementResult {
    pub settled_bills: usize,
    pub amount_applied: f64,
    pub remaining_unapplied: f64,
}

/// Find or create a customer row when a sale with customer name/phone is recorded.
pub fn record_sale_for_customer(
    conn: &Connection,
    name: &str,
    phone: &str,
    total_amount: f64,
    paid_amount: f64,
) -> AppResult<String> {
    let clean_name = name.trim();
    let clean_phone = phone.trim();
    if clean_name.is_empty() && clean_phone.is_empty() {
        return Ok(String::new());
    }

    let existing_id: Option<String> = if !clean_phone.is_empty() {
        conn.query_row(
            "SELECT id FROM customers WHERE is_deleted = 0 AND phone = ?1 LIMIT 1",
            [clean_phone],
            |r| r.get(0),
        )
        .optional()?
    } else {
        conn.query_row(
            "SELECT id FROM customers WHERE is_deleted = 0 AND LOWER(name) = LOWER(?1) AND phone = '' LIMIT 1",
            [clean_name],
            |r| r.get(0),
        )
        .optional()?
    };

    let now = now_rfc3339();
    let due_delta = (total_amount - paid_amount).max(0.0);

    let cid = if let Some(id) = existing_id {
        conn.execute(
            "UPDATE customers SET
                name = CASE WHEN ?2 <> '' THEN ?2 ELSE name END,
                due_balance = MAX(0, due_balance + ?3),
                total_spent = total_spent + ?4,
                visit_count = visit_count + 1,
                updated_at = ?5,
                sync_status = 'dirty'
             WHERE id = ?1",
            params![id, clean_name, due_delta, total_amount, now],
        )?;
        id
    } else {
        let id = new_id();
        let display_name = if clean_name.is_empty() { clean_phone } else { clean_name };
        conn.execute(
            "INSERT INTO customers (id, name, phone, due_balance, total_spent, visit_count, is_deleted, created_at, updated_at, sync_status)
             VALUES (?1, ?2, ?3, ?4, ?5, 1, 0, ?6, ?6, 'dirty')",
            params![id, display_name, clean_phone, due_delta, total_amount, now],
        )?;
        id
    };

    if let Ok(cust) = get_customer(conn, &cid) {
        sync::enqueue_sync(conn, "customer", &cid, "upsert", &serde_json::to_string(&cust)?)?;
    }
    Ok(cid)
}

pub fn get_customer(conn: &Connection, id: &str) -> AppResult<CustomerLedger> {
    conn.query_row(
        "SELECT id, name, phone, email, address, notes, due_balance, total_spent, visit_count, created_at, updated_at
         FROM customers WHERE id = ?1 AND is_deleted = 0",
        [id],
        |r| {
            Ok(CustomerLedger {
                id: r.get(0)?,
                name: r.get(1)?,
                phone: r.get(2)?,
                email: r.get(3)?,
                address: r.get(4)?,
                notes: r.get(5)?,
                due_balance: r.get(6)?,
                total_spent: r.get(7)?,
                visit_count: r.get(8)?,
                created_at: r.get(9)?,
                updated_at: r.get(10)?,
            })
        },
    )
    .optional()?
    .ok_or_else(|| AppError::not_found("Customer not found"))
}

pub fn list_customers(conn: &Connection) -> AppResult<Vec<CustomerLedger>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, phone, email, address, notes, due_balance, total_spent, visit_count, created_at, updated_at
         FROM customers WHERE is_deleted = 0 ORDER BY name COLLATE NOCASE ASC",
    )?;
    let rows = stmt
        .query_map([], |r| {
            Ok(CustomerLedger {
                id: r.get(0)?,
                name: r.get(1)?,
                phone: r.get(2)?,
                email: r.get(3)?,
                address: r.get(4)?,
                notes: r.get(5)?,
                due_balance: r.get(6)?,
                total_spent: r.get(7)?,
                visit_count: r.get(8)?,
                created_at: r.get(9)?,
                updated_at: r.get(10)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn upsert_customer(conn: &Connection, input: &CustomerInput) -> AppResult<CustomerLedger> {
    let clean_name = input.name.trim();
    if clean_name.is_empty() {
        return Err(AppError::validation("Customer name is required"));
    }
    let now = now_rfc3339();
    let id = input.id.clone().filter(|s| !s.trim().is_empty()).unwrap_or_else(new_id);
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM customers WHERE id = ?1)",
        [&id],
        |r| r.get(0),
    )?;
    if exists {
        conn.execute(
            "UPDATE customers SET name=?2, phone=?3, email=?4, address=?5, notes=?6, updated_at=?7, sync_status='dirty'
             WHERE id=?1",
            params![id, clean_name, input.phone.trim(), input.email.trim(), input.address.trim(), input.notes.trim(), now],
        )?;
    } else {
        conn.execute(
            "INSERT INTO customers (id, name, phone, email, address, notes, is_deleted, created_at, updated_at, sync_status)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?7, 'dirty')",
            params![id, clean_name, input.phone.trim(), input.email.trim(), input.address.trim(), input.notes.trim(), now],
        )?;
    }
    let saved = get_customer(conn, &id)?;
    sync::enqueue_sync(conn, "customer", &id, "upsert", &serde_json::to_string(&saved)?)?;
    Ok(saved)
}

/// Settle oldest unpaid/credit bills first (FIFO) for a customer.
pub fn receive_customer_payment(
    conn: &Connection,
    customer_name: &str,
    customer_phone: &str,
    amount: f64,
) -> AppResult<SettlementResult> {
    if !amount.is_finite() || amount <= 0.0 {
        return Err(AppError::validation("Payment amount must be greater than zero"));
    }
    let clean_phone = customer_phone.trim();
    let clean_name = customer_name.trim();
    if clean_phone.is_empty() && clean_name.is_empty() {
        return Err(AppError::validation("Customer name or phone is required"));
    }

    let mut stmt = if !clean_phone.is_empty() {
        conn.prepare(
            "SELECT id, total_amount, paid_amount
             FROM sales_records
             WHERE payment_method = 'credit' AND customer_phone = ?1 AND paid_amount < total_amount
             ORDER BY created_at ASC, rowid ASC",
        )?
    } else {
        conn.prepare(
            "SELECT id, total_amount, paid_amount
             FROM sales_records
             WHERE payment_method = 'credit' AND LOWER(customer_name) = LOWER(?1) AND customer_phone = '' AND paid_amount < total_amount
             ORDER BY created_at ASC, rowid ASC",
        )?
    };
    let key = if !clean_phone.is_empty() { clean_phone } else { clean_name };
    let unpaid: Vec<(String, f64, f64)> = stmt
        .query_map([key], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<Vec<_>, _>>()?;

    let mut remaining = amount;
    let mut settled_bills = 0usize;
    let mut applied = 0.0;
    let now = now_rfc3339();

    for (sale_id, total, paid) in unpaid {
        if remaining <= 0.0001 {
            break;
        }
        let due = (total - paid).max(0.0);
        if due <= 0.0 {
            continue;
        }
        let pay_here = remaining.min(due);
        let new_paid = paid + pay_here;
        let fully_paid = new_paid >= total - 0.001;
        let final_paid = if fully_paid { total } else { new_paid };
        let next_method = if fully_paid { "cash" } else { "credit" };

        conn.execute(
            "UPDATE sales_records SET paid_amount = ?1, payment_method = ?2, updated_at = ?3, sync_status = 'dirty'
             WHERE id = ?4",
            params![final_paid, next_method, now, sale_id],
        )?;
        if let Ok(sale) = super::sales::get_sale(conn, &sale_id) {
            sync::enqueue_sync(conn, "sale", &sale_id, "upsert", &serde_json::to_string(&sale)?)?;
        }
        remaining -= pay_here;
        applied += pay_here;
        if fully_paid {
            settled_bills += 1;
        }
    }

    if applied > 0.0 {
        let matched_ids: Vec<String> = if !clean_phone.is_empty() {
            conn.execute(
                "UPDATE customers SET due_balance = MAX(0, due_balance - ?1), updated_at = ?2, sync_status = 'dirty'
                 WHERE phone = ?3 AND is_deleted = 0",
                params![applied, now, clean_phone],
            )?;
            let mut cstmt = conn.prepare("SELECT id FROM customers WHERE phone = ?1 AND is_deleted = 0")?;
            let ids = cstmt.query_map([clean_phone], |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?;
            ids
        } else {
            conn.execute(
                "UPDATE customers SET due_balance = MAX(0, due_balance - ?1), updated_at = ?2, sync_status = 'dirty'
                 WHERE LOWER(name) = LOWER(?3) AND phone = '' AND is_deleted = 0",
                params![applied, now, clean_name],
            )?;
            let mut cstmt = conn.prepare(
                "SELECT id FROM customers WHERE LOWER(name) = LOWER(?1) AND phone = '' AND is_deleted = 0",
            )?;
            let ids = cstmt.query_map([clean_name], |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?;
            ids
        };
        for cid in matched_ids {
            if let Ok(cust) = get_customer(conn, &cid) {
                sync::enqueue_sync(conn, "customer", &cid, "upsert", &serde_json::to_string(&cust)?)?;
            }
        }
    }

    Ok(SettlementResult {
        settled_bills,
        amount_applied: (applied * 100.0).round() / 100.0,
        remaining_unapplied: (remaining * 100.0).round() / 100.0,
    })
}

/// Soft-delete a customer after verifying no unpaid credit remains, and unlink
/// their name/phone from past `sales_records` so sales totals stay intact.
pub fn delete_customer(conn: &Connection, customer_name: &str, customer_phone: &str) -> AppResult<()> {
    let clean_phone = customer_phone.trim();
    let clean_name = customer_name.trim();
    if clean_phone.is_empty() && clean_name.is_empty() {
        return Err(AppError::validation("Customer name or phone is required"));
    }

    let unpaid_count: i64 = if !clean_phone.is_empty() {
        conn.query_row(
            "SELECT COUNT(*) FROM sales_records
             WHERE payment_method = 'credit' AND customer_phone = ?1 AND paid_amount < total_amount",
            [clean_phone],
            |r| r.get(0),
        )?
    } else {
        conn.query_row(
            "SELECT COUNT(*) FROM sales_records
             WHERE payment_method = 'credit' AND LOWER(customer_name) = LOWER(?1) AND customer_phone = '' AND paid_amount < total_amount",
            [clean_name],
            |r| r.get(0),
        )?
    };
    if unpaid_count > 0 {
        return Err(AppError::validation("Settle pending due before deleting this customer."));
    }

    let now = now_rfc3339();
    let cust_ids: Vec<String> = if !clean_phone.is_empty() {
        let mut stmt = conn.prepare("SELECT id FROM customers WHERE phone = ?1 AND is_deleted = 0")?;
        let ids = stmt.query_map([clean_phone], |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?;
        conn.execute(
            "UPDATE customers SET is_deleted = 1, updated_at = ?1, sync_status = 'deleted'
             WHERE phone = ?2 AND is_deleted = 0",
            params![now, clean_phone],
        )?;
        ids
    } else {
        let mut stmt = conn.prepare(
            "SELECT id FROM customers WHERE LOWER(name) = LOWER(?1) AND phone = '' AND is_deleted = 0",
        )?;
        let ids = stmt.query_map([clean_name], |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?;
        conn.execute(
            "UPDATE customers SET is_deleted = 1, updated_at = ?1, sync_status = 'deleted'
             WHERE LOWER(name) = LOWER(?2) AND phone = '' AND is_deleted = 0",
            params![now, clean_name],
        )?;
        ids
    };
    for cid in cust_ids {
        sync::enqueue_sync(conn, "customer", &cid, "delete", "")?;
    }

    let sale_ids: Vec<String> = if !clean_phone.is_empty() {
        let mut stmt = conn.prepare("SELECT id FROM sales_records WHERE customer_phone = ?1")?;
        let ids = stmt.query_map([clean_phone], |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?;
        conn.execute(
            "UPDATE sales_records SET customer_name = '', customer_phone = '', customer_id = '', updated_at = ?1, sync_status = 'dirty'
             WHERE customer_phone = ?2",
            params![now, clean_phone],
        )?;
        ids
    } else {
        let mut stmt = conn.prepare(
            "SELECT id FROM sales_records WHERE LOWER(customer_name) = LOWER(?1) AND customer_phone = ''",
        )?;
        let ids = stmt.query_map([clean_name], |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?;
        conn.execute(
            "UPDATE sales_records SET customer_name = '', customer_phone = '', customer_id = '', updated_at = ?1, sync_status = 'dirty'
             WHERE LOWER(customer_name) = LOWER(?2) AND customer_phone = ''",
            params![now, clean_name],
        )?;
        ids
    };
    for sid in sale_ids {
        if let Ok(sale) = super::sales::get_sale(conn, &sid) {
            sync::enqueue_sync(conn, "sale", &sid, "upsert", &serde_json::to_string(&sale)?)?;
        }
    }

    Ok(())
}

/// Update a customer's name and/or phone in both `customers` and their past
/// `sales_records`, enqueueing all updated records for cloud sync.
pub fn rename_customer(
    conn: &Connection,
    old_name: &str,
    old_phone: &str,
    new_name: &str,
    new_phone: &str,
) -> AppResult<()> {
    let clean_old_phone = old_phone.trim();
    let clean_old_name = old_name.trim();
    let clean_new_name = new_name.trim();
    let clean_new_phone = new_phone.trim();
    if clean_new_name.is_empty() && clean_new_phone.is_empty() {
        return Err(AppError::validation("Customer name or phone is required"));
    }

    let now = now_rfc3339();
    let cust_ids: Vec<String> = if !clean_old_phone.is_empty() {
        let mut stmt = conn.prepare("SELECT id FROM customers WHERE phone = ?1 AND is_deleted = 0")?;
        let ids = stmt.query_map([clean_old_phone], |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?;
        conn.execute(
            "UPDATE customers SET name = ?1, phone = ?2, updated_at = ?3, sync_status = 'dirty'
             WHERE phone = ?4 AND is_deleted = 0",
            params![clean_new_name, clean_new_phone, now, clean_old_phone],
        )?;
        ids
    } else {
        let mut stmt = conn.prepare(
            "SELECT id FROM customers WHERE LOWER(name) = LOWER(?1) AND phone = '' AND is_deleted = 0",
        )?;
        let ids = stmt.query_map([clean_old_name], |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?;
        conn.execute(
            "UPDATE customers SET name = ?1, phone = ?2, updated_at = ?3, sync_status = 'dirty'
             WHERE LOWER(name) = LOWER(?4) AND phone = '' AND is_deleted = 0",
            params![clean_new_name, clean_new_phone, now, clean_old_name],
        )?;
        ids
    };
    for cid in cust_ids {
        if let Ok(cust) = get_customer(conn, &cid) {
            sync::enqueue_sync(conn, "customer", &cid, "upsert", &serde_json::to_string(&cust)?)?;
        }
    }

    let sale_ids: Vec<String> = if !clean_old_phone.is_empty() {
        let mut stmt = conn.prepare("SELECT id FROM sales_records WHERE customer_phone = ?1")?;
        let ids = stmt.query_map([clean_old_phone], |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?;
        conn.execute(
            "UPDATE sales_records SET customer_name = ?1, customer_phone = ?2, updated_at = ?3, sync_status = 'dirty'
             WHERE customer_phone = ?4",
            params![clean_new_name, clean_new_phone, now, clean_old_phone],
        )?;
        ids
    } else {
        let mut stmt = conn.prepare(
            "SELECT id FROM sales_records WHERE LOWER(customer_name) = LOWER(?1) AND customer_phone = ''",
        )?;
        let ids = stmt.query_map([clean_old_name], |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?;
        conn.execute(
            "UPDATE sales_records SET customer_name = ?1, customer_phone = ?2, updated_at = ?3, sync_status = 'dirty'
             WHERE LOWER(customer_name) = LOWER(?4) AND customer_phone = ''",
            params![clean_new_name, clean_new_phone, now, clean_old_name],
        )?;
        ids
    };
    for sid in sale_ids {
        if let Ok(sale) = super::sales::get_sale(conn, &sid) {
            sync::enqueue_sync(conn, "sale", &sid, "upsert", &serde_json::to_string(&sale)?)?;
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::sales::{create_sale_at, list_sales};
    use crate::db::Db;
    use crate::models::{CartItemInput, CheckoutInput, Discount, SalesFilter};
    use chrono::{Local, TimeZone};

    #[test]
    fn fifo_settlement_clears_oldest_credit_bills_first() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();

        let make_credit = |_day: u32, price: f64, paid: Option<f64>| CheckoutInput {
            items: vec![CartItemInput {
                product_id: None,
                variant_id: None,
                name: "Tea".into(),
                variant_name: None,
                category: "Drinks".into(),
                sub_category: "".into(),
                quantity: 1,
                unit_price: price,
            }],
            discount: Discount::default(),
            customer_name: "Asha".into(),
            customer_phone: "9876543210".into(),
            payment_method: "credit".into(),
            paid_amount: paid,
            allow_oversell: true,
        };

        let s1 = create_sale_at(&conn, &make_credit(1, 100.0, Some(20.0)), Local.with_ymd_and_hms(2026, 12, 1, 10, 0, 0).unwrap()).unwrap();
        let s2 = create_sale_at(&conn, &make_credit(2, 150.0, None), Local.with_ymd_and_hms(2026, 12, 2, 10, 0, 0).unwrap()).unwrap();

        // s1 has 80 due, s2 has 150 due. Pay 100 -> s1 settled (paid=100, cash), s2 partially paid (paid=20, credit).
        let res = receive_customer_payment(&conn, "Asha", "9876543210", 100.0).unwrap();
        assert_eq!(res.settled_bills, 1);
        assert_eq!(res.amount_applied, 100.0);

        let all = list_sales(&conn, &SalesFilter::default()).unwrap();
        let r1 = all.iter().find(|s| s.id == s1.id).unwrap();
        let r2 = all.iter().find(|s| s.id == s2.id).unwrap();
        assert_eq!(r1.payment_method, "cash");
        assert_eq!(r1.paid_amount, 100.0);
        assert_eq!(r2.payment_method, "credit");
        assert_eq!(r2.paid_amount, 20.0);
    }

    #[test]
    fn delete_customer_blocks_unpaid_and_unlinks_settled_bills() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let dt = Local.with_ymd_and_hms(2026, 12, 24, 10, 0, 0).unwrap();
        create_sale_at(
            &conn,
            &CheckoutInput {
                items: vec![CartItemInput {
                    product_id: None,
                    variant_id: None,
                    name: "Tea".into(),
                    variant_name: None,
                    category: String::new(),
                    sub_category: String::new(),
                    quantity: 1,
                    unit_price: 50.0,
                }],
                discount: Discount::default(),
                customer_name: "Rohan".into(),
                customer_phone: "9876511111".into(),
                payment_method: "credit".into(),
                paid_amount: None,
                allow_oversell: true,
            },
            dt,
        )
        .unwrap();

        assert!(delete_customer(&conn, "Rohan", "9876511111").is_err());

        receive_customer_payment(&conn, "Rohan", "9876511111", 50.0).unwrap();
        delete_customer(&conn, "Rohan", "9876511111").unwrap();

        assert!(list_customers(&conn).unwrap().is_empty());
        let sales = list_sales(&conn, &SalesFilter::default()).unwrap();
        assert_eq!(sales.len(), 1);
        assert_eq!(sales[0].customer_name, "");
        assert_eq!(sales[0].total_amount, 50.0);
    }

    #[test]
    fn rename_customer_updates_customer_and_sales() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let dt = Local.with_ymd_and_hms(2026, 12, 24, 11, 0, 0).unwrap();
        create_sale_at(
            &conn,
            &CheckoutInput {
                items: vec![CartItemInput {
                    product_id: None,
                    variant_id: None,
                    name: "Coffee".into(),
                    variant_name: None,
                    category: String::new(),
                    sub_category: String::new(),
                    quantity: 1,
                    unit_price: 40.0,
                }],
                discount: Discount::default(),
                customer_name: "Typo Name".into(),
                customer_phone: "9800000001".into(),
                payment_method: "cash".into(),
                paid_amount: None,
                allow_oversell: true,
            },
            dt,
        )
        .unwrap();

        rename_customer(&conn, "Typo Name", "9800000001", "Correct Name", "9800000002").unwrap();
        let custs = list_customers(&conn).unwrap();
        assert_eq!(custs[0].name, "Correct Name");
        assert_eq!(custs[0].phone, "9800000002");

        let sales = list_sales(&conn, &SalesFilter::default()).unwrap();
        assert_eq!(sales[0].customer_name, "Correct Name");
        assert_eq!(sales[0].customer_phone, "9800000002");
    }
}
