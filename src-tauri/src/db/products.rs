//! Products, variants and the stock-movement audit trail.

use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;

use super::{new_id, now_rfc3339, sync};
use crate::error::{AppError, AppResult};
use crate::models::{
    CodeMatch, Product, ProductInput, ProductVariant, StockAdjustment, StockMovement, VariantInput,
};

pub const MANUAL_REASONS: &[&str] = &["restock", "adjustment", "damage", "return"];

const PRODUCT_COLS: &str = "id, name, sku, barcode, price, cost_price, category, sub_category, unit, \
     image_path, image_base64, track_inventory, stock_qty, low_stock_threshold, is_active, created_at, updated_at, \
     mrp, tax_rate, image_url, server_id";

fn product_from_row(r: &Row) -> rusqlite::Result<Product> {
    Ok(Product {
        id: r.get(0)?,
        name: r.get(1)?,
        sku: r.get(2)?,
        barcode: r.get(3)?,
        price: r.get(4)?,
        cost_price: r.get(5)?,
        category: r.get(6)?,
        sub_category: r.get(7)?,
        unit: r.get(8)?,
        image_path: r.get(9)?,
        image_base64: r.get(10)?,
        track_inventory: r.get(11)?,
        stock_qty: r.get(12)?,
        low_stock_threshold: r.get(13)?,
        is_active: r.get(14)?,
        created_at: r.get(15)?,
        updated_at: r.get(16)?,
        variants: vec![],
        mrp: r.get(17)?,
        tax_rate: r.get(18)?,
        image_url: r.get(19)?,
        server_id: r.get(20)?,
    })
}

const VARIANT_COLS: &str =
    "id, product_id, name, sku, barcode, price, cost_price, stock_qty, low_stock_threshold, server_id";

fn variant_from_row(r: &Row) -> rusqlite::Result<ProductVariant> {
    Ok(ProductVariant {
        id: r.get(0)?,
        product_id: r.get(1)?,
        name: r.get(2)?,
        sku: r.get(3)?,
        barcode: r.get(4)?,
        price: r.get(5)?,
        cost_price: r.get(6)?,
        stock_qty: r.get(7)?,
        low_stock_threshold: r.get(8)?,
        server_id: r.get(9)?,
    })
}

fn attach_variants(conn: &Connection, products: &mut [Product]) -> AppResult<()> {
    if products.is_empty() {
        return Ok(());
    }
    let mut by_product: HashMap<String, Vec<ProductVariant>> = HashMap::new();
    let mut stmt = conn.prepare(&format!(
        "SELECT {VARIANT_COLS} FROM product_variants ORDER BY product_id, sort_order, rowid"
    ))?;
    for v in stmt.query_map([], variant_from_row)? {
        let v = v?;
        by_product.entry(v.product_id.clone()).or_default().push(v);
    }
    for p in products.iter_mut() {
        p.variants = by_product.remove(&p.id).unwrap_or_default();
    }
    Ok(())
}

pub fn list_products(conn: &Connection, include_inactive: bool) -> AppResult<Vec<Product>> {
    let sql = format!(
        "SELECT {PRODUCT_COLS} FROM products WHERE is_deleted = 0 {} ORDER BY name COLLATE NOCASE",
        if include_inactive { "" } else { "AND is_active = 1" }
    );
    let mut stmt = conn.prepare(&sql)?;
    let mut products = stmt.query_map([], product_from_row)?.collect::<Result<Vec<_>, _>>()?;
    attach_variants(conn, &mut products)?;
    Ok(products)
}

pub fn get_product(conn: &Connection, id: &str) -> AppResult<Product> {
    let mut p = conn
        .query_row(
            &format!("SELECT {PRODUCT_COLS} FROM products WHERE id = ?1 AND is_deleted = 0"),
            [id],
            product_from_row,
        )
        .optional()?
        .ok_or_else(|| AppError::not_found("Product not found"))?;
    let mut stmt = conn.prepare(&format!(
        "SELECT {VARIANT_COLS} FROM product_variants WHERE product_id = ?1 ORDER BY sort_order, rowid"
    ))?;
    p.variants = stmt.query_map([id], variant_from_row)?.collect::<Result<_, _>>()?;
    Ok(p)
}

