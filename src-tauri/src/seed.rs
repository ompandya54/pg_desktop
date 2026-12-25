//! First-run demo catalogue (mirrors `demo_data_seeder_service.dart`, minus
//! the downloaded photos).

use rusqlite::Connection;

use crate::db::products::upsert_product;
use crate::error::{AppError, AppResult};
use crate::export::excel_csv::parse_variants;
use crate::models::ProductInput;
use crate::seed_food::FOOD_ITEMS;
use crate::seed_grocery::GROCERY_ITEMS;

pub fn seed_demo_data(conn: &Connection, replace: bool) -> AppResult<usize> {
    if replace {
        conn.execute_batch(
            "DELETE FROM stock_movements; DELETE FROM product_variants; DELETE FROM products;",
        )?;
    } else {
        let existing: i64 = conn.query_row("SELECT COUNT(*) FROM products WHERE is_deleted = 0", [], |r| r.get(0))?;
        if existing > 0 {
            return Err(AppError::validation(
                "Demo data can only be added to an empty catalogue. Use 'replace' to start over.",
            ));
        }
    }
    let mut n = 0;
    for (i, (name, price, category, sub, variants)) in FOOD_ITEMS.iter().enumerate() {
        let mut vs = parse_variants(variants, *price);
        for (j, v) in vs.iter_mut().enumerate() {
            v.sku = format!("FOO-{:03}-{}", i + 1, j + 1);
            v.cost_price = (v.price * 0.6).round();
        }
        upsert_product(
            conn,
            &ProductInput {
                name: name.to_string(),
                sku: format!("FOO-{:03}", i + 1),
                price: *price,
                cost_price: (*price * 0.6).round(),
                category: category.to_string(),
                sub_category: sub.to_string(),
                variants: vs,
                ..Default::default()
            },
        )?;
        n += 1;
    }
    for (name, price, cost, category, sub, sku, barcode, stock) in GROCERY_ITEMS {
        upsert_product(
            conn,
            &ProductInput {
                name: name.to_string(),
                sku: sku.to_string(),
                barcode: barcode.to_string(),
                price: *price,
                cost_price: *cost,
                category: category.to_string(),
                sub_category: sub.to_string(),
                unit: "pcs".into(),
                track_inventory: true,
                stock_qty: *stock,
                low_stock_threshold: 5.0,
                ..Default::default()
            },
        )?;
        n += 1;
    }
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{products::list_products, Db};

    #[test]
    fn seeds_once() {
        let db = Db::open_in_memory().unwrap();
        let n = db.transaction(|tx| seed_demo_data(tx, false)).unwrap();
        assert_eq!(n, 122);
        assert!(db.transaction(|tx| seed_demo_data(tx, false)).is_err());
        assert_eq!(db.transaction(|tx| seed_demo_data(tx, true)).unwrap(), 122);
        let products = list_products(&db.conn().unwrap(), true).unwrap();
        assert_eq!(products.len(), 122);
        let pizza = products.iter().find(|p| p.name == "Classic Margherita Pizza").unwrap();
        assert_eq!(pizza.variants.len(), 3);
        assert_eq!(pizza.variants[0].price, 199.0);
    }
}
