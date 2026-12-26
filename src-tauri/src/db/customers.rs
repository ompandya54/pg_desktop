//! Customer directory. Dues come from the khata ledger (see `khata.rs`), the
//! same as mobile; this table only keeps contact details and visit stats.
//! Customers who exist only in the khata (e.g. pulled from another device)
//! are listed too.

use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use super::khata::{self, customer_key, KhataInput};
use super::{new_id, now_rfc3339};
use crate::billing::round2;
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
    pub entry_id: String,
    pub amount_applied: f64,
    pub due_after: f64,
}

const COLS: &str = "id, name, phone, email, address, notes, total_spent, visit_count, created_at, updated_at";

fn from_row(r: &Row) -> rusqlite::Result<CustomerLedger> {
    Ok(CustomerLedger {
        id: r.get(0)?,
        name: r.get(1)?,
        phone: r.get(2)?,
        email: r.get(3)?,
        address: r.get(4)?,
        notes: r.get(5)?,
        due_balance: 0.0,
        total_spent: r.get(6)?,
        visit_count: r.get(7)?,
        created_at: r.get(8)?,
        updated_at: r.get(9)?,
    })
}

fn find_id(conn: &Connection, name: &str, phone: &str) -> AppResult<Option<String>> {
    let (name, phone) = (name.trim(), phone.trim());
    Ok(if !phone.is_empty() {
        conn.query_row("SELECT id FROM customers WHERE is_deleted = 0 AND phone = ?1 LIMIT 1", [phone], |r| r.get(0))
            .optional()?
    } else {
        conn.query_row(
            "SELECT id FROM customers WHERE is_deleted = 0 AND LOWER(name) = LOWER(?1) AND phone = '' LIMIT 1",
            [name],
            |r| r.get(0),
        )
        .optional()?
    })
}

/// Find or create the directory row for a sale's customer; returns its id
/// (empty for a walk-in).
pub fn record_sale_for_customer(conn: &Connection, name: &str, phone: &str, total_amount: f64) -> AppResult<String> {
    let (name, phone) = (name.trim(), phone.trim());
    if name.is_empty() && phone.is_empty() {
        return Ok(String::new());
    }
    let now = now_rfc3339();
    if let Some(id) = find_id(conn, name, phone)? {
        conn.execute(
            "UPDATE customers SET name = CASE WHEN ?2 <> '' THEN ?2 ELSE name END,
                total_spent = total_spent + ?3, visit_count = visit_count + 1, updated_at = ?4
              WHERE id = ?1",
            params![id, name, total_amount, now],
        )?;
        return Ok(id);
    }
    let id = new_id();
    conn.execute(
        "INSERT INTO customers (id, name, phone, due_balance, total_spent, visit_count, is_deleted, created_at, updated_at, sync_status)
         VALUES (?1, ?2, ?3, 0, ?4, 1, 0, ?5, ?5, 'synced')",
        params![id, if name.is_empty() { phone } else { name }, phone, total_amount, now],
    )?;
    Ok(id)
}

pub fn get_customer(conn: &Connection, id: &str) -> AppResult<CustomerLedger> {
    let mut c = conn
        .query_row(&format!("SELECT {COLS} FROM customers WHERE id = ?1 AND is_deleted = 0"), [id], from_row)
        .optional()?
        .ok_or_else(|| AppError::not_found("Customer not found"))?;
    c.due_balance = khata::due_for(conn, &customer_key(&c.name, &c.phone))?;
    Ok(c)
}

pub fn list_customers(conn: &Connection) -> AppResult<Vec<CustomerLedger>> {
    let mut stmt = conn.prepare(&format!("SELECT {COLS} FROM customers WHERE is_deleted = 0"))?;
    let mut rows: Vec<CustomerLedger> = stmt.query_map([], from_row)?.collect::<Result<_, _>>()?;
    let mut by_key: HashMap<String, usize> =
        rows.iter().enumerate().map(|(i, c)| (customer_key(&c.name, &c.phone), i)).collect();
    for s in khata::list_summaries(conn)? {
        match by_key.get(&s.customer_key) {
            Some(&i) => rows[i].due_balance = s.due_balance,
            None => {
                by_key.insert(s.customer_key.clone(), rows.len());
                rows.push(CustomerLedger {
                    id: format!("khata:{}", s.customer_key),
                    name: s.customer_name,
                    phone: s.customer_phone,
                    email: String::new(),
                    address: String::new(),
                    notes: String::new(),
                    due_balance: s.due_balance,
                    total_spent: 0.0,
                    visit_count: 0,
                    created_at: s.last_transaction_date.clone(),
                    updated_at: s.last_transaction_date,
                });
            }
        }
    }
    rows.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(rows)
}