pub fn list_categories(conn: &Connection) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT DISTINCT category FROM products WHERE is_deleted = 0 AND category <> ''
         ORDER BY category COLLATE NOCASE",
    )?;
    let rows = stmt.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
    Ok(rows)
}

/// Exact (case-insensitive) match on barcode or SKU; variants win over products.
pub fn find_by_code(conn: &Connection, code: &str) -> AppResult<Option<CodeMatch>> {
    let code = code.trim();
    if code.is_empty() {
        return Ok(None);
    }
    let variant_hit: Option<(String, String)> = conn
        .query_row(
            "SELECT v.product_id, v.id FROM product_variants v
             JOIN products p ON p.id = v.product_id
             WHERE p.is_deleted = 0 AND p.is_active = 1
               AND (v.barcode = ?1 OR (v.sku <> '' AND v.sku = ?1 COLLATE NOCASE))
             LIMIT 1",
            [code],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if let Some((pid, vid)) = variant_hit {
        return Ok(Some(CodeMatch { product: get_product(conn, &pid)?, variant_id: Some(vid) }));
    }
    let product_hit: Option<String> = conn
        .query_row(
            "SELECT id FROM products
             WHERE is_deleted = 0 AND is_active = 1
               AND (barcode = ?1 OR (sku <> '' AND sku = ?1 COLLATE NOCASE))
             LIMIT 1",
            [code],
            |r| r.get(0),
        )
        .optional()?;
    match product_hit {
        Some(pid) => Ok(Some(CodeMatch { product: get_product(conn, &pid)?, variant_id: None })),
        None => Ok(None),
    }
}

/// Returns a human label for the owner of `code` if it is used by any live
/// product/variant other than `exclude_product`.
pub fn code_owner(
    conn: &Connection,
    code: &str,
    exclude_product: Option<&str>,
) -> AppResult<Option<String>> {
    let exclude = exclude_product.unwrap_or("");
    let hit: Option<String> = conn
        .query_row(
            "SELECT name FROM products
              WHERE is_deleted = 0 AND id <> ?2
                AND ((sku <> '' AND sku = ?1 COLLATE NOCASE) OR (barcode <> '' AND barcode = ?1))
             UNION ALL
             SELECT p.name || ' (' || v.name || ')' FROM product_variants v
               JOIN products p ON p.id = v.product_id
              WHERE p.is_deleted = 0 AND p.id <> ?2
                AND ((v.sku <> '' AND v.sku = ?1 COLLATE NOCASE) OR (v.barcode <> '' AND v.barcode = ?1))
             LIMIT 1",
            params![code, exclude],
            |r| r.get(0),
        )
        .optional()?;
    Ok(hit)
}

fn validate_input(conn: &Connection, input: &ProductInput) -> AppResult<()> {
    if input.name.trim().is_empty() {
        return Err(AppError::validation("Product name is required"));
    }
    let finite_non_neg = |v: f64| v.is_finite() && v >= 0.0;
    if !finite_non_neg(input.price) || !finite_non_neg(input.cost_price) {
        return Err(AppError::validation("Price and cost price must be zero or more"));
    }
    if !finite_non_neg(input.stock_qty) || !finite_non_neg(input.low_stock_threshold) {
        return Err(AppError::validation("Stock values must be zero or more"));
    }
    if let Some(rate) = input.tax_rate {
        if !(rate.is_finite() && (0.0..=100.0).contains(&rate)) {
            return Err(AppError::validation("Tax rate must be between 0 and 100 %"));
        }
    }
    if let Some(mrp) = input.mrp {
        if !finite_non_neg(mrp) {
            return Err(AppError::validation("MRP must be zero or more"));
        }
    }
    let mut seen_names = HashSet::new();
    for v in &input.variants {
        if v.name.trim().is_empty() {
            return Err(AppError::validation("Every variant needs a name"));
        }
        if !seen_names.insert(v.name.trim().to_lowercase()) {
            return Err(AppError::validation(format!("Variant '{}' is listed twice", v.name.trim())));
        }
        if !finite_non_neg(v.price) || !finite_non_neg(v.cost_price) || !finite_non_neg(v.stock_qty) {
            return Err(AppError::validation(format!(
                "Variant '{}' has a negative price or stock",
                v.name.trim()
            )));
        }
    }

    // Codes must be unique within the input and across the catalogue.
    let mut codes: Vec<(&str, String)> = vec![];
    let push = |codes: &mut Vec<(&str, String)>, kind: &'static str, c: &str| {
        if !c.trim().is_empty() {
            codes.push((kind, c.trim().to_string()));
        }
    };
    push(&mut codes, "SKU", &input.sku);
    push(&mut codes, "Barcode", &input.barcode);
    for v in &input.variants {
        push(&mut codes, "SKU", &v.sku);
        push(&mut codes, "Barcode", &v.barcode);
    }
    let mut seen = HashSet::new();
    for (kind, code) in &codes {
        if !seen.insert(code.to_lowercase()) {
            return Err(AppError::DuplicateEntry(format!("{kind} '{code}' is used more than once")));
        }
        if let Some(owner) = code_owner(conn, code, input.id.as_deref())? {
            return Err(AppError::DuplicateEntry(format!(
                "{kind} '{code}' is already used by {owner}"
            )));
        }
    }
    Ok(())
}

