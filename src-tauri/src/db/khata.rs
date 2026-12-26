//! Khata (customer credit ledger), the same model as mobile: a `debit` when a
//! bill (or part of it) is put on credit, a `credit` when the customer pays.
//! A customer's due = Σ debit − Σ credit. Customers are keyed by phone, else
//! by their lowercased name.

use rusqlite::{params, Connection, OptionalExtension, Row};

use super::{new_id, now_rfc3339, sync};
use crate::billing::round2;
use crate::error::{AppError, AppResult};
use crate::models::{KhataEntry, KhataSummary};

pub fn customer_key(name: &str, phone: &str) -> String {
    let p = phone.trim();
    if p.is_empty() {
        name.trim().to_lowercase()
    } else {
        p.to_string()
    }
}

const COLS: &str =
    "id, customer_key, customer_name, customer_phone, type, amount, note, bill_number, date, updated_at";

fn from_row(r: &Row) -> rusqlite::Result<KhataEntry> {
    Ok(KhataEntry {
        id: r.get(0)?,
        customer_key: r.get(1)?,
        customer_name: r.get(2)?,
        customer_phone: r.get(3)?,
        entry_type: r.get(4)?,
        amount: r.get(5)?,
        note: r.get(6)?,
        bill_number: r.get(7)?,
        date: r.get(8)?,
        updated_at: r.get(9)?,
    })
}

pub fn get_entry(conn: &Connection, id: &str) -> AppResult<Option<KhataEntry>> {
    Ok(conn
        .query_row(&format!("SELECT {COLS} FROM khata_entries WHERE id = ?1 AND is_deleted = 0"), [id], from_row)
        .optional()?)
}

/// Entries of one customer, newest first.
pub fn list_entries(conn: &Connection, key: &str) -> AppResult<Vec<KhataEntry>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLS} FROM khata_entries WHERE customer_key = ?1 AND is_deleted = 0 ORDER BY date DESC, rowid DESC"
    ))?;
    let rows = stmt.query_map([key], from_row)?.collect::<Result<_, _>>()?;
    Ok(rows)
}

