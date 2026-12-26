//! Offline-first sync with the Printigo backend (`GET /sync/pull`, `POST /sync/push`).
//!
//! Every syncable row carries `sync_status`: `dirty` = changed here and not yet
//! pushed, `synced` = matches the cloud. Deletes wait in `sync_tombstones`.
//! The TypeScript sync engine (src/services/syncEngine.ts) maps these local
//! shapes to the server's and drives the loop:
//!
//! 1. `collect_outbox` → push → `mark_pushed` (only rows unchanged since collect)
//! 2. pull pages → `apply_inbox` (rows still `dirty` here are skipped: they win
//!    and go up on the next push)
//!
//! Stock never travels as an absolute number for synced products: each local
//! change is a `stock_movements` row pushed as a delta. When pulled stock is
//! applied, this device's still-unpushed deltas are added back on top.

use std::collections::HashMap;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::{new_id, now_rfc3339};
use crate::error::AppResult;
use crate::models::{DiningTable, HeldOrder, KhataEntry, Product, SaleRecord, ShopProfile, StockMovement};

/* ------------------------------------------------------------ settings */

pub fn get_settings_batch(conn: &Connection, keys: &[String]) -> AppResult<HashMap<String, String>> {
    let mut out = HashMap::new();
    let mut stmt = conn.prepare("SELECT value FROM app_settings WHERE key = ?1")?;
    for key in keys {
        if let Some(val) = stmt.query_row([key], |r| r.get::<_, String>(0)).optional()? {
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

/* ---------------------------------------------------------- tombstones */

/// Queue a delete for the cloud. `entity`: product | sale | khata | table | heldOrder.
/// `reference`: the server id when known, else the local id (= cloud clientId).
pub fn add_tombstone(conn: &Connection, entity: &str, reference: &str) -> AppResult<()> {
    if reference.trim().is_empty() {
        return Ok(());
    }
    conn.execute(
        "INSERT INTO sync_tombstones (entity, ref, deleted_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(entity, ref) DO UPDATE SET deleted_at = excluded.deleted_at",
        params![entity, reference, now_rfc3339()],
    )?;
    Ok(())
}

fn has_tombstone(conn: &Connection, entity: &str, refs: &[&str]) -> AppResult<bool> {
    for r in refs.iter().filter(|r| !r.is_empty()) {
        let hit: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sync_tombstones WHERE entity = ?1 AND ref = ?2)",
            params![entity, r],
            |row| row.get(0),
        )?;
        if hit {
            return Ok(true);
        }
    }
    Ok(false)
}

/* -------------------------------------------------------------- outbox */

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tombstone {
    pub entity: String,
    #[serde(rename = "ref")]
    pub reference: String,
}

/// A product to push plus the stock it had *before* this device's unpushed
/// movements (`base_stock`). New products are created in the cloud with the
/// base stock and the movements then bring it to the current value.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutProduct {
    #[serde(flatten)]
    pub product: Product,
    pub base_stock: f64,
    /// variant id → base stock
    pub variant_base_stock: HashMap<String, f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OutCategory {
    pub id: String,
    pub name: String,
    /// Set for a subcategory: its parent category name.
    pub category_name: Option<String>,
    pub deleted: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncOutbox {
    pub products: Vec<OutProduct>,
    pub sales: Vec<SaleRecord>,
    pub khata: Vec<KhataEntry>,
    pub tables: Vec<DiningTable>,
    pub held_orders: Vec<HeldOrder>,
    pub stock_movements: Vec<StockMovement>,
    pub categories: Vec<OutCategory>,
    pub shop: Option<ShopProfile>,
    pub deleted: Vec<Tombstone>,
}

impl SyncOutbox {
    pub fn is_empty(&self) -> bool {
        self.products.is_empty()
            && self.sales.is_empty()
            && self.khata.is_empty()
            && self.tables.is_empty()
            && self.held_orders.is_empty()
            && self.stock_movements.is_empty()
            && self.categories.is_empty()
            && self.shop.is_none()
            && self.deleted.is_empty()
    }
}

/// Unpushed stock deltas per `(product_id, variant_id or "")`.
fn pending_deltas(conn: &Connection) -> AppResult<HashMap<(String, String), f64>> {
    let mut stmt = conn.prepare(
        "SELECT product_id, COALESCE(variant_id, ''), SUM(change_qty) FROM stock_movements
          WHERE sync_status = 'dirty' GROUP BY product_id, COALESCE(variant_id, '')",
    )?;
    let rows = stmt.query_map([], |r| Ok(((r.get::<_, String>(0)?, r.get::<_, String>(1)?), r.get::<_, f64>(2)?)))?;
    let mut out = HashMap::new();
    for row in rows {
        let (k, v) = row?;
        out.insert(k, v);
    }
    Ok(out)
}

fn dirty_ids(conn: &Connection, table: &str, limit: i64) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT id FROM {table} WHERE sync_status = 'dirty' ORDER BY updated_at LIMIT ?1"
    ))?;
    let ids = stmt.query_map([limit], |r| r.get(0))?.collect::<Result<_, _>>()?;
    Ok(ids)
}