pub fn upsert_customer(conn: &Connection, input: &CustomerInput) -> AppResult<CustomerLedger> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(AppError::validation("Customer name is required"));
    }
    let now = now_rfc3339();
    let id = input
        .id
        .clone()
        .filter(|s| !s.trim().is_empty() && !s.starts_with("khata:"))
        .unwrap_or_else(new_id);
    let previous: Option<(String, String)> = conn
        .query_row("SELECT name, phone FROM customers WHERE id = ?1", [&id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    match &previous {
        Some(_) => {
            conn.execute(
                "UPDATE customers SET name=?2, phone=?3, email=?4, address=?5, notes=?6, updated_at=?7, is_deleted=0
                 WHERE id=?1",
                params![id, name, input.phone.trim(), input.email.trim(), input.address.trim(), input.notes.trim(), now],
            )?;
        }
        None => {
            conn.execute(
                "INSERT INTO customers (id, name, phone, email, address, notes, is_deleted, created_at, updated_at, sync_status)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?7, 'synced')",
                params![id, name, input.phone.trim(), input.email.trim(), input.address.trim(), input.notes.trim(), now],
            )?;
        }
    }
    if let Some((old_name, old_phone)) = previous {
        let old_key = customer_key(&old_name, &old_phone);
        if old_key != customer_key(name, &input.phone) || old_name.trim() != name {
            khata::rename_customer(conn, &old_key, name, &input.phone)?;
        }
    }
    get_customer(conn, &id)
}

/// Payment received against the customer's khata (a `credit` entry).
pub fn receive_customer_payment(
    conn: &Connection,
    customer_name: &str,
    customer_phone: &str,
    amount: f64,
    note: &str,
) -> AppResult<SettlementResult> {
    let entry = khata::save_entry(
        conn,
        &KhataInput {
            customer_name: customer_name.into(),
            customer_phone: customer_phone.into(),
            entry_type: "credit".into(),
            amount,
            note: if note.trim().is_empty() { "Payment received".into() } else { note.trim().into() },
            ..Default::default()
        },
    )?;
    Ok(SettlementResult {
        due_after: khata::due_for(conn, &entry.customer_key)?,
        amount_applied: round2(amount),
        entry_id: entry.id,
    })
}

/// Remove a customer and their (settled) khata. Sales history is kept.
pub fn delete_customer(conn: &Connection, customer_name: &str, customer_phone: &str) -> AppResult<()> {
    let (name, phone) = (customer_name.trim(), customer_phone.trim());
    if name.is_empty() && phone.is_empty() {
        return Err(AppError::validation("Customer name or phone is required"));
    }
    let key = customer_key(name, phone);
    if khata::due_for(conn, &key)? > 0.004 {
        return Err(AppError::validation("Settle pending due before deleting this customer."));
    }
    for e in khata::list_entries(conn, &key)? {
        khata::delete_entry(conn, &e.id)?;
    }
    let now = now_rfc3339();
    if phone.is_empty() {
        conn.execute(
            "UPDATE customers SET is_deleted = 1, updated_at = ?1 WHERE LOWER(name) = LOWER(?2) AND phone = '' AND is_deleted = 0",
            params![now, name],
        )?;
    } else {
        conn.execute(
            "UPDATE customers SET is_deleted = 1, updated_at = ?1 WHERE phone = ?2 AND is_deleted = 0",
            params![now, phone],
        )?;
    }
    Ok(())
}

/// New name and/or phone across the directory, khata and past sales.
pub fn rename_customer(
    conn: &Connection,
    old_name: &str,
    old_phone: &str,
    new_name: &str,
    new_phone: &str,
) -> AppResult<()> {
    let (old_name, old_phone, new_name, new_phone) = (old_name.trim(), old_phone.trim(), new_name.trim(), new_phone.trim());
    if new_name.is_empty() && new_phone.is_empty() {
        return Err(AppError::validation("Customer name or phone is required"));
    }
    let now = now_rfc3339();
    if old_phone.is_empty() {
        conn.execute(
            "UPDATE customers SET name = ?1, phone = ?2, updated_at = ?3 WHERE LOWER(name) = LOWER(?4) AND phone = '' AND is_deleted = 0",
            params![new_name, new_phone, now, old_name],
        )?;
        conn.execute(
            "UPDATE sales_records SET customer_name = ?1, customer_phone = ?2, updated_at = ?3, sync_status = 'dirty'
              WHERE LOWER(customer_name) = LOWER(?4) AND customer_phone = ''",
            params![new_name, new_phone, now, old_name],
        )?;
    } else {
        conn.execute(
            "UPDATE customers SET name = ?1, phone = ?2, updated_at = ?3 WHERE phone = ?4 AND is_deleted = 0",
            params![new_name, new_phone, now, old_phone],
        )?;
        conn.execute(
            "UPDATE sales_records SET customer_name = ?1, customer_phone = ?2, updated_at = ?3, sync_status = 'dirty'
              WHERE customer_phone = ?4",
            params![new_name, new_phone, now, old_phone],
        )?;
    }
    khata::rename_customer(conn, &customer_key(old_name, old_phone), new_name, new_phone)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::sales::{create_sale, list_sales};
    use crate::db::Db;
    use crate::models::{CartItemInput, CheckoutInput, SalesFilter};

    fn credit_sale(name: &str, phone: &str, price: f64) -> CheckoutInput {
        CheckoutInput {
            items: vec![CartItemInput { name: "Tea".into(), quantity: 1, unit_price: price, ..Default::default() }],
            customer_name: name.into(),
            customer_phone: phone.into(),
            payment_method: "Credit / Due".into(),
            ..Default::default()
        }
    }

    #[test]
    fn credit_sales_and_payments_drive_the_due() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        create_sale(&conn, &credit_sale("Ravi", "999", 100.0)).unwrap();
        create_sale(&conn, &credit_sale("Ravi", "999", 50.0)).unwrap();
        let c = &list_customers(&conn).unwrap()[0];
        assert_eq!((c.due_balance, c.visit_count), (150.0, 2));
        let r = receive_customer_payment(&conn, "Ravi", "999", 120.0, "").unwrap();
        assert_eq!(r.due_after, 30.0);
        assert!(delete_customer(&conn, "Ravi", "999").is_err(), "due pending");
        receive_customer_payment(&conn, "Ravi", "999", 30.0, "").unwrap();
        delete_customer(&conn, "Ravi", "999").unwrap();
        assert!(list_customers(&conn).unwrap().is_empty());
        assert_eq!(list_sales(&conn, &SalesFilter::default()).unwrap().len(), 2, "history kept");
    }

    #[test]
    fn khata_only_customers_are_listed() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        khata::save_entry(
            &conn,
            &KhataInput { customer_name: "Meena".into(), entry_type: "debit".into(), amount: 40.0, ..Default::default() },
        )
        .unwrap();
        let all = list_customers(&conn).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!((all[0].id.as_str(), all[0].due_balance), ("khata:meena", 40.0));
    }

    #[test]
    fn rename_moves_sales_and_khata() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        create_sale(&conn, &credit_sale("Asha", "", 70.0)).unwrap();
        rename_customer(&conn, "Asha", "", "Asha Patel", "98100").unwrap();
        let c = &list_customers(&conn).unwrap()[0];
        assert_eq!((c.name.as_str(), c.phone.as_str(), c.due_balance), ("Asha Patel", "98100", 70.0));
        assert_eq!(list_sales(&conn, &SalesFilter::default()).unwrap()[0].customer_phone, "98100");
    }
}