/// Create or update a product with its variants. Stock changes made through
/// the form are recorded as `restock` (opening stock) or `adjustment`.
pub fn upsert_product(conn: &Connection, input: &ProductInput) -> AppResult<Product> {
    validate_input(conn, input)?;
    let now = now_rfc3339();
    let existing = match &input.id {
        Some(id) => Some(get_product(conn, id)?),
        None => None,
    };
    let id = existing.as_ref().map(|p| p.id.clone()).unwrap_or_else(new_id);
    let category = if input.category.trim().is_empty() { "General" } else { input.category.trim() };
    let unit = if input.unit.trim().is_empty() { "item" } else { input.unit.trim() };
    // With variants, stock is held per variant only.
    let base_stock = if input.variants.is_empty() { input.stock_qty } else { 0.0 };

    if existing.is_some() {
        conn.execute(
            "UPDATE products SET name=?2, sku=?3, barcode=?4, price=?5, cost_price=?6, category=?7,
                sub_category=?8, unit=?9, image_path=?10, image_base64=?11, track_inventory=?12, stock_qty=?13,
                low_stock_threshold=?14, is_active=?15, updated_at=?16, mrp=?17, tax_rate=?18, image_url=?19,
                sync_status='dirty'
             WHERE id=?1",
            params![
                id, input.name.trim(), input.sku.trim(), input.barcode.trim(), input.price,
                input.cost_price, category, input.sub_category.trim(), unit, input.image_path,
                input.image_base64, input.track_inventory, base_stock, input.low_stock_threshold, input.is_active, now,
                input.mrp, input.tax_rate, input.image_url.trim()
            ],
        )?;
    } else {
        conn.execute(
            "INSERT INTO products (id, name, sku, barcode, price, cost_price, category, sub_category,
                unit, image_path, image_base64, track_inventory, stock_qty, low_stock_threshold, is_active,
                created_at, updated_at, mrp, tax_rate, image_url, sync_status)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?16,?17,?18,?19,'dirty')",
            params![
                id, input.name.trim(), input.sku.trim(), input.barcode.trim(), input.price,
                input.cost_price, category, input.sub_category.trim(), unit, input.image_path,
                input.image_base64, input.track_inventory, base_stock, input.low_stock_threshold, input.is_active, now,
                input.mrp, input.tax_rate, input.image_url.trim()
            ],
        )?;
    }

    // Stock audit for the base product.
    if input.track_inventory && input.variants.is_empty() {
        let prev = existing.as_ref().map(|p| p.stock_qty).unwrap_or(0.0);
        if base_stock != prev {
            let reason = if existing.is_some() { "adjustment" } else { "restock" };
            let note = if existing.is_some() { "Edited in product form" } else { "Opening stock" };
            insert_movement(conn, &id, None, base_stock - prev, prev, base_stock, reason, "", note)?;
        }
    }

    // Variants: upsert those present, delete those removed.
    let old_variants: HashMap<String, ProductVariant> = existing
        .map(|p| p.variants.into_iter().map(|v| (v.id.clone(), v)).collect())
        .unwrap_or_default();
    let mut keep_ids = vec![];
    for (idx, v) in input.variants.iter().enumerate() {
        let vid = v.id.clone().filter(|i| old_variants.contains_key(i)).unwrap_or_else(new_id);
        upsert_variant(conn, &id, &vid, v, idx as i64)?;
        if input.track_inventory {
            let prev = old_variants.get(&vid).map(|o| o.stock_qty).unwrap_or(0.0);
            if v.stock_qty != prev {
                let is_new = !old_variants.contains_key(&vid);
                let (reason, note) =
                    if is_new { ("restock", "Opening stock") } else { ("adjustment", "Edited in product form") };
                insert_movement(conn, &id, Some(&vid), v.stock_qty - prev, prev, v.stock_qty, reason, "", note)?;
            }
        }
        keep_ids.push(vid);
    }
    for old_id in old_variants.keys() {
        if !keep_ids.contains(old_id) {
            conn.execute("DELETE FROM product_variants WHERE id = ?1", [old_id])?;
        }
    }

    get_product(conn, &id)
}

