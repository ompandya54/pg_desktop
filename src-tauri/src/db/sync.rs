//! Offline sync queue & batch app_settings helpers.

use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{new_id, now_rfc3339};
use crate::error::AppResult;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncQueueItem {
    pub id: String,
    pub entity_type: String,
    pub entity_id: String,
    pub action: String,
    pub payload_json: String,
    pub retry_count: i64,
    pub created_at: String,
}

/// Insert or replace a dirty record in `sync_queue` (coalesces repeated edits
/// to the same `(entity_type, entity_id)` so Firebase writes stay minimal).
pub fn enqueue_sync(
    conn: &Connection,
    entity_type: &str,
    entity_id: &str,
    action: &str,
    payload_json: &str,
) -> AppResult<()> {
    let id = new_id();
    let now = now_rfc3339();
    conn.execute(
        "INSERT INTO sync_queue (id, entity_type, entity_id, action, payload_json, retry_count, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)
         ON CONFLICT(entity_type, entity_id) DO UPDATE SET
           action = excluded.action,
           payload_json = excluded.payload_json,
           created_at = excluded.created_at",
        params![id, entity_type, entity_id, action, payload_json, now],
    )?;
    Ok(())
}

/// Backfill any rows marked `sync_status = 'dirty'` (for example, pre-v2 data
/// or seeded demo data) that are not yet present in `sync_queue`.
pub fn enqueue_missing_dirty(conn: &Connection) -> AppResult<()> {
    // Products
    {
        let mut stmt = conn.prepare(
            "SELECT p.id FROM products p
             WHERE p.sync_status = 'dirty' AND p.is_deleted = 0
               AND NOT EXISTS (SELECT 1 FROM sync_queue q WHERE q.entity_type = 'product' AND q.entity_id = p.id)",
        )?;
        let ids: Vec<String> = stmt.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
        for id in ids {
            if let Ok(p) = super::products::get_product(conn, &id) {
                enqueue_sync(conn, "product", &id, "upsert", &serde_json::to_string(&p)?)?;
            }
        }
    }
    // Customers
    {
        let mut stmt = conn.prepare(
            "SELECT c.id FROM customers c
             WHERE c.sync_status = 'dirty' AND c.is_deleted = 0
               AND NOT EXISTS (SELECT 1 FROM sync_queue q WHERE q.entity_type = 'customer' AND q.entity_id = c.id)",
        )?;
        let ids: Vec<String> = stmt.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
        for id in ids {
            if let Ok(c) = super::customers::get_customer(conn, &id) {
                enqueue_sync(conn, "customer", &id, "upsert", &serde_json::to_string(&c)?)?;
            }
        }
    }
    // Sales
    {
        let mut stmt = conn.prepare(
            "SELECT s.id FROM sales_records s
             WHERE s.sync_status = 'dirty'
               AND NOT EXISTS (SELECT 1 FROM sync_queue q WHERE q.entity_type = 'sale' AND q.entity_id = s.id)",
        )?;
        let ids: Vec<String> = stmt.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
        for id in ids {
            if let Ok(s) = super::sales::get_sale(conn, &id) {
                enqueue_sync(conn, "sale", &id, "upsert", &serde_json::to_string(&s)?)?;
            }
        }
    }
    // Categories
    {
        let cats = super::categories::list_category_records(conn)?;
        for c in cats {
            let dirty: bool = conn
                .query_row(
                    "SELECT sync_status = 'dirty' AND NOT EXISTS (
                        SELECT 1 FROM sync_queue q WHERE q.entity_type = 'category' AND q.entity_id = ?1
                     ) FROM categories WHERE id = ?1",
                    [&c.id],
                    |r| r.get(0),
                )
                .unwrap_or(false);
            if dirty {
                enqueue_sync(conn, "category", &c.id, "upsert", &serde_json::to_string(&c)?)?;
            }
        }
    }
    // Stock Movements
    {
        let mut stmt = conn.prepare(
            "SELECT m.id, m.product_id, m.variant_id, m.change_qty, m.previous_stock, m.new_stock,
                    m.reason, m.reference_id, m.note, m.created_at
             FROM stock_movements m
             WHERE m.sync_status = 'dirty'
               AND NOT EXISTS (SELECT 1 FROM sync_queue q WHERE q.entity_type = 'stock_movement' AND q.entity_id = m.id)",
        )?;
        let rows: Vec<crate::models::StockMovement> = stmt
            .query_map([], |r| {
                Ok(crate::models::StockMovement {
                    id: r.get(0)?,
                    product_id: r.get(1)?,
                    variant_id: r.get(2)?,
                    change_qty: r.get(3)?,
                    previous_stock: r.get(4)?,
                    new_stock: r.get(5)?,
                    reason: r.get(6)?,
                    reference_id: r.get(7)?,
                    note: r.get(8)?,
                    created_at: r.get(9)?,
                })
            })?
            .collect::<Result<_, _>>()?;
        for m in rows {
            enqueue_sync(conn, "stock_movement", &m.id, "upsert", &serde_json::to_string(&m)?)?;
        }
    }
    // Shop Profile
    {
        let shop_dirty: Option<String> = conn
            .query_row(
                "SELECT data_json FROM shop_profile
                 WHERE id = 1 AND sync_status = 'dirty'
                   AND NOT EXISTS (SELECT 1 FROM sync_queue q WHERE q.entity_type = 'shop' AND q.entity_id = 'shop')",
                [],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(json) = shop_dirty {
            enqueue_sync(conn, "shop", "shop", "upsert", &json)?;
        }
    }
    Ok(())
}