/// One row per customer with any khata activity, largest due first.
pub fn list_summaries(conn: &Connection) -> AppResult<Vec<KhataSummary>> {
    let mut stmt = conn.prepare(
        "SELECT customer_key,
                (SELECT k2.customer_name FROM khata_entries k2
                  WHERE k2.customer_key = k.customer_key AND k2.is_deleted = 0
                  ORDER BY k2.date DESC LIMIT 1),
                MAX(customer_phone),
                SUM(CASE WHEN type = 'debit' THEN amount ELSE 0 END),
                SUM(CASE WHEN type = 'credit' THEN amount ELSE 0 END),
                COUNT(*), MAX(date)
           FROM khata_entries k WHERE is_deleted = 0
          GROUP BY customer_key",
    )?;
    let mut rows: Vec<KhataSummary> = stmt
        .query_map([], |r| {
            let debit: f64 = r.get(3)?;
            let credit: f64 = r.get(4)?;
            Ok(KhataSummary {
                customer_key: r.get(0)?,
                customer_name: r.get(1)?,
                customer_phone: r.get(2)?,
                total_debit: round2(debit),
                total_credit: round2(credit),
                due_balance: round2(debit - credit),
                entry_count: r.get(5)?,
                last_transaction_date: r.get(6)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    rows.sort_by(|a, b| b.due_balance.partial_cmp(&a.due_balance).unwrap_or(std::cmp::Ordering::Equal));
    Ok(rows)
}

pub fn due_for(conn: &Connection, key: &str) -> AppResult<f64> {
    let due: f64 = conn.query_row(
        "SELECT COALESCE(SUM(CASE WHEN type = 'debit' THEN amount ELSE -amount END), 0)
           FROM khata_entries WHERE customer_key = ?1 AND is_deleted = 0",
        [key],
        |r| r.get(0),
    )?;
    Ok(round2(due))
}

#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct KhataInput {
    pub id: Option<String>,
    pub customer_name: String,
    pub customer_phone: String,
    /// `debit` | `credit`
    #[serde(rename = "type")]
    pub entry_type: String,
    pub amount: f64,
    pub note: String,
    pub bill_number: String,
    /// RFC 3339; empty = now.
    pub date: String,
}

/// Add or edit an entry made on this device.
pub fn save_entry(conn: &Connection, input: &KhataInput) -> AppResult<KhataEntry> {
    let name = input.customer_name.trim();
    let phone = input.customer_phone.trim();
    if name.is_empty() && phone.is_empty() {
        return Err(AppError::validation("Customer name or phone is required"));
    }
    if input.entry_type != "debit" && input.entry_type != "credit" {
        return Err(AppError::validation("Entry type must be debit or credit"));
    }
    if !input.amount.is_finite() || input.amount <= 0.0 {
        return Err(AppError::validation("Amount must be greater than zero"));
    }
    let now = now_rfc3339();
    let entry = KhataEntry {
        id: input.id.clone().filter(|s| !s.trim().is_empty()).unwrap_or_else(new_id),
        customer_key: customer_key(name, phone),
        customer_name: if name.is_empty() { phone.to_string() } else { name.to_string() },
        customer_phone: phone.to_string(),
        entry_type: input.entry_type.clone(),
        amount: round2(input.amount),
        note: input.note.trim().to_string(),
        bill_number: input.bill_number.trim().to_string(),
        date: if input.date.trim().is_empty() { now.clone() } else { input.date.trim().to_string() },
        updated_at: now,
    };
    write(conn, &entry, "dirty")?;
    Ok(entry)
}

fn write(conn: &Connection, e: &KhataEntry, status: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO khata_entries (id, customer_key, customer_name, customer_phone, type, amount, note,
            bill_number, date, updated_at, is_deleted, sync_status)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,0,?11)
         ON CONFLICT(id) DO UPDATE SET customer_key=excluded.customer_key, customer_name=excluded.customer_name,
            customer_phone=excluded.customer_phone, type=excluded.type, amount=excluded.amount, note=excluded.note,
            bill_number=excluded.bill_number, date=excluded.date, updated_at=excluded.updated_at, is_deleted=0,
            sync_status=excluded.sync_status",
        params![
            e.id, e.customer_key, e.customer_name, e.customer_phone, e.entry_type, e.amount, e.note,
            e.bill_number, e.date, e.updated_at, status
        ],
    )?;
    Ok(())
}

/// The debit that belongs to a sale (`khata_<saleId>`, like mobile). `amount`
/// 0 removes it.
pub fn set_sale_debit(
    conn: &Connection,
    sale_id: &str,
    bill_number: &str,
    customer_name: &str,
    customer_phone: &str,
    amount: f64,
    date: &str,
) -> AppResult<()> {
    let id = format!("khata_{sale_id}");
    if amount <= 0.004 {
        return delete_entry(conn, &id);
    }
    save_entry(
        conn,
        &KhataInput {
            id: Some(id),
            customer_name: customer_name.into(),
            customer_phone: customer_phone.into(),
            entry_type: "debit".into(),
            amount,
            note: format!("Bill {bill_number}"),
            bill_number: bill_number.into(),
            date: date.into(),
        },
    )?;
    Ok(())
}

pub fn delete_entry(conn: &Connection, id: &str) -> AppResult<()> {
    let existed = conn.execute("DELETE FROM khata_entries WHERE id = ?1", [id])?;
    if existed > 0 {
        sync::add_tombstone(conn, "khata", id)?;
    }
    Ok(())
}

/// Customer renamed / re-numbered: move their whole ledger to the new key.
pub fn rename_customer(conn: &Connection, old_key: &str, new_name: &str, new_phone: &str) -> AppResult<usize> {
    let key = customer_key(new_name, new_phone);
    Ok(conn.execute(
        "UPDATE khata_entries SET customer_key = ?2, customer_name = ?3, customer_phone = ?4,
            updated_at = ?5, sync_status = 'dirty'
          WHERE customer_key = ?1 AND is_deleted = 0",
        params![old_key, key, new_name.trim(), new_phone.trim(), now_rfc3339()],
    )?)
}

/// From the cloud. `false` when a local edit is still waiting to be pushed.
pub fn upsert_synced(conn: &Connection, e: &KhataEntry) -> AppResult<bool> {
    let status: Option<String> = conn
        .query_row("SELECT sync_status FROM khata_entries WHERE id = ?1", [&e.id], |r| r.get(0))
        .optional()?;
    if status.as_deref() == Some("dirty") {
        return Ok(false);
    }
    let mut entry = e.clone();
    if entry.customer_key.is_empty() {
        entry.customer_key = customer_key(&entry.customer_name, &entry.customer_phone);
    }
    if entry.updated_at.is_empty() {
        entry.updated_at = now_rfc3339();
    }
    write(conn, &entry, "synced")?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    #[test]
    fn due_is_debits_minus_credits() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let mk = |t: &str, amt: f64| KhataInput {
            customer_name: "Ravi".into(),
            customer_phone: "9876543210".into(),
            entry_type: t.into(),
            amount: amt,
            ..Default::default()
        };
        save_entry(&conn, &mk("debit", 500.0)).unwrap();
        save_entry(&conn, &mk("credit", 120.5)).unwrap();
        assert_eq!(due_for(&conn, "9876543210").unwrap(), 379.5);
        let s = list_summaries(&conn).unwrap();
        assert_eq!(s.len(), 1);
        assert_eq!((s[0].total_debit, s[0].total_credit, s[0].due_balance), (500.0, 120.5, 379.5));
        assert!(save_entry(&conn, &mk("debit", 0.0)).is_err());
    }

    #[test]
    fn sale_debit_follows_amount_and_tombstones_on_removal() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        set_sale_debit(&conn, "s1", "25121", "Asha", "", 80.0, "2026-12-25T10:00:00+05:30").unwrap();
        assert_eq!(due_for(&conn, "asha").unwrap(), 80.0);
        set_sale_debit(&conn, "s1", "25121", "Asha", "", 30.0, "2026-12-25T10:00:00+05:30").unwrap();
        assert_eq!(due_for(&conn, "asha").unwrap(), 30.0);
        set_sale_debit(&conn, "s1", "25121", "Asha", "", 0.0, "").unwrap();
        assert_eq!(due_for(&conn, "asha").unwrap(), 0.0);
        let tomb: i64 = conn
            .query_row("SELECT COUNT(*) FROM sync_tombstones WHERE entity = 'khata' AND ref = 'khata_s1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(tomb, 1);
    }
}