fn upsert_variant(conn: &Connection, product_id: &str, vid: &str, v: &VariantInput, sort: i64) -> AppResult<()> {
    conn.execute(
        "INSERT INTO product_variants (id, product_id, name, sku, barcode, price, cost_price,
            stock_qty, low_stock_threshold, sort_order)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, sku=excluded.sku, barcode=excluded.barcode,
            price=excluded.price, cost_price=excluded.cost_price, stock_qty=excluded.stock_qty,
            low_stock_threshold=excluded.low_stock_threshold, sort_order=excluded.sort_order",
        params![
            vid, product_id, v.name.trim(), v.sku.trim(), v.barcode.trim(), v.price, v.cost_price,
            v.stock_qty, v.low_stock_threshold, sort
        ],
    )?;
    Ok(())
}

#[derive(Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DeleteOutcome {
    /// Removed entirely (never sold).
    pub deleted: usize,
    /// Hidden but kept because past receipts reference them.
    pub archived: usize,
}

pub fn delete_products(conn: &Connection, ids: &[String]) -> AppResult<DeleteOutcome> {
    let mut out = DeleteOutcome::default();
    for id in ids {
        let sold: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sales_records s, json_each(s.items_json) j
                           WHERE json_extract(j.value, '$.productId') = ?1)",
            [id],
            |r| r.get(0),
        )?;
        let server_id: String = conn
            .query_row("SELECT server_id FROM products WHERE id = ?1", [id], |r| r.get(0))
            .optional()?
            .unwrap_or_default();
        if sold {
            // Kept (hidden) so old receipts still resolve; the cloud copy is deleted.
            out.archived += conn.execute(
                "UPDATE products SET is_deleted = 1, is_active = 0, updated_at = ?2, sync_status = 'synced' WHERE id = ?1",
                params![id, now_rfc3339()],
            )?;
        } else {
            conn.execute("DELETE FROM stock_movements WHERE product_id = ?1", [id])?;
            out.deleted += conn.execute("DELETE FROM products WHERE id = ?1", [id])?;
        }
        sync::add_tombstone(conn, "product", if server_id.is_empty() { id } else { &server_id })?;
    }
    Ok(out)
}

pub fn set_products_active(conn: &Connection, ids: &[String], active: bool) -> AppResult<usize> {
    let now = now_rfc3339();
    let mut n = 0;
    for id in ids {
        n += conn.execute(
            "UPDATE products SET is_active = ?2, updated_at = ?3, sync_status = 'dirty' WHERE id = ?1 AND is_deleted = 0",
            params![id, active, now],
        )?;
    }
    Ok(n)
}