pub fn list_sync_queue(conn: &Connection, limit: i64) -> AppResult<Vec<SyncQueueItem>> {
    enqueue_missing_dirty(conn)?;
    let mut stmt = conn.prepare(
        "SELECT id, entity_type, entity_id, action, payload_json, retry_count, created_at
         FROM sync_queue
         ORDER BY created_at ASC
         LIMIT ?1",
    )?;
    let rows = stmt
        .query_map([limit], |r| {
            Ok(SyncQueueItem {
                id: r.get(0)?,
                entity_type: r.get(1)?,
                entity_id: r.get(2)?,
                action: r.get(3)?,
                payload_json: r.get(4)?,
                retry_count: r.get(5)?,
                created_at: r.get(6)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn count_pending_sync(conn: &Connection) -> AppResult<i64> {
    enqueue_missing_dirty(conn)?;
    Ok(conn.query_row("SELECT COUNT(*) FROM sync_queue", [], |r| r.get(0))?)
}

pub fn mark_all_dirty(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "UPDATE products SET sync_status = 'dirty' WHERE is_deleted = 0;
         UPDATE customers SET sync_status = 'dirty' WHERE is_deleted = 0;
         UPDATE sales_records SET sync_status = 'dirty';
         UPDATE categories SET sync_status = 'dirty' WHERE is_deleted = 0;
         UPDATE stock_movements SET sync_status = 'dirty';
         UPDATE shop_profile SET sync_status = 'dirty' WHERE id = 1;
         DELETE FROM app_settings WHERE key = 'last_sync_at';",
    )?;
    Ok(())
}

pub fn mark_queue_items_synced(conn: &Connection, ids: &[String]) -> AppResult<()> {
    for id in ids {
        let meta: Option<(String, String)> = conn
            .query_row(
                "SELECT entity_type, entity_id FROM sync_queue WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        if let Some((entity_type, entity_id)) = meta {
            match entity_type.as_str() {
                "product" => {
                    conn.execute("UPDATE products SET sync_status = 'synced' WHERE id = ?1", [&entity_id])?;
                }
                "customer" => {
                    conn.execute("UPDATE customers SET sync_status = 'synced' WHERE id = ?1", [&entity_id])?;
                }
                "sale" => {
                    conn.execute("UPDATE sales_records SET sync_status = 'synced' WHERE id = ?1", [&entity_id])?;
                }
                "category" => {
                    conn.execute("UPDATE categories SET sync_status = 'synced' WHERE id = ?1", [&entity_id])?;
                }
                "shop" => {
                    conn.execute("UPDATE shop_profile SET sync_status = 'synced' WHERE id = 1", [])?;
                }
                "stock_movement" => {
                    conn.execute("UPDATE stock_movements SET sync_status = 'synced' WHERE id = ?1", [&entity_id])?;
                }
                _ => {}
            }
        }
        conn.execute("DELETE FROM sync_queue WHERE id = ?1", [id])?;
    }
    Ok(())
}

pub fn increment_queue_retry(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE sync_queue SET retry_count = retry_count + 1 WHERE id = ?1",
        [id],
    )?;
    Ok(())
}

pub fn get_settings_batch(conn: &Connection, keys: &[String]) -> AppResult<HashMap<String, String>> {
    let mut out = HashMap::new();
    let mut stmt = conn.prepare("SELECT value FROM app_settings WHERE key = ?1")?;
    for key in keys {
        if let Ok(val) = stmt.query_row([key], |r| r.get::<_, String>(0)) {
            out.insert(key.clone(), val);
        }
    }
    Ok(out)
}

pub fn set_settings_batch(conn: &Connection, entries: &HashMap<String, String>) -> AppResult<()> {
    let mut stmt = conn.prepare(
        "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )?;
    for (k, v) in entries {
        stmt.execute(params![k, v])?;
    }
    Ok(())
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SyncPullPayload {
    pub products: Vec<Value>,
    pub customers: Vec<Value>,
    pub sales: Vec<Value>,
    pub categories: Vec<Value>,
    pub stock_movements: Vec<Value>,
    pub shop: Option<Value>,
}

fn str_field(v: &Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string()
}

fn f64_field(v: &Value, key: &str) -> f64 {
    v.get(key).and_then(|x| x.as_f64()).unwrap_or(0.0)
}

fn bool_field(v: &Value, key: &str, default: bool) -> bool {
    v.get(key).and_then(|x| x.as_bool()).unwrap_or(default)
}

fn should_apply_remote(local_updated_at: Option<String>, remote_updated_at: &str) -> bool {
    match local_updated_at {
        None => true,
        Some(local) if local.is_empty() => true,
        Some(local) => remote_updated_at >= local.as_str(),
    }
}

/// Merge pulled Firestore records into local SQLite using Last-Write-Wins (`updatedAt`)
/// without re-enqueueing them into `sync_queue`.
pub fn apply_sync_pull(conn: &Connection, payload: &SyncPullPayload) -> AppResult<usize> {
    let mut applied = 0usize;

    // 1) Products (+ variants)
    for p in &payload.products {
        let id = str_field(p, "id");
        if id.is_empty() {
            continue;
        }
        let remote_updated = str_field(p, "updatedAt");
        let local_updated: Option<String> = conn
            .query_row("SELECT updated_at FROM products WHERE id = ?1", [&id], |r| r.get(0))
            .optional()?;
        if !should_apply_remote(local_updated, &remote_updated) {
            continue;
        }
        if bool_field(p, "isDeleted", false) {
            conn.execute(
                "UPDATE products SET is_deleted = 1, is_active = 0, updated_at = ?2, sync_status = 'synced' WHERE id = ?1",
                params![id, remote_updated],
            )?;
            applied += 1;
            continue;
        }
        let created_at = {
            let c = str_field(p, "createdAt");
            if c.is_empty() { remote_updated.clone() } else { c }
        };
        conn.execute(
            "INSERT INTO products (id, name, sku, barcode, price, cost_price, category, sub_category,
                unit, image_path, image_base64, track_inventory, stock_qty, low_stock_threshold,
                is_active, is_deleted, created_at, updated_at, sync_status)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,0,?16,?17,'synced')
             ON CONFLICT(id) DO UPDATE SET
                name = excluded.name, sku = excluded.sku, barcode = excluded.barcode,
                price = excluded.price, cost_price = excluded.cost_price,
                category = excluded.category, sub_category = excluded.sub_category,
                unit = excluded.unit, image_base64 = excluded.image_base64,
                track_inventory = excluded.track_inventory, stock_qty = excluded.stock_qty,
                low_stock_threshold = excluded.low_stock_threshold,
                is_active = excluded.is_active, is_deleted = 0,
                updated_at = excluded.updated_at, sync_status = 'synced'",
            params![
                id,
                str_field(p, "name"),
                str_field(p, "sku"),
                str_field(p, "barcode"),
                f64_field(p, "price"),
                f64_field(p, "costPrice"),
                {
                    let c = str_field(p, "category");
                    if c.is_empty() { "General".into() } else { c }
                },
                str_field(p, "subCategory"),
                {
                    let u = str_field(p, "unit");
                    if u.is_empty() { "item".into() } else { u }
                },
                str_field(p, "imagePath"),
                str_field(p, "imageBase64"),
                bool_field(p, "trackInventory", false),
                f64_field(p, "stockQty"),
                f64_field(p, "lowStockThreshold"),
                bool_field(p, "isActive", true),
                created_at,
                remote_updated,
            ],
        )?;
        if let Some(variants) = p.get("variants").and_then(|v| v.as_array()) {
            conn.execute("DELETE FROM product_variants WHERE product_id = ?1", [&id])?;
            for (idx, var) in variants.iter().enumerate() {
                let vid = str_field(var, "id");
                if vid.is_empty() {
                    continue;
                }
                conn.execute(
                    "INSERT INTO product_variants (id, product_id, name, sku, barcode, price, cost_price, stock_qty, low_stock_threshold, sort_order)
                     VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
                    params![
                        vid,
                        id,
                        str_field(var, "name"),
                        str_field(var, "sku"),
                        str_field(var, "barcode"),
                        f64_field(var, "price"),
                        f64_field(var, "costPrice"),
                        f64_field(var, "stockQty"),
                        f64_field(var, "lowStockThreshold"),
                        idx as i64,
                    ],
                )?;
            }
        }
        applied += 1;
    }

    // 2) Customers
    for c in &payload.customers {
        let id = str_field(c, "id");
        if id.is_empty() {
            continue;
        }
        let remote_updated = str_field(c, "updatedAt");
        let local_updated: Option<String> = conn
            .query_row("SELECT updated_at FROM customers WHERE id = ?1", [&id], |r| r.get(0))
            .optional()?;
        if !should_apply_remote(local_updated, &remote_updated) {
            continue;
        }
        let created_at = {
            let ca = str_field(c, "createdAt");
            if ca.is_empty() { remote_updated.clone() } else { ca }
        };
        conn.execute(
            "INSERT INTO customers (id, name, phone, email, address, notes, due_balance, total_spent, visit_count, is_deleted, created_at, updated_at, sync_status)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,'synced')
             ON CONFLICT(id) DO UPDATE SET
                name = excluded.name, phone = excluded.phone, email = excluded.email,
                address = excluded.address, notes = excluded.notes,
                due_balance = excluded.due_balance, total_spent = excluded.total_spent,
                visit_count = excluded.visit_count, is_deleted = excluded.is_deleted,
                updated_at = excluded.updated_at, sync_status = 'synced'",
            params![
                id,
                str_field(c, "name"),
                str_field(c, "phone"),
                str_field(c, "email"),
                str_field(c, "address"),
                str_field(c, "notes"),
                f64_field(c, "dueBalance"),
                f64_field(c, "totalSpent"),
                c.get("visitCount").and_then(|x| x.as_i64()).unwrap_or(0),
                if bool_field(c, "isDeleted", false) { 1 } else { 0 },
                created_at,
                remote_updated,
            ],
        )?;
        applied += 1;
    }

    // 3) Sales records
    for s in &payload.sales {
        let id = str_field(s, "id");
        if id.is_empty() {
            continue;
        }
        let remote_updated = {
            let u = str_field(s, "updatedAt");
            if u.is_empty() { str_field(s, "createdAt") } else { u }
        };
        let local_updated: Option<String> = conn
            .query_row("SELECT updated_at FROM sales_records WHERE id = ?1", [&id], |r| r.get(0))
            .optional()?;
        if !should_apply_remote(local_updated, &remote_updated) {
            continue;
        }
        let items_json = s.get("items").map(|v| v.to_string()).unwrap_or_else(|| "[]".into());
        let shop_json = s.get("shop").map(|v| v.to_string()).unwrap_or_else(|| "{}".into());
        conn.execute(
            "INSERT INTO sales_records (id, bill_number, bill_date, created_at, customer_name, customer_phone,
                subtotal, discount_amount, tax_rate, tax_label, tax_inclusive, tax_amount, total_amount,
                paid_amount, customer_id, payment_method, items_json, shop_json, sync_status, updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,'synced',?19)
             ON CONFLICT(id) DO UPDATE SET
                customer_name = excluded.customer_name,
                customer_phone = excluded.customer_phone,
                customer_id = excluded.customer_id,
                paid_amount = excluded.paid_amount,
                payment_method = excluded.payment_method,
                updated_at = excluded.updated_at,
                sync_status = 'synced'",
            params![
                id,
                str_field(s, "billNumber"),
                str_field(s, "billDate"),
                str_field(s, "createdAt"),
                str_field(s, "customerName"),
                str_field(s, "customerPhone"),
                f64_field(s, "subtotal"),
                f64_field(s, "discountAmount"),
                f64_field(s, "taxRate"),
                {
                    let tl = str_field(s, "taxLabel");
                    if tl.is_empty() { "Tax".into() } else { tl }
                },
                bool_field(s, "taxInclusive", false),
                f64_field(s, "taxAmount"),
                f64_field(s, "totalAmount"),
                f64_field(s, "paidAmount"),
                str_field(s, "customerId"),
                {
                    let pm = str_field(s, "paymentMethod");
                    if pm.is_empty() { "cash".into() } else { pm }
                },
                items_json,
                shop_json,
                remote_updated,
            ],
        )?;
        applied += 1;
    }

    // 4) Categories (+ subcategories)
    for cat in &payload.categories {
        let id = str_field(cat, "id");
        if id.is_empty() {
            continue;
        }
        let remote_updated = str_field(cat, "updatedAt");
        let local_updated: Option<String> = conn
            .query_row("SELECT updated_at FROM categories WHERE id = ?1", [&id], |r| r.get(0))
            .optional()?;
        if !should_apply_remote(local_updated, &remote_updated) {
            continue;
        }
        let is_deleted = if bool_field(cat, "isDeleted", false) { 1 } else { 0 };
        conn.execute(
            "INSERT INTO categories (id, name, color_hex, sort_order, is_deleted, updated_at, sync_status)
             VALUES (?1,?2,?3,?4,?5,?6,'synced')
             ON CONFLICT(id) DO UPDATE SET
                name = excluded.name, color_hex = excluded.color_hex, sort_order = excluded.sort_order,
                is_deleted = excluded.is_deleted, updated_at = excluded.updated_at, sync_status = 'synced'",
            params![
                id,
                str_field(cat, "name"),
                {
                    let ch = str_field(cat, "colorHex");
                    if ch.is_empty() { "#1976d2".into() } else { ch }
                },
                cat.get("sortOrder").and_then(|x| x.as_i64()).unwrap_or(0),
                is_deleted,
                remote_updated,
            ],
        )?;
        if let Some(subs) = cat.get("subcategories").and_then(|v| v.as_array()) {
            let mut keep_sids: Vec<String> = Vec::new();
            for sub in subs {
                let sid = str_field(sub, "id");
                if sid.is_empty() {
                    continue;
                }
                keep_sids.push(sid.clone());
                conn.execute(
                    "INSERT INTO subcategories (id, category_id, name, sort_order, is_deleted, updated_at, sync_status)
                     VALUES (?1,?2,?3,?4,0,?5,'synced')
                     ON CONFLICT(id) DO UPDATE SET
                        name = excluded.name, sort_order = excluded.sort_order, is_deleted = 0,
                        updated_at = excluded.updated_at, sync_status = 'synced'",
                    params![
                        sid,
                        id,
                        str_field(sub, "name"),
                        sub.get("sortOrder").and_then(|x| x.as_i64()).unwrap_or(0),
                        remote_updated,
                    ],
                )?;
            }
            let mut existing_stmt = conn.prepare("SELECT id FROM subcategories WHERE category_id = ?1 AND is_deleted = 0")?;
            let existing_ids: Vec<String> = existing_stmt.query_map([&id], |r| r.get(0))?.collect::<Result<_, _>>()?;
            for old_sid in existing_ids {
                if !keep_sids.contains(&old_sid) {
                    conn.execute(
                        "UPDATE subcategories SET is_deleted = 1, updated_at = ?1, sync_status = 'synced' WHERE id = ?2",
                        params![remote_updated, old_sid],
                    )?;
                }
            }
        }
        applied += 1;
    }

    // 5) Shop Profile
    if let Some(shop_val) = &payload.shop {
        let remote_updated = str_field(shop_val, "updatedAt");
        let local_updated: Option<String> = conn
            .query_row("SELECT updated_at FROM shop_profile WHERE id = 1", [], |r| r.get(0))
            .optional()?;
        if should_apply_remote(local_updated, &remote_updated) {
            if let Ok(profile) = serde_json::from_value::<crate::models::ShopProfile>(shop_val.clone()) {
                let json = serde_json::to_string(&profile)?;
                conn.execute(
                    "INSERT INTO shop_profile (id, data_json, sync_status, updated_at, logo_base64)
                     VALUES (1, ?1, 'synced', ?2, ?3)
                     ON CONFLICT(id) DO UPDATE SET
                        data_json = excluded.data_json,
                        sync_status = 'synced',
                        updated_at = excluded.updated_at,
                        logo_base64 = excluded.logo_base64",
                    params![json, remote_updated, profile.logo_base64],
                )?;
                applied += 1;
            }
        }
    }

    // 6) Stock Movements
    for m in &payload.stock_movements {
        let id = str_field(m, "id");
        if id.is_empty() {
            continue;
        }
        let created_at = str_field(m, "createdAt");
        let updated_at = {
            let u = str_field(m, "updatedAt");
            if u.is_empty() { created_at.clone() } else { u }
        };
        let variant_id = m.get("variantId").and_then(|v| v.as_str()).map(ToString::to_string);
        conn.execute(
            "INSERT INTO stock_movements (id, product_id, variant_id, change_qty, previous_stock, new_stock,
                reason, reference_id, note, created_at, updated_at, sync_status)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,'synced')
             ON CONFLICT(id) DO NOTHING",
            params![
                id,
                str_field(m, "productId"),
                variant_id,
                f64_field(m, "changeQty"),
                f64_field(m, "previousStock"),
                f64_field(m, "newStock"),
                str_field(m, "reason"),
                str_field(m, "referenceId"),
                str_field(m, "note"),
                created_at,
                updated_at,
            ],
        )?;
        applied += 1;
    }

    Ok(applied)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    #[test]
    fn apply_sync_pull_restores_and_respects_last_write_wins() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let payload = SyncPullPayload {
            products: vec![serde_json::json!({
                "id": "p-cloud-1",
                "name": "Cloud Coffee",
                "price": 50.0,
                "category": "Beverages",
                "updatedAt": "2026-12-18T10:00:00Z"
            })],
            customers: vec![serde_json::json!({
                "id": "c-cloud-1",
                "name": "Rahul",
                "phone": "9999988888",
                "dueBalance": 120.0,
                "updatedAt": "2026-12-18T10:00:00Z"
            })],
            sales: vec![],
            categories: vec![],
            ..Default::default()
        };
        let n = apply_sync_pull(&conn, &payload).unwrap();
        assert_eq!(n, 2);
        // Pulling must not re-enqueue items into sync_queue.
        assert_eq!(count_pending_sync(&conn).unwrap(), 0);

        // Older remote update must not overwrite newer local record.
        let older = SyncPullPayload {
            products: vec![serde_json::json!({
                "id": "p-cloud-1",
                "name": "Stale Name",
                "price": 10.0,
                "updatedAt": "2026-12-17T10:00:00Z"
            })],
            ..Default::default()
        };
        assert_eq!(apply_sync_pull(&conn, &older).unwrap(), 0);
        let name: String = conn
            .query_row("SELECT name FROM products WHERE id = 'p-cloud-1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(name, "Cloud Coffee");
    }

    #[test]
    fn subcategory_stock_and_credit_edits_enqueue_all_related_entities() {
        use crate::db::{categories, customers, products, sales};
        use crate::models::{CartItemInput, CheckoutInput, Discount, ProductInput};
        use chrono::{Local, TimeZone};

        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();

        // 1) Category + Subcategory upsert & delete enqueue parent category
        let cat = categories::upsert_category(&conn, None, "Drinks", None, None).unwrap();
        let sub = categories::upsert_subcategory(&conn, None, &cat.id, "Hot Drinks", None).unwrap();
        let q = list_sync_queue(&conn, 50).unwrap();
        let cat_item = q.iter().find(|i| i.entity_type == "category" && i.entity_id == cat.id).unwrap();
        assert!(cat_item.payload_json.contains("Hot Drinks"));
        mark_queue_items_synced(&conn, &[cat_item.id.clone()]).unwrap();

        categories::delete_subcategory(&conn, &sub.id).unwrap();
        let q2 = list_sync_queue(&conn, 50).unwrap();
        let cat_item2 = q2.iter().find(|i| i.entity_type == "category" && i.entity_id == cat.id).unwrap();
        assert!(!cat_item2.payload_json.contains("Hot Drinks"));
        mark_queue_items_synced(&conn, &q2.iter().map(|i| i.id.clone()).collect::<Vec<_>>()).unwrap();

        // 2) Tracked product + credit sale enqueues sale, stock_movement, updated product stock, and customer
        let prod = products::upsert_product(
            &conn,
            &ProductInput {
                name: "Chai".into(),
                price: 30.0,
                track_inventory: true,
                stock_qty: 10.0,
                ..Default::default()
            },
        )
        .unwrap();
        let q_prod = list_sync_queue(&conn, 50).unwrap();
        mark_queue_items_synced(&conn, &q_prod.iter().map(|i| i.id.clone()).collect::<Vec<_>>()).unwrap();

        let now = Local.with_ymd_and_hms(2026, 12, 24, 10, 0, 0).unwrap();
        let sale1 = sales::create_sale_at(
            &conn,
            &CheckoutInput {
                items: vec![CartItemInput {
                    product_id: Some(prod.id.clone()),
                    variant_id: None,
                    name: "Chai".into(),
                    variant_name: None,
                    category: String::new(),
                    sub_category: String::new(),
                    quantity: 2,
                    unit_price: 30.0,
                }],
                discount: Discount::default(),
                payment_method: "credit".into(),
                paid_amount: None,
                allow_oversell: false,
                customer_name: "Asha".into(),
                customer_phone: "9876500001".into(),
            },
            now,
        )
        .unwrap();
        let q_sale = list_sync_queue(&conn, 50).unwrap();
        assert!(q_sale.iter().any(|i| i.entity_type == "sale" && i.entity_id == sale1.id));
        assert!(q_sale.iter().any(|i| i.entity_type == "stock_movement"));
        assert!(q_sale.iter().any(|i| i.entity_type == "customer" && i.entity_id == sale1.customer_id));
        let updated_prod_item = q_sale
            .iter()
            .find(|i| i.entity_type == "product" && i.entity_id == prod.id)
            .unwrap();
        let parsed_prod: serde_json::Value = serde_json::from_str(&updated_prod_item.payload_json).unwrap();
        assert_eq!(parsed_prod["stockQty"].as_f64().unwrap(), 8.0);
        mark_queue_items_synced(&conn, &q_sale.iter().map(|i| i.id.clone()).collect::<Vec<_>>()).unwrap();

        // 3) Receiving customer payment enqueues both settled sale and updated customer
        customers::receive_customer_payment(&conn, "Asha", "9876500001", 60.0).unwrap();
        let q_pay = list_sync_queue(&conn, 50).unwrap();
        assert!(q_pay.iter().any(|i| i.entity_type == "sale" && i.entity_id == sale1.id));
        let cust_pay_item = q_pay
            .iter()
            .find(|i| i.entity_type == "customer" && i.entity_id == sale1.customer_id)
            .unwrap();
        let parsed_cust: serde_json::Value = serde_json::from_str(&cust_pay_item.payload_json).unwrap();
        assert_eq!(parsed_cust["dueBalance"].as_f64().unwrap(), 0.0);
        mark_queue_items_synced(&conn, &q_pay.iter().map(|i| i.id.clone()).collect::<Vec<_>>()).unwrap();

        // 4) Switching a credit sale to cash via update_sale_payment updates & enqueues customer
        let sale2 = sales::create_sale_at(
            &conn,
            &CheckoutInput {
                items: vec![CartItemInput {
                    product_id: Some(prod.id.clone()),
                    variant_id: None,
                    name: "Chai".into(),
                    variant_name: None,
                    category: String::new(),
                    sub_category: String::new(),
                    quantity: 1,
                    unit_price: 30.0,
                }],
                discount: Discount::default(),
                payment_method: "credit".into(),
                paid_amount: None,
                allow_oversell: false,
                customer_name: "Asha".into(),
                customer_phone: "9876500001".into(),
            },
            now,
        )
        .unwrap();
        let q_s2 = list_sync_queue(&conn, 50).unwrap();
        mark_queue_items_synced(&conn, &q_s2.iter().map(|i| i.id.clone()).collect::<Vec<_>>()).unwrap();

        sales::update_sale_payment(&conn, &sale2.id, "cash").unwrap();
        let q_upd = list_sync_queue(&conn, 50).unwrap();
        assert!(q_upd.iter().any(|i| i.entity_type == "sale" && i.entity_id == sale2.id));
        let cust_upd_item = q_upd
            .iter()
            .find(|i| i.entity_type == "customer" && i.entity_id == sale2.customer_id)
            .unwrap();
        let parsed_cust2: serde_json::Value = serde_json::from_str(&cust_upd_item.payload_json).unwrap();
        assert_eq!(parsed_cust2["dueBalance"].as_f64().unwrap(), 0.0);
    }

    #[test]
    fn full_backup_and_restore_roundtrip_across_all_modules() {
        use crate::db::{categories, products, sales, shop};
        use crate::models::{CartItemInput, CheckoutInput, Discount, ProductInput, SalesFilter, ShopProfile};
        use chrono::{Local, TimeZone};

        let src_db = Db::open_in_memory().unwrap();
        let src = src_db.conn().unwrap();

        let mut profile = ShopProfile::default();
        profile.name = "My Cloud Cafe".into();
        shop::save_shop_profile(&src, &profile).unwrap();
        let cat = categories::upsert_category(&src, None, "Snacks", None, None).unwrap();
        categories::upsert_subcategory(&src, None, &cat.id, "Hot", None).unwrap();
        let prod = products::upsert_product(
            &src,
            &ProductInput {
                name: "Samosa".into(),
                price: 20.0,
                category: "Snacks".into(),
                track_inventory: true,
                stock_qty: 25.0,
                ..Default::default()
            },
        )
        .unwrap();
        let now = Local.with_ymd_and_hms(2026, 12, 24, 10, 30, 0).unwrap();
        sales::create_sale_at(
            &src,
            &CheckoutInput {
                items: vec![CartItemInput {
                    product_id: Some(prod.id.clone()),
                    variant_id: None,
                    name: "Samosa".into(),
                    variant_name: None,
                    category: "Snacks".into(),
                    sub_category: String::new(),
                    quantity: 3,
                    unit_price: 20.0,
                }],
                discount: Discount::default(),
                payment_method: "upi".into(),
                paid_amount: None,
                allow_oversell: false,
                customer_name: "Vikram".into(),
                customer_phone: "9876543210".into(),
            },
            now,
        )
        .unwrap();

        mark_all_dirty(&src).unwrap();
        let queue = list_sync_queue(&src, 100).unwrap();

        let mut payload = SyncPullPayload::default();
        for item in &queue {
            let v: serde_json::Value = serde_json::from_str(&item.payload_json).unwrap();
            match item.entity_type.as_str() {
                "product" => payload.products.push(v),
                "customer" => payload.customers.push(v),
                "sale" => payload.sales.push(v),
                "category" => payload.categories.push(v),
                "stock_movement" => payload.stock_movements.push(v),
                "shop" => payload.shop = Some(v),
                _ => {}
            }
        }

        // Restore into a fresh empty PC database
        let dst_db = Db::open_in_memory().unwrap();
        let dst = dst_db.conn().unwrap();
        let applied = apply_sync_pull(&dst, &payload).unwrap();
        assert!(applied >= 5);
        assert_eq!(count_pending_sync(&dst).unwrap(), 0);
        assert_eq!(shop::get_shop_profile(&dst).unwrap().name, "My Cloud Cafe");
        assert_eq!(products::get_product(&dst, &prod.id).unwrap().stock_qty, 22.0);
        assert_eq!(categories::list_category_records(&dst).unwrap()[0].subcategories.len(), 1);
        assert_eq!(sales::list_sales(&dst, &SalesFilter::default()).unwrap().len(), 1);
    }
}
