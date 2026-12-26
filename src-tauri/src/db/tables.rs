//! Dining tables (mobile `DiningTable`). The running bill is the mobile
//! `Bill` map stored verbatim, so a table opened on the phone can be settled
//! here and the other way round.

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde_json::{Map, Value};

use super::{new_id, now_rfc3339, sync};
use crate::error::{AppError, AppResult};
use crate::models::DiningTable;

const COLS: &str = "id, name, section, seats, sort_order, status, active_bill_json, printed_kot_json, \
    kot_count, occupied_at, note, updated_at";

fn from_row(r: &Row) -> rusqlite::Result<DiningTable> {
    let bill: Option<String> = r.get(6)?;
    let kot: String = r.get(7)?;
    let active_bill = bill.and_then(|b| serde_json::from_str::<Value>(&b).ok()).filter(|v| !v.is_null());
    Ok(DiningTable {
        id: r.get(0)?,
        name: r.get(1)?,
        section: r.get(2)?,
        seats: r.get(3)?,
        sort_order: r.get(4)?,
        status: if active_bill.is_none() { "available".into() } else { r.get(5)? },
        active_bill,
        printed_kot_quantities: serde_json::from_str::<Map<String, Value>>(&kot).unwrap_or_default(),
        kot_count: r.get(8)?,
        occupied_at: r.get(9)?,
        note: r.get(10)?,
        updated_at: r.get(11)?,
    })
}

pub fn get_table(conn: &Connection, id: &str) -> AppResult<Option<DiningTable>> {
    Ok(conn
        .query_row(&format!("SELECT {COLS} FROM dining_tables WHERE id = ?1 AND is_deleted = 0"), [id], from_row)
        .optional()?)
}

pub fn list_tables(conn: &Connection) -> AppResult<Vec<DiningTable>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLS} FROM dining_tables WHERE is_deleted = 0 ORDER BY sort_order, name COLLATE NOCASE"
    ))?;
    let rows = stmt.query_map([], from_row)?.collect::<Result<_, _>>()?;
    Ok(rows)
}

fn normalize(t: &DiningTable) -> AppResult<DiningTable> {
    let mut t = t.clone();
    t.name = t.name.trim().to_string();
    if t.name.is_empty() {
        return Err(AppError::validation("Table name is required"));
    }
    if t.section.trim().is_empty() {
        t.section = "Main Hall".into();
    }
    t.seats = t.seats.clamp(1, 99);
    if t.active_bill.as_ref().is_some_and(Value::is_null) {
        t.active_bill = None;
    }
    if t.active_bill.is_none() {
        t.status = "available".into();
        t.printed_kot_quantities.clear();
        t.kot_count = 0;
        t.occupied_at = None;
    } else if t.status != "billPrinted" {
        t.status = "occupied".into();
    }
    Ok(t)
}

fn write(conn: &Connection, t: &DiningTable, status: &str) -> AppResult<()> {
    let bill = t.active_bill.as_ref().map(serde_json::to_string).transpose()?;
    conn.execute(
        &format!(
            "INSERT INTO dining_tables ({COLS}, is_deleted, sync_status) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,0,?13)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name, section=excluded.section, seats=excluded.seats,
               sort_order=excluded.sort_order, status=excluded.status, active_bill_json=excluded.active_bill_json,
               printed_kot_json=excluded.printed_kot_json, kot_count=excluded.kot_count,
               occupied_at=excluded.occupied_at, note=excluded.note, updated_at=excluded.updated_at,
               is_deleted=0, sync_status=excluded.sync_status"
        ),
        params![
            t.id, t.name, t.section, t.seats, t.sort_order, t.status, bill,
            serde_json::to_string(&t.printed_kot_quantities)?, t.kot_count, t.occupied_at, t.note, t.updated_at, status
        ],
    )?;
    Ok(())
}

/// Create or update a table (layout edits, running bill, KOT counts, clearing).
pub fn save_table(conn: &Connection, table: &DiningTable) -> AppResult<DiningTable> {
    let mut t = normalize(table)?;
    if t.id.trim().is_empty() {
        t.id = new_id();
        let max: Option<i64> = conn.query_row("SELECT MAX(sort_order) FROM dining_tables WHERE is_deleted = 0", [], |r| r.get(0))?;
        t.sort_order = max.map_or(0, |m| m + 1);
    }
    if t.active_bill.is_some() && t.occupied_at.is_none() {
        t.occupied_at = Some(now_rfc3339());
    }
    t.updated_at = now_rfc3339();
    write(conn, &t, "dirty")?;
    Ok(t)
}

pub fn delete_table(conn: &Connection, id: &str) -> AppResult<()> {
    if let Some(t) = get_table(conn, id)? {
        if t.active_bill.is_some() {
            return Err(AppError::validation(format!("{} has an open bill. Settle or clear it first.", t.name)));
        }
    }
    if conn.execute("DELETE FROM dining_tables WHERE id = ?1", [id])? > 0 {
        sync::add_tombstone(conn, "table", id)?;
    }
    Ok(())
}

/// Save the new order of tables (ids in display order).
pub fn reorder_tables(conn: &Connection, ids: &[String]) -> AppResult<()> {
    let now = now_rfc3339();
    for (i, id) in ids.iter().enumerate() {
        conn.execute(
            "UPDATE dining_tables SET sort_order = ?2, updated_at = ?3, sync_status = 'dirty'
              WHERE id = ?1 AND sort_order <> ?2",
            params![id, i as i64, now],
        )?;
    }
    Ok(())
}

/// From the cloud. `false` when a local edit is still waiting to be pushed.
pub fn upsert_synced(conn: &Connection, t: &DiningTable) -> AppResult<bool> {
    let status: Option<String> = conn
        .query_row("SELECT sync_status FROM dining_tables WHERE id = ?1", [&t.id], |r| r.get(0))
        .optional()?;
    if status.as_deref() == Some("dirty") {
        return Ok(false);
    }
    let mut t = normalize(t)?;
    if t.updated_at.is_empty() {
        t.updated_at = now_rfc3339();
    }
    write(conn, &t, "synced")?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;
    use serde_json::json;

    #[test]
    fn open_bill_round_trips_and_blocks_delete() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let t = save_table(&conn, &DiningTable { name: "T1".into(), seats: 4, ..Default::default() }).unwrap();
        assert_eq!(t.status, "available");
        let bill = json!({ "billNumber": "25121", "items": [{ "name": "Dosa", "quantity": 2, "price": 80, "taxRate": 0.05 }] });
        let mut open = t.clone();
        open.active_bill = Some(bill.clone());
        open.printed_kot_quantities.insert("Dosa::".into(), json!(2));
        open.kot_count = 1;
        let saved = save_table(&conn, &open).unwrap();
        assert_eq!(saved.status, "occupied");
        assert!(saved.occupied_at.is_some());
        let back = get_table(&conn, &t.id).unwrap().unwrap();
        assert_eq!(back.active_bill, Some(bill), "mobile bill map stored verbatim");
        assert!(delete_table(&conn, &t.id).is_err());

        let mut cleared = back;
        cleared.active_bill = None;
        let c = save_table(&conn, &cleared).unwrap();
        assert!((c.status.as_str(), c.kot_count, c.printed_kot_quantities.len()) == ("available", 0, 0));
        delete_table(&conn, &t.id).unwrap();
        assert!(list_tables(&conn).unwrap().is_empty());
    }
}