#[allow(clippy::too_many_arguments)]
fn insert_movement(
    conn: &Connection,
    product_id: &str,
    variant_id: Option<&str>,
    change: f64,
    prev: f64,
    new: f64,
    reason: &str,
    reference_id: &str,
    note: &str,
) -> AppResult<StockMovement> {
    let m = StockMovement {
        id: new_id(),
        product_id: product_id.into(),
        variant_id: variant_id.map(Into::into),
        change_qty: change,
        previous_stock: prev,
        new_stock: new,
        reason: reason.into(),
        reference_id: reference_id.into(),
        note: note.into(),
        created_at: now_rfc3339(),
    };
    conn.execute(
        "INSERT INTO stock_movements (id, product_id, variant_id, change_qty, previous_stock,
            new_stock, reason, reference_id, note, created_at, updated_at, sync_status)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?10,'dirty')",
        params![
            m.id, m.product_id, m.variant_id, m.change_qty, m.previous_stock, m.new_stock,
            m.reason, m.reference_id, m.note, m.created_at
        ],
    )?;
    Ok(m)
}

/// Current stock of a product (no variant) or a variant.
pub fn current_stock(conn: &Connection, product_id: &str, variant_id: Option<&str>) -> AppResult<f64> {
    let v: Option<f64> = match variant_id {
        Some(vid) => conn
            .query_row(
                "SELECT stock_qty FROM product_variants WHERE id = ?1 AND product_id = ?2",
                params![vid, product_id],
                |r| r.get(0),
            )
            .optional()?,
        None => conn
            .query_row("SELECT stock_qty FROM products WHERE id = ?1", [product_id], |r| r.get(0))
            .optional()?,
    };
    v.ok_or_else(|| AppError::not_found("Product or variant not found"))
}

/// Apply a stock delta and record it. Caller decides whether negative
/// results are allowed (`allow_negative`).
#[allow(clippy::too_many_arguments)]
pub fn apply_stock_change(
    conn: &Connection,
    product_id: &str,
    variant_id: Option<&str>,
    delta: f64,
    reason: &str,
    reference_id: &str,
    note: &str,
    allow_negative: bool,
) -> AppResult<StockMovement> {
    let prev = current_stock(conn, product_id, variant_id)?;
    let new = prev + delta;
    if new < 0.0 && !allow_negative {
        return Err(AppError::InsufficientStock(format!(
            "only {} left, cannot remove {}",
            prev,
            -delta
        )));
    }
    // Stock syncs as the movement (a delta), never by re-pushing the product,
    // so two devices selling offline can't overwrite each other's stock.
    match variant_id {
        Some(vid) => {
            conn.execute("UPDATE product_variants SET stock_qty = ?2 WHERE id = ?1", params![vid, new])?;
        }
        None => {
            conn.execute("UPDATE products SET stock_qty = ?2 WHERE id = ?1", params![product_id, new])?;
        }
    }
    insert_movement(conn, product_id, variant_id, delta, prev, new, reason, reference_id, note)
}

pub fn adjust_stock(conn: &Connection, adj: &StockAdjustment) -> AppResult<StockMovement> {
    if !MANUAL_REASONS.contains(&adj.reason.as_str()) {
        return Err(AppError::validation(format!("Unknown reason '{}'", adj.reason)));
    }
    if !adj.change_qty.is_finite() || adj.change_qty == 0.0 {
        return Err(AppError::validation("Enter a quantity to add or remove"));
    }
    apply_stock_change(
        conn,
        &adj.product_id,
        adj.variant_id.as_deref(),
        adj.change_qty,
        &adj.reason,
        "",
        adj.note.trim(),
        false,
    )
}

