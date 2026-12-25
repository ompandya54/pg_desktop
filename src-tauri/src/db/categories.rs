//! Categories and subcategories with sync queue tracking.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::{new_id, now_rfc3339, sync};
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubcategoryRecord {
    pub id: String,
    pub category_id: String,
    pub name: String,
    pub sort_order: i64,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryRecord {
    pub id: String,
    pub name: String,
    pub color_hex: String,
    pub sort_order: i64,
    pub updated_at: String,
    pub subcategories: Vec<SubcategoryRecord>,
}

pub fn list_category_records(conn: &Connection) -> AppResult<Vec<CategoryRecord>> {
    let mut cat_stmt = conn.prepare(
        "SELECT id, name, color_hex, sort_order, updated_at
         FROM categories
         WHERE is_deleted = 0
         ORDER BY sort_order ASC, name COLLATE NOCASE ASC",
    )?;
    let mut categories = cat_stmt
        .query_map([], |r| {
            Ok(CategoryRecord {
                id: r.get(0)?,
                name: r.get(1)?,
                color_hex: r.get(2)?,
                sort_order: r.get(3)?,
                updated_at: r.get(4)?,
                subcategories: vec![],
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut sub_stmt = conn.prepare(
        "SELECT id, category_id, name, sort_order, updated_at
         FROM subcategories
         WHERE is_deleted = 0
         ORDER BY sort_order ASC, name COLLATE NOCASE ASC",
    )?;
    let subs = sub_stmt
        .query_map([], |r| {
            Ok(SubcategoryRecord {
                id: r.get(0)?,
                category_id: r.get(1)?,
                name: r.get(2)?,
                sort_order: r.get(3)?,
                updated_at: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    for sub in subs {
        if let Some(cat) = categories.iter_mut().find(|c| c.id == sub.category_id) {
            cat.subcategories.push(sub);
        }
    }
    Ok(categories)
}

pub fn upsert_category(
    conn: &Connection,
    id: Option<String>,
    name: &str,
    color_hex: Option<String>,
    sort_order: Option<i64>,
) -> AppResult<CategoryRecord> {
    let clean = name.trim();
    if clean.is_empty() {
        return Err(AppError::validation("Category name is required"));
    }
    let cid = id.filter(|s| !s.trim().is_empty()).unwrap_or_else(new_id);
    let color = color_hex.unwrap_or_else(|| "#1976d2".into());
    let order = sort_order.unwrap_or(0);
    let now = now_rfc3339();

    conn.execute(
        "INSERT INTO categories (id, name, color_hex, sort_order, is_deleted, updated_at, sync_status)
         VALUES (?1, ?2, ?3, ?4, 0, ?5, 'dirty')
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           color_hex = excluded.color_hex,
           sort_order = excluded.sort_order,
           is_deleted = 0,
           updated_at = excluded.updated_at,
           sync_status = 'dirty'",
        params![cid, clean, color, order, now],
    )?;

    let rec = list_category_records(conn)?
        .into_iter()
        .find(|c| c.id == cid)
        .ok_or_else(|| AppError::not_found("Category not found"))?;
    sync::enqueue_sync(conn, "category", &cid, "upsert", &serde_json::to_string(&rec)?)?;
    Ok(rec)
}

pub fn delete_category(conn: &Connection, id: &str) -> AppResult<()> {
    let now = now_rfc3339();
    conn.execute(
        "UPDATE categories SET is_deleted = 1, updated_at = ?1, sync_status = 'deleted' WHERE id = ?2",
        params![now, id],
    )?;
    sync::enqueue_sync(conn, "category", id, "delete", "")?;
    Ok(())
}

fn enqueue_parent_category(conn: &Connection, category_id: &str, now: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE categories SET updated_at = ?1, sync_status = 'dirty' WHERE id = ?2",
        params![now, category_id],
    )?;
    if let Some(rec) = list_category_records(conn)?.into_iter().find(|c| c.id == category_id) {
        sync::enqueue_sync(conn, "category", category_id, "upsert", &serde_json::to_string(&rec)?)?;
    }
    Ok(())
}

pub fn upsert_subcategory(
    conn: &Connection,
    id: Option<String>,
    category_id: &str,
    name: &str,
    sort_order: Option<i64>,
) -> AppResult<SubcategoryRecord> {
    let clean = name.trim();
    if clean.is_empty() {
        return Err(AppError::validation("Subcategory name is required"));
    }
    let sid = id.filter(|s| !s.trim().is_empty()).unwrap_or_else(new_id);
    let order = sort_order.unwrap_or(0);
    let now = now_rfc3339();

    conn.execute(
        "INSERT INTO subcategories (id, category_id, name, sort_order, is_deleted, updated_at, sync_status)
         VALUES (?1, ?2, ?3, ?4, 0, ?5, 'dirty')
         ON CONFLICT(id) DO UPDATE SET
           category_id = excluded.category_id,
           name = excluded.name,
           sort_order = excluded.sort_order,
           is_deleted = 0,
           updated_at = excluded.updated_at,
           sync_status = 'dirty'",
        params![sid, category_id, clean, order, now],
    )?;

    enqueue_parent_category(conn, category_id, &now)?;

    Ok(SubcategoryRecord {
        id: sid,
        category_id: category_id.to_string(),
        name: clean.to_string(),
        sort_order: order,
        updated_at: now,
    })
}

pub fn delete_subcategory(conn: &Connection, id: &str) -> AppResult<()> {
    let now = now_rfc3339();
    let category_id: Option<String> = conn
        .query_row("SELECT category_id FROM subcategories WHERE id = ?1", [id], |r| r.get(0))
        .optional()?;
    conn.execute(
        "UPDATE subcategories SET is_deleted = 1, updated_at = ?1, sync_status = 'deleted' WHERE id = ?2",
        params![now, id],
    )?;
    if let Some(cid) = category_id {
        enqueue_parent_category(conn, &cid, &now)?;
    }
    Ok(())
}