/// Up to `limit` rows per entity that need pushing.
pub fn collect_outbox(conn: &Connection, limit: i64) -> AppResult<SyncOutbox> {
    let limit = limit.clamp(1, 500);
    let mut out = SyncOutbox::default();

    let deltas = pending_deltas(conn)?;
    for id in dirty_ids(conn, "products", limit)? {
        let Ok(product) = super::products::get_product(conn, &id) else { continue };
        let base_stock = product.stock_qty - deltas.get(&(id.clone(), String::new())).copied().unwrap_or(0.0);
        let variant_base_stock = product
            .variants
            .iter()
            .map(|v| (v.id.clone(), v.stock_qty - deltas.get(&(id.clone(), v.id.clone())).copied().unwrap_or(0.0)))
            .collect();
        out.products.push(OutProduct { product, base_stock, variant_base_stock });
    }

    // Voided bills never go up (their tombstone deletes the cloud copy).
    conn.execute("UPDATE sales_records SET sync_status = 'synced' WHERE sync_status = 'dirty' AND is_voided = 1", [])?;
    for id in dirty_ids(conn, "sales_records", limit)? {
        if let Ok(sale) = super::sales::get_sale(conn, &id) {
            out.sales.push(sale);
        }
    }
    for id in dirty_ids(conn, "khata_entries", limit)? {
        if let Some(k) = super::khata::get_entry(conn, &id)? {
            out.khata.push(k);
        }
    }
    for id in dirty_ids(conn, "dining_tables", limit)? {
        if let Some(t) = super::tables::get_table(conn, &id)? {
            out.tables.push(t);
        }
    }
    for id in dirty_ids(conn, "held_orders", limit)? {
        if let Some(h) = super::held_orders::get_held(conn, &id)? {
            out.held_orders.push(h);
        }
    }

    {
        let mut stmt = conn.prepare(
            "SELECT id, product_id, variant_id, change_qty, previous_stock, new_stock, reason, reference_id, note, created_at
               FROM stock_movements WHERE sync_status = 'dirty' ORDER BY created_at LIMIT ?1",
        )?;
        out.stock_movements = stmt
            .query_map([limit], |r| {
                Ok(StockMovement {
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
    }

    {
        let mut stmt = conn.prepare(
            "SELECT id, name, NULL, is_deleted, updated_at FROM categories WHERE sync_status IN ('dirty', 'deleted')
             UNION ALL
             SELECT s.id, s.name, c.name, s.is_deleted, s.updated_at FROM subcategories s
               JOIN categories c ON c.id = s.category_id
              WHERE s.sync_status IN ('dirty', 'deleted')
             LIMIT ?1",
        )?;
        out.categories = stmt
            .query_map([limit], |r| {
                Ok(OutCategory {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    category_name: r.get(2)?,
                    deleted: r.get(3)?,
                    updated_at: r.get(4)?,
                })
            })?
            .collect::<Result<_, _>>()?;
    }

    let shop_dirty: bool = conn
        .query_row("SELECT sync_status = 'dirty' FROM shop_profile WHERE id = 1", [], |r| r.get(0))
        .optional()?
        .unwrap_or(false);
    if shop_dirty {
        out.shop = Some(super::shop::get_shop_profile(conn)?);
    }

    {
        let mut stmt = conn.prepare("SELECT entity, ref FROM sync_tombstones ORDER BY deleted_at LIMIT ?1")?;
        out.deleted = stmt
            .query_map([limit], |r| Ok(Tombstone { entity: r.get(0)?, reference: r.get(1)? }))?
            .collect::<Result<_, _>>()?;
    }
    Ok(out)
}

/// What the cloud accepted. `(id, updated_at)` pairs: a row edited again
/// while the push was in flight keeps `dirty` and goes up next time.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PushedAck {
    pub products: Vec<(String, String)>,
    pub sales: Vec<(String, String)>,
    pub khata: Vec<(String, String)>,
    pub tables: Vec<(String, String)>,
    pub held_orders: Vec<(String, String)>,
    pub stock_movements: Vec<String>,
    pub categories: Vec<(String, String)>,
    pub shop_updated_at: Option<String>,
    pub deleted: Vec<Tombstone>,
    /// Bill numbers the server changed because another device used them.
    pub renamed_sales: Vec<SaleRename>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleRename {
    pub id: String,
    pub bill_number: String,
}

pub fn mark_pushed(conn: &Connection, ack: &PushedAck) -> AppResult<usize> {
    let mut n = 0;
    let mut mark = |table: &str, rows: &[(String, String)]| -> AppResult<()> {
        let mut stmt = conn.prepare(&format!(
            "UPDATE {table} SET sync_status = 'synced' WHERE id = ?1 AND updated_at = ?2 AND sync_status = 'dirty'"
        ))?;
        for (id, at) in rows {
            n += stmt.execute(params![id, at])?;
        }
        Ok(())
    };
    mark("products", &ack.products)?;
    mark("sales_records", &ack.sales)?;
    mark("khata_entries", &ack.khata)?;
    mark("dining_tables", &ack.tables)?;
    mark("held_orders", &ack.held_orders)?;
    for (id, at) in &ack.categories {
        for table in ["categories", "subcategories"] {
            n += conn.execute(
                &format!("UPDATE {table} SET sync_status = 'synced' WHERE id = ?1 AND updated_at = ?2 AND sync_status IN ('dirty', 'deleted')"),
                params![id, at],
            )?;
        }
    }
    {
        let mut stmt = conn.prepare("UPDATE stock_movements SET sync_status = 'synced' WHERE id = ?1")?;
        for id in &ack.stock_movements {
            n += stmt.execute([id])?;
        }
    }
    if let Some(at) = &ack.shop_updated_at {
        n += conn.execute(
            "UPDATE shop_profile SET sync_status = 'synced' WHERE id = 1 AND updated_at = ?1",
            [at],
        )?;
    }
    {
        let mut stmt = conn.prepare("DELETE FROM sync_tombstones WHERE entity = ?1 AND ref = ?2")?;
        for t in &ack.deleted {
            n += stmt.execute(params![t.entity, t.reference])?;
        }
    }
    for r in &ack.renamed_sales {
        rename_sale(conn, &r.id, &r.bill_number)?;
    }
    Ok(n)
}

/// The cloud stored this sale under another bill number (two devices used the
/// same number offline). Update the sale and its khata debit; nothing is re-pushed.
fn rename_sale(conn: &Connection, sale_id: &str, bill_number: &str) -> AppResult<()> {
    let old: Option<String> = conn
        .query_row("SELECT bill_number FROM sales_records WHERE id = ?1", [sale_id], |r| r.get(0))
        .optional()?;
    let Some(old) = old else { return Ok(()) };
    if old == bill_number {
        return Ok(());
    }
    conn.execute("UPDATE sales_records SET bill_number = ?2 WHERE id = ?1", params![sale_id, bill_number])?;
    conn.execute(
        "UPDATE khata_entries SET bill_number = ?2, note = 'Bill ' || ?2 WHERE id = ?1",
        params![format!("khata_{sale_id}"), bill_number],
    )?;
    Ok(())
}

/* --------------------------------------------------------------- inbox */

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InCategory {
    pub name: String,
    #[serde(default)]
    pub category_name: Option<String>,
    #[serde(default)]
    pub deleted: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InDeleted {
    pub entity: String,
    /// Server id, or `*` (with entity `sale`) = "clear sales history".
    pub id: String,
    #[serde(default)]
    pub client_id: Option<String>,
    #[serde(default)]
    pub deleted_at: String,
}

/// One pulled page, already mapped to local shapes by the TS mappers.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SyncInbox {
    pub products: Vec<Product>,
    pub sales: Vec<SaleRecord>,
    pub khata: Vec<KhataEntry>,
    pub tables: Vec<DiningTable>,
    pub held_orders: Vec<HeldOrder>,
    pub categories: Vec<InCategory>,
    /// Full profile (TS merges cloud fields over the local profile).
    pub shop: Option<ShopProfile>,
    pub deleted: Vec<InDeleted>,
}

#[derive(Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ApplyResult {
    pub applied: usize,
    /// Rows skipped because they have local changes still waiting to be pushed.
    pub kept_local: usize,
    pub deleted: usize,
}

/// Local id for a cloud row: an existing row with this server id, else `id`.
fn resolve_local_id(conn: &Connection, table: &str, id: &str, server_id: &str) -> AppResult<(String, Option<String>)> {
    let mut found: Option<(String, String)> = conn
        .query_row(&format!("SELECT id, sync_status FROM {table} WHERE id = ?1"), [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    if found.is_none() && !server_id.is_empty() {
        found = conn
            .query_row(
                &format!("SELECT id, sync_status FROM {table} WHERE server_id = ?1 LIMIT 1"),
                [server_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
    }
    Ok(match found {
        Some((local, status)) => (local, Some(status)),
        None => (id.to_string(), None),
    })
}

pub fn apply_inbox(conn: &Connection, inbox: &SyncInbox) -> AppResult<ApplyResult> {
    let mut res = ApplyResult::default();
    let deltas = pending_deltas(conn)?;

    // ---- products (stock = cloud stock + this device's unpushed deltas)
    for p in &inbox.products {
        if has_tombstone(conn, "product", &[p.id.as_str(), p.server_id.as_str()])? {
            continue;
        }
        let (local_id, status) = resolve_local_id(conn, "products", &p.id, &p.server_id)?;
        if status.as_deref() == Some("dirty") {
            res.kept_local += 1;
            continue;
        }
        let stock = p.stock_qty + deltas.get(&(local_id.clone(), String::new())).copied().unwrap_or(0.0);
        let now = if p.updated_at.is_empty() { now_rfc3339() } else { p.updated_at.clone() };
        let created = if p.created_at.is_empty() { now.clone() } else { p.created_at.clone() };
        conn.execute(
            "INSERT INTO products (id, name, sku, barcode, price, cost_price, category, sub_category, unit,
                image_path, image_base64, track_inventory, stock_qty, low_stock_threshold, is_active,
                created_at, updated_at, mrp, tax_rate, image_url, server_id, is_deleted, sync_status)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,'','',?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,0,'synced')
             ON CONFLICT(id) DO UPDATE SET name=excluded.name, sku=excluded.sku, barcode=excluded.barcode,
                price=excluded.price, cost_price=excluded.cost_price, category=excluded.category,
                sub_category=excluded.sub_category, unit=excluded.unit, track_inventory=excluded.track_inventory,
                stock_qty=excluded.stock_qty, low_stock_threshold=excluded.low_stock_threshold,
                is_active=excluded.is_active, updated_at=excluded.updated_at, mrp=excluded.mrp,
                tax_rate=excluded.tax_rate, image_url=excluded.image_url, server_id=excluded.server_id,
                is_deleted=0, sync_status='synced'",
            params![
                local_id, p.name, p.sku, p.barcode, p.price, p.cost_price,
                if p.category.is_empty() { "General" } else { p.category.as_str() },
                p.sub_category, if p.unit.is_empty() { "item" } else { p.unit.as_str() },
                p.track_inventory, stock, p.low_stock_threshold, p.is_active, created, now,
                p.mrp, p.tax_rate, p.image_url, p.server_id
            ],
        )?;
        // Variants: the cloud list replaces the local one.
        let keep: Vec<String> = p.variants.iter().map(|v| v.id.clone()).collect();
        {
            let mut stmt = conn.prepare("SELECT id FROM product_variants WHERE product_id = ?1")?;
            let existing: Vec<String> = stmt.query_map([&local_id], |r| r.get(0))?.collect::<Result<_, _>>()?;
            for old in existing.iter().filter(|id| !keep.contains(id)) {
                conn.execute("DELETE FROM product_variants WHERE id = ?1", [old])?;
            }
        }
        for (idx, v) in p.variants.iter().enumerate() {
            let vstock = v.stock_qty + deltas.get(&(local_id.clone(), v.id.clone())).copied().unwrap_or(0.0);
            conn.execute(
                "INSERT INTO product_variants (id, product_id, name, sku, barcode, price, cost_price,
                    stock_qty, low_stock_threshold, sort_order, server_id)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
                 ON CONFLICT(id) DO UPDATE SET product_id=excluded.product_id, name=excluded.name, sku=excluded.sku,
                    barcode=excluded.barcode, price=excluded.price, cost_price=excluded.cost_price,
                    stock_qty=excluded.stock_qty, low_stock_threshold=excluded.low_stock_threshold,
                    sort_order=excluded.sort_order, server_id=excluded.server_id",
                params![v.id, local_id, v.name, v.sku, v.barcode, v.price, v.cost_price, vstock, v.low_stock_threshold, idx as i64, v.server_id],
            )?;
        }
        res.applied += 1;
    }

    // ---- sales (import mode: stock arrives through products)
    for s in &inbox.sales {
        if has_tombstone(conn, "sale", &[s.id.as_str(), s.server_id.as_str()])? {
            continue;
        }
        let (local_id, status) = resolve_local_id(conn, "sales_records", &s.id, &s.server_id)?;
        if status.as_deref() == Some("dirty") {
            res.kept_local += 1;
            continue;
        }
        let mut sale = s.clone();
        sale.id = local_id;
        super::sales::upsert_synced_sale(conn, &sale)?;
        res.applied += 1;
    }

    // ---- khata, tables, held orders
    for k in &inbox.khata {
        if has_tombstone(conn, "khata", &[k.id.as_str()])? {
            continue;
        }
        if super::khata::upsert_synced(conn, k)? {
            res.applied += 1;
        } else {
            res.kept_local += 1;
        }
    }
    for t in &inbox.tables {
        if has_tombstone(conn, "table", &[t.id.as_str()])? {
            continue;
        }
        if super::tables::upsert_synced(conn, t)? {
            res.applied += 1;
        } else {
            res.kept_local += 1;
        }
    }
    for h in &inbox.held_orders {
        if has_tombstone(conn, "heldOrder", &[h.id.as_str()])? {
            continue;
        }
        if super::held_orders::upsert_synced(conn, h)? {
            res.applied += 1;
        } else {
            res.kept_local += 1;
        }
    }

    // ---- categories (by name, case-insensitive)
    for c in &inbox.categories {
        apply_category(conn, c)?;
    }

    // ---- shop profile (skipped while a local edit is waiting)
    if let Some(shop) = &inbox.shop {
        let dirty: bool = conn
            .query_row("SELECT sync_status = 'dirty' FROM shop_profile WHERE id = 1", [], |r| r.get(0))
            .optional()?
            .unwrap_or(false);
        if dirty {
            res.kept_local += 1;
        } else {
            super::shop::save_synced_profile(conn, shop)?;
            res.applied += 1;
        }
    }

    // ---- cloud deletes
    for d in &inbox.deleted {
        res.deleted += apply_delete(conn, d)?;
    }
    Ok(res)
}

fn apply_category(conn: &Connection, c: &InCategory) -> AppResult<()> {
    let now = now_rfc3339();
    match &c.category_name {
        None => {
            let existing: Option<(String, String)> = conn
                .query_row(
                    "SELECT id, sync_status FROM categories WHERE name = ?1 COLLATE NOCASE LIMIT 1",
                    [&c.name],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            match existing {
                Some((_, status)) if status != "synced" => {}
                Some((id, _)) => {
                    conn.execute(
                        "UPDATE categories SET is_deleted = ?2, updated_at = ?3 WHERE id = ?1",
                        params![id, c.deleted, now],
                    )?;
                }
                None if !c.deleted => {
                    conn.execute(
                        "INSERT INTO categories (id, name, color_hex, sort_order, is_deleted, updated_at, sync_status)
                         VALUES (?1, ?2, '#EA335D', 0, 0, ?3, 'synced')",
                        params![new_id(), c.name, now],
                    )?;
                }
                None => {}
            }
        }
        Some(parent) => {
            let parent_id: Option<String> = conn
                .query_row("SELECT id FROM categories WHERE name = ?1 COLLATE NOCASE LIMIT 1", [parent], |r| r.get(0))
                .optional()?;
            let parent_id = match parent_id {
                Some(id) => id,
                None if c.deleted => return Ok(()),
                None => {
                    let id = new_id();
                    conn.execute(
                        "INSERT INTO categories (id, name, color_hex, sort_order, is_deleted, updated_at, sync_status)
                         VALUES (?1, ?2, '#EA335D', 0, 0, ?3, 'synced')",
                        params![id, parent, now],
                    )?;
                    id
                }
            };
            let existing: Option<(String, String)> = conn
                .query_row(
                    "SELECT id, sync_status FROM subcategories WHERE category_id = ?1 AND name = ?2 COLLATE NOCASE LIMIT 1",
                    params![parent_id, c.name],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            match existing {
                Some((_, status)) if status != "synced" => {}
                Some((id, _)) => {
                    conn.execute(
                        "UPDATE subcategories SET is_deleted = ?2, updated_at = ?3 WHERE id = ?1",
                        params![id, c.deleted, now],
                    )?;
                }
                None if !c.deleted => {
                    conn.execute(
                        "INSERT INTO subcategories (id, category_id, name, sort_order, is_deleted, updated_at, sync_status)
                         VALUES (?1, ?2, ?3, 0, 0, ?4, 'synced')",
                        params![new_id(), parent_id, c.name, now],
                    )?;
                }
                None => {}
            }
        }
    }
    Ok(())
}

fn apply_delete(conn: &Connection, d: &InDeleted) -> AppResult<usize> {
    let client = d.client_id.clone().unwrap_or_default();
    let refs = [d.id.as_str(), client.as_str()];
    let mut n = 0;
    match d.entity.as_str() {
        "sale" if d.id == "*" => {
            // "Clear sales history" on another device: drop every sale up to then
            // that is not still waiting to be pushed from here.
            n += conn.execute(
                "DELETE FROM sales_records WHERE sync_status <> 'dirty' AND is_voided = 0
                   AND (?1 = '' OR julianday(created_at) <= julianday(?1))",
                [&d.deleted_at],
            )?;
        }
        "sale" => {
            for r in refs.iter().filter(|r| !r.is_empty()) {
                // A bill voided here is deleted in the cloud on purpose; keep it locally.
                n += conn.execute("DELETE FROM sales_records WHERE (id = ?1 OR server_id = ?1) AND is_voided = 0", [r])?;
            }
        }
        "product" => {
            for r in refs.iter().filter(|r| !r.is_empty()) {
                let ids: Vec<String> = {
                    let mut stmt = conn.prepare("SELECT id FROM products WHERE id = ?1 OR server_id = ?1")?;
                    let v = stmt.query_map([r], |row| row.get(0))?.collect::<Result<_, _>>()?;
                    v
                };
                for id in ids {
                    let sold: bool = conn.query_row(
                        "SELECT EXISTS(SELECT 1 FROM sales_records s, json_each(s.items_json) j
                                        WHERE json_extract(j.value, '$.productId') = ?1)",
                        [&id],
                        |row| row.get(0),
                    )?;
                    if sold {
                        n += conn.execute(
                            "UPDATE products SET is_deleted = 1, is_active = 0, sync_status = 'synced' WHERE id = ?1",
                            [&id],
                        )?;
                    } else {
                        conn.execute("DELETE FROM stock_movements WHERE product_id = ?1", [&id])?;
                        n += conn.execute("DELETE FROM products WHERE id = ?1", [&id])?;
                    }
                }
            }
        }
        "khata" | "table" | "heldOrder" => {
            let table = match d.entity.as_str() {
                "khata" => "khata_entries",
                "table" => "dining_tables",
                _ => "held_orders",
            };
            for r in refs.iter().filter(|r| !r.is_empty()) {
                n += conn.execute(&format!("DELETE FROM {table} WHERE id = ?1 OR server_id = ?1"), [r])?;
            }
        }
        _ => {}
    }
    Ok(n)
}

/* ---------------------------------------------------------------- misc */

/// Rows waiting to go up (status-bar badge).
pub fn count_pending(conn: &Connection) -> AppResult<i64> {
    Ok(conn.query_row(
        "SELECT (SELECT COUNT(*) FROM products WHERE sync_status = 'dirty')
              + (SELECT COUNT(*) FROM sales_records WHERE sync_status = 'dirty')
              + (SELECT COUNT(*) FROM khata_entries WHERE sync_status = 'dirty')
              + (SELECT COUNT(*) FROM dining_tables WHERE sync_status = 'dirty')
              + (SELECT COUNT(*) FROM held_orders WHERE sync_status = 'dirty')
              + (SELECT COUNT(*) FROM stock_movements WHERE sync_status = 'dirty')
              + (SELECT COUNT(*) FROM categories WHERE sync_status IN ('dirty', 'deleted'))
              + (SELECT COUNT(*) FROM subcategories WHERE sync_status IN ('dirty', 'deleted'))
              + (SELECT COUNT(*) FROM shop_profile WHERE sync_status = 'dirty')
              + (SELECT COUNT(*) FROM sync_tombstones)",
        [],
        |r| r.get(0),
    )?)
}

/// Push everything again on the next sync (e.g. "Upload all my data").
/// Stock history stays local: products go up with their current stock.
pub fn mark_all_dirty(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "UPDATE products SET sync_status = 'dirty', server_id = '' WHERE is_deleted = 0;
         UPDATE product_variants SET server_id = '';
         UPDATE sales_records SET sync_status = 'dirty' WHERE is_voided = 0;
         UPDATE khata_entries SET sync_status = 'dirty';
         UPDATE dining_tables SET sync_status = 'dirty';
         UPDATE held_orders SET sync_status = 'dirty';
         UPDATE categories SET sync_status = 'dirty' WHERE is_deleted = 0;
         UPDATE subcategories SET sync_status = 'dirty' WHERE is_deleted = 0;
         UPDATE shop_profile SET sync_status = 'dirty';
         UPDATE stock_movements SET sync_status = 'synced';",
    )?;
    Ok(())
}

/// Removes all business data (another account signs in on this computer).
/// Printers and app settings other than sync/auth state are kept.
pub fn wipe_business_data(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "DELETE FROM product_variants;
         DELETE FROM products;
         DELETE FROM stock_movements;
         DELETE FROM sales_records;
         DELETE FROM khata_entries;
         DELETE FROM dining_tables;
         DELETE FROM held_orders;
         DELETE FROM customers;
         DELETE FROM subcategories;
         DELETE FROM categories;
         DELETE FROM shop_profile;
         DELETE FROM sync_tombstones;
         DELETE FROM sync_queue;
         DELETE FROM app_settings WHERE key LIKE 'sync.%';",
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::products::{adjust_stock, get_product, tests::tea, upsert_product};
    use crate::db::Db;
    use crate::models::{CartItemInput, CheckoutInput, StockAdjustment};

    #[test]
    fn new_product_goes_up_with_base_stock_and_its_movements() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let p = upsert_product(&conn, &tea(10.0)).unwrap();
        crate::db::sales::create_sale(
            &conn,
            &CheckoutInput {
                items: vec![CartItemInput { product_id: Some(p.id.clone()), name: "Masala Chai".into(), quantity: 3, unit_price: 30.0, ..Default::default() }],
                ..Default::default()
            },
        )
        .unwrap();
        let out = collect_outbox(&conn, 100).unwrap();
        assert_eq!(out.products.len(), 1);
        // 10 opening + (−3 sale) are both unpushed movements → base 0, deltas bring it to 7.
        assert_eq!(out.products[0].base_stock, 0.0);
        assert_eq!(out.stock_movements.iter().map(|m| m.change_qty).sum::<f64>(), 7.0);
        assert_eq!(out.sales.len(), 1);
    }

    #[test]
    fn mark_pushed_only_cleans_rows_unchanged_since_collect() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let p = upsert_product(&conn, &tea(1.0)).unwrap();
        let out = collect_outbox(&conn, 100).unwrap();
        let stale = (p.id.clone(), "1999-01-01T00:00:00+05:30".to_string());
        mark_pushed(&conn, &PushedAck { products: vec![stale], ..Default::default() }).unwrap();
        assert_eq!(collect_outbox(&conn, 100).unwrap().products.len(), 1, "edited meanwhile → stays dirty");
        let fresh = (p.id.clone(), out.products[0].product.updated_at.clone());
        let movs = out.stock_movements.iter().map(|m| m.id.clone()).collect();
        mark_pushed(&conn, &PushedAck { products: vec![fresh], stock_movements: movs, ..Default::default() }).unwrap();
        assert!(collect_outbox(&conn, 100).unwrap().is_empty());
        assert_eq!(count_pending(&conn).unwrap(), 0);
    }

    #[test]
    fn pulled_stock_keeps_unpushed_local_deltas() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let p = upsert_product(&conn, &tea(10.0)).unwrap();
        let out = collect_outbox(&conn, 100).unwrap();
        mark_pushed(
            &conn,
            &PushedAck {
                products: vec![(p.id.clone(), out.products[0].product.updated_at.clone())],
                stock_movements: out.stock_movements.iter().map(|m| m.id.clone()).collect(),
                ..Default::default()
            },
        )
        .unwrap();
        // Local sale of 2 not pushed yet; meanwhile another device sold 4 (cloud: 6).
        adjust_stock(&conn, &StockAdjustment { product_id: p.id.clone(), variant_id: None, change_qty: -2.0, reason: "damage".into(), note: String::new() }).unwrap();
        let mut cloud = get_product(&conn, &p.id).unwrap();
        cloud.stock_qty = 6.0;
        cloud.server_id = "65f000000000000000000001".into();
        let r = apply_inbox(&conn, &SyncInbox { products: vec![cloud], ..Default::default() }).unwrap();
        assert_eq!(r.applied, 1);
        let local = get_product(&conn, &p.id).unwrap();
        assert_eq!(local.stock_qty, 4.0, "cloud 6 + local unpushed −2");
        assert_eq!(local.server_id, "65f000000000000000000001");
    }

    #[test]
    fn dirty_rows_win_and_tombstones_block_resurrection() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let p = upsert_product(&conn, &tea(1.0)).unwrap();
        let mut cloud = get_product(&conn, &p.id).unwrap();
        cloud.name = "Renamed elsewhere".into();
        let r = apply_inbox(&conn, &SyncInbox { products: vec![cloud.clone()], ..Default::default() }).unwrap();
        assert_eq!(r.kept_local, 1);
        assert_eq!(get_product(&conn, &p.id).unwrap().name, "Masala Chai");

        crate::db::products::delete_products(&conn, &[p.id.clone()]).unwrap();
        apply_inbox(&conn, &SyncInbox { products: vec![cloud], ..Default::default() }).unwrap();
        assert!(get_product(&conn, &p.id).is_err(), "deleted here, not re-created by an old pull");
        assert_eq!(collect_outbox(&conn, 10).unwrap().deleted, vec![Tombstone { entity: "product".into(), reference: p.id.clone() }]);
    }

    #[test]
    fn clear_sales_wildcard_keeps_unpushed_sales() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let sale = |conn: &Connection| {
            crate::db::sales::create_sale(
                conn,
                &CheckoutInput { items: vec![CartItemInput { name: "Tea".into(), quantity: 1, unit_price: 10.0, ..Default::default() }], ..Default::default() },
            )
            .unwrap()
        };
        let a = sale(&conn);
        conn.execute("UPDATE sales_records SET sync_status = 'synced' WHERE id = ?1", [&a.id]).unwrap();
        let b = sale(&conn);
        let r = apply_inbox(
            &conn,
            &SyncInbox { deleted: vec![InDeleted { entity: "sale".into(), id: "*".into(), client_id: None, deleted_at: "2999-01-01T00:00:00Z".into() }], ..Default::default() },
        )
        .unwrap();
        assert_eq!(r.deleted, 1);
        assert!(crate::db::sales::get_sale(&conn, &a.id).is_err());
        assert!(crate::db::sales::get_sale(&conn, &b.id).is_ok());
    }

    #[test]
    fn renamed_sale_updates_bill_and_khata() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let s = crate::db::sales::create_sale(
            &conn,
            &CheckoutInput {
                items: vec![CartItemInput { name: "Tea".into(), quantity: 2, unit_price: 10.0, ..Default::default() }],
                customer_name: "Ravi".into(),
                payment_method: "Credit / Due".into(),
                ..Default::default()
            },
        )
        .unwrap();
        mark_pushed(&conn, &PushedAck { renamed_sales: vec![SaleRename { id: s.id.clone(), bill_number: format!("{}-2", s.bill_number) }], ..Default::default() }).unwrap();
        assert_eq!(crate::db::sales::get_sale(&conn, &s.id).unwrap().bill_number, format!("{}-2", s.bill_number));
        let k = crate::db::khata::get_entry(&conn, &format!("khata_{}", s.id)).unwrap().unwrap();
        assert_eq!(k.bill_number, format!("{}-2", s.bill_number));
    }
}