pub fn list_stock_movements(conn: &Connection, product_id: &str, limit: i64) -> AppResult<Vec<StockMovement>> {
    let mut stmt = conn.prepare(
        "SELECT id, product_id, variant_id, change_qty, previous_stock, new_stock, reason,
                reference_id, note, created_at
           FROM stock_movements WHERE product_id = ?1
          ORDER BY created_at DESC, rowid DESC LIMIT ?2",
    )?;
    let rows = stmt
        .query_map(params![product_id, limit], |r| {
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
    Ok(rows)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::db::Db;

    pub fn tea(stock: f64) -> ProductInput {
        ProductInput {
            name: "Masala Chai".into(),
            sku: "CHAI-1".into(),
            barcode: "8901234567890".into(),
            price: 30.0,
            category: "Beverages".into(),
            track_inventory: true,
            stock_qty: stock,
            ..Default::default()
        }
    }

    #[test]
    fn create_logs_opening_stock_and_edit_logs_adjustment() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let p = upsert_product(&conn, &tea(10.0)).unwrap();
        assert_eq!(p.stock_qty, 10.0);
        let edited = upsert_product(&conn, &ProductInput { id: Some(p.id.clone()), ..tea(7.0) }).unwrap();
        assert_eq!(edited.stock_qty, 7.0);
        let moves = list_stock_movements(&conn, &p.id, 10).unwrap();
        assert_eq!(moves.len(), 2);
        assert_eq!(moves[0].reason, "adjustment");
        assert_eq!(moves[0].change_qty, -3.0);
        assert_eq!(moves[1].reason, "restock");
    }

    #[test]
    fn duplicate_sku_and_barcode_rejected() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        upsert_product(&conn, &tea(1.0)).unwrap();
        let dup_sku = ProductInput { name: "Other".into(), barcode: "".into(), sku: "chai-1".into(), ..Default::default() };
        assert!(matches!(upsert_product(&conn, &dup_sku), Err(AppError::DuplicateEntry(_))));
        let dup_variant_barcode = ProductInput {
            name: "Other".into(),
            variants: vec![VariantInput { name: "Big".into(), barcode: "8901234567890".into(), ..Default::default() }],
            ..Default::default()
        };
        assert!(matches!(upsert_product(&conn, &dup_variant_barcode), Err(AppError::DuplicateEntry(_))));
    }

    #[test]
    fn find_by_code_prefers_variant() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let p = upsert_product(
            &conn,
            &ProductInput {
                name: "Pizza".into(),
                sku: "PZ".into(),
                variants: vec![
                    VariantInput { name: "Regular".into(), price: 199.0, barcode: "111".into(), ..Default::default() },
                    VariantInput { name: "Large".into(), price: 399.0, sku: "PZ-L".into(), ..Default::default() },
                ],
                ..Default::default()
            },
        )
        .unwrap();
        let m = find_by_code(&conn, "pz-l").unwrap().unwrap();
        assert_eq!(m.product.id, p.id);
        assert_eq!(m.variant_id.as_deref(), Some(p.variants[1].id.as_str()));
        let m = find_by_code(&conn, "PZ").unwrap().unwrap();
        assert!(m.variant_id.is_none());
        assert!(find_by_code(&conn, "nope").unwrap().is_none());
    }

    #[test]
    fn adjust_stock_blocks_negative() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let p = upsert_product(&conn, &tea(2.0)).unwrap();
        let adj = |q: f64| StockAdjustment {
            product_id: p.id.clone(),
            variant_id: None,
            change_qty: q,
            reason: "damage".into(),
            note: String::new(),
        };
        assert!(matches!(adjust_stock(&conn, &adj(-5.0)), Err(AppError::InsufficientStock(_))));
        let m = adjust_stock(&conn, &adj(-2.0)).unwrap();
        assert_eq!(m.new_stock, 0.0);
    }

    #[test]
    fn variant_removal_on_edit() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let mut input = ProductInput {
            name: "Fries".into(),
            variants: vec![
                VariantInput { name: "Small".into(), price: 80.0, ..Default::default() },
                VariantInput { name: "Large".into(), price: 120.0, ..Default::default() },
            ],
            ..Default::default()
        };
        let p = upsert_product(&conn, &input).unwrap();
        input.id = Some(p.id.clone());
        input.variants = vec![VariantInput { id: Some(p.variants[1].id.clone()), name: "Large".into(), price: 130.0, ..Default::default() }];
        let p2 = upsert_product(&conn, &input).unwrap();
        assert_eq!(p2.variants.len(), 1);
        assert_eq!(p2.variants[0].id, p.variants[1].id);
        assert_eq!(p2.variants[0].price, 130.0);
    }
}
