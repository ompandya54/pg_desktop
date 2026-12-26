//! Parked bills (mobile `HeldOrder`); `bill` is the mobile `Bill` map.

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde_json::Value;

use super::{new_id, now_rfc3339, sync};
use crate::error::{AppError, AppResult};
use crate::models::HeldOrder;

const COLS: &str = "id, tag, note, bill_json, item_count, estimated_total, created_at, updated_at";

fn from_row(r: &Row) -> rusqlite::Result<HeldOrder> {
    let bill: String = r.get(3)?;
    Ok(HeldOrder {
        id: r.get(0)?,
        tag: r.get(1)?,
        note: r.get(2)?,
        bill: serde_json::from_str(&bill).unwrap_or(Value::Null),
        item_count: r.get(4)?,
        estimated_total: r.get(5)?,
        created_at: r.get(6)?,
        updated_at: r.get(7)?,
    })
}

pub fn get_held(conn: &Connection, id: &str) -> AppResult<Option<HeldOrder>> {
    Ok(conn
        .query_row(&format!("SELECT {COLS} FROM held_orders WHERE id = ?1 AND is_deleted = 0"), [id], from_row)
        .optional()?)
}

pub fn list_held(conn: &Connection) -> AppResult<Vec<HeldOrder>> {
    let mut stmt = conn.prepare(&format!("SELECT {COLS} FROM held_orders WHERE is_deleted = 0 ORDER BY created_at DESC"))?;
    let rows = stmt.query_map([], from_row)?.collect::<Result<_, _>>()?;
    Ok(rows)
}

fn write(conn: &Connection, h: &HeldOrder, status: &str) -> AppResult<()> {
    conn.execute(
        &format!(
            "INSERT INTO held_orders ({COLS}, is_deleted, sync_status) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,0,?9)
             ON CONFLICT(id) DO UPDATE SET tag=excluded.tag, note=excluded.note, bill_json=excluded.bill_json,
               item_count=excluded.item_count, estimated_total=excluded.estimated_total,
               created_at=excluded.created_at, updated_at=excluded.updated_at, is_deleted=0,
               sync_status=excluded.sync_status"
        ),
        params![h.id, h.tag, h.note, serde_json::to_string(&h.bill)?, h.item_count, h.estimated_total, h.created_at, h.updated_at, status],
    )?;
    Ok(())
}

pub fn hold_order(conn: &Connection, order: &HeldOrder) -> AppResult<HeldOrder> {
    let mut h = order.clone();
    h.tag = h.tag.trim().to_string();
    if h.tag.is_empty() {
        return Err(AppError::validation("Give the held order a name (e.g. Table 3 or the customer)."));
    }
    if !h.bill.is_object() {
        return Err(AppError::validation("Nothing to hold: the bill is empty."));
    }
    let now = now_rfc3339();
    if h.id.trim().is_empty() {
        h.id = new_id();
    }
    if h.created_at.is_empty() {
        h.created_at = now.clone();
    }
    h.updated_at = now;
    write(conn, &h, "dirty")?;
    Ok(h)
}

/// Resumed or discarded.
pub fn remove_held(conn: &Connection, id: &str) -> AppResult<()> {
    if conn.execute("DELETE FROM held_orders WHERE id = ?1", [id])? > 0 {
        sync::add_tombstone(conn, "heldOrder", id)?;
    }
    Ok(())
}

/// From the cloud. `false` when a local edit is still waiting to be pushed.
pub fn upsert_synced(conn: &Connection, h: &HeldOrder) -> AppResult<bool> {
    let status: Option<String> = conn
        .query_row("SELECT sync_status FROM held_orders WHERE id = ?1", [&h.id], |r| r.get(0))
        .optional()?;
    if status.as_deref() == Some("dirty") {
        return Ok(false);
    }
    let mut h = h.clone();
    let now = now_rfc3339();
    if h.created_at.is_empty() {
        h.created_at = now.clone();
    }
    if h.updated_at.is_empty() {
        h.updated_at = now;
    }
    write(conn, &h, "synced")?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;
    use serde_json::json;

    #[test]
    fn hold_list_and_resume() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        assert!(hold_order(&conn, &HeldOrder { tag: "".into(), bill: json!({}), ..Default::default() }).is_err());
        let h = hold_order(&conn, &HeldOrder { tag: "Rahul".into(), bill: json!({ "billNumber": "25123" }), item_count: 2.0, ..Default::default() }).unwrap();
        assert_eq!(list_held(&conn).unwrap(), vec![h.clone()]);
        remove_held(&conn, &h.id).unwrap();
        assert!(list_held(&conn).unwrap().is_empty());
    }
}
