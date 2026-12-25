//! SQLite access: connection, pragmas and versioned migrations.
//!
//! A single connection behind a mutex is plenty for a single-till desktop POS
//! and keeps every multi-step write trivially serialised.

pub mod categories;
pub mod customers;
pub mod printers;
pub mod products;
pub mod sales;
pub mod shop;
pub mod sync;

use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use rusqlite::{Connection, Transaction};

use crate::error::{AppError, AppResult};

/// Ordered list of migrations. Never edit a shipped entry: append a new one.
/// `schema_version` records how many have been applied.
const MIGRATIONS: &[&str] = &[
    // 1 — initial v1 schema
    r#"
    CREATE TABLE shop_profile (
        id          INTEGER PRIMARY KEY CHECK (id = 1),
        data_json   TEXT NOT NULL
    );

    CREATE TABLE products (
        id                  TEXT PRIMARY KEY,
        name                TEXT NOT NULL,
        sku                 TEXT NOT NULL DEFAULT '',
        barcode             TEXT NOT NULL DEFAULT '',
        price               REAL NOT NULL DEFAULT 0,
        cost_price          REAL NOT NULL DEFAULT 0,
        category            TEXT NOT NULL DEFAULT 'General',
        sub_category        TEXT NOT NULL DEFAULT '',
        unit                TEXT NOT NULL DEFAULT 'item',
        image_path          TEXT NOT NULL DEFAULT '',
        track_inventory     INTEGER NOT NULL DEFAULT 0,
        stock_qty           REAL NOT NULL DEFAULT 0,
        low_stock_threshold REAL NOT NULL DEFAULT 0,
        is_active           INTEGER NOT NULL DEFAULT 1,
        is_deleted          INTEGER NOT NULL DEFAULT 0,
        created_at          TEXT NOT NULL,
        updated_at          TEXT NOT NULL
    );
    CREATE INDEX idx_products_name     ON products (name COLLATE NOCASE);
    CREATE INDEX idx_products_category ON products (category);
    CREATE INDEX idx_products_sku      ON products (sku)     WHERE sku <> '';
    CREATE INDEX idx_products_barcode  ON products (barcode) WHERE barcode <> '';

    CREATE TABLE product_variants (
        id                  TEXT PRIMARY KEY,
        product_id          TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
        name                TEXT NOT NULL,
        sku                 TEXT NOT NULL DEFAULT '',
        barcode             TEXT NOT NULL DEFAULT '',
        price               REAL NOT NULL DEFAULT 0,
        cost_price          REAL NOT NULL DEFAULT 0,
        stock_qty           REAL NOT NULL DEFAULT 0,
        low_stock_threshold REAL NOT NULL DEFAULT 0,
        sort_order          INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX idx_variants_product ON product_variants (product_id);
    CREATE INDEX idx_variants_sku     ON product_variants (sku)     WHERE sku <> '';
    CREATE INDEX idx_variants_barcode ON product_variants (barcode) WHERE barcode <> '';

    CREATE TABLE stock_movements (
        id             TEXT PRIMARY KEY,
        product_id     TEXT NOT NULL,
        variant_id     TEXT,
        change_qty     REAL NOT NULL,
        previous_stock REAL NOT NULL,
        new_stock      REAL NOT NULL,
        reason         TEXT NOT NULL,
        reference_id   TEXT NOT NULL DEFAULT '',
        note           TEXT NOT NULL DEFAULT '',
        created_at     TEXT NOT NULL
    );
    CREATE INDEX idx_movements_product ON stock_movements (product_id, created_at);

    CREATE TABLE sales_records (
        id              TEXT PRIMARY KEY,
        bill_number     TEXT NOT NULL,
        bill_date       TEXT NOT NULL,
        created_at      TEXT NOT NULL,
        customer_name   TEXT NOT NULL DEFAULT '',
        customer_phone  TEXT NOT NULL DEFAULT '',
        subtotal        REAL NOT NULL,
        discount_amount REAL NOT NULL DEFAULT 0,
        tax_rate        REAL NOT NULL DEFAULT 0,
        tax_label       TEXT NOT NULL DEFAULT 'Tax',
        tax_inclusive   INTEGER NOT NULL DEFAULT 0,
        tax_amount      REAL NOT NULL DEFAULT 0,
        total_amount    REAL NOT NULL,
        payment_method  TEXT NOT NULL DEFAULT 'cash',
        items_json      TEXT NOT NULL,
        shop_json       TEXT NOT NULL DEFAULT '{}'
    );
    -- DDMM<seq> repeats every year, so uniqueness is per calendar date.
    CREATE UNIQUE INDEX idx_sales_bill ON sales_records (bill_date, bill_number);
    CREATE INDEX idx_sales_created ON sales_records (created_at);

    CREATE TABLE printers (
        id              TEXT PRIMARY KEY,
        name            TEXT NOT NULL,
        connection_type TEXT NOT NULL,
        address         TEXT NOT NULL DEFAULT '',
        baud_rate       INTEGER NOT NULL DEFAULT 9600,
        paper_width     TEXT NOT NULL DEFAULT '58mm',
        is_default      INTEGER NOT NULL DEFAULT 0,
        auto_cut        INTEGER NOT NULL DEFAULT 1,
        open_drawer     INTEGER NOT NULL DEFAULT 0,
        created_at      TEXT NOT NULL
    );

    CREATE TABLE app_settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    "#,
    // 2 — customers, categories, partial-pay/credit columns, sync_queue & sync metadata
    r#"
    CREATE TABLE customers (
        id           TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        phone        TEXT NOT NULL DEFAULT '',
        email        TEXT NOT NULL DEFAULT '',
        address      TEXT NOT NULL DEFAULT '',
        notes        TEXT NOT NULL DEFAULT '',
        due_balance  REAL NOT NULL DEFAULT 0,
        total_spent  REAL NOT NULL DEFAULT 0,
        visit_count  INTEGER NOT NULL DEFAULT 0,
        is_deleted   INTEGER NOT NULL DEFAULT 0,
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL,
        sync_status  TEXT NOT NULL DEFAULT 'dirty'
    );
    CREATE INDEX idx_customers_name  ON customers (name COLLATE NOCASE);
    CREATE INDEX idx_customers_phone ON customers (phone) WHERE phone <> '';

    ALTER TABLE sales_records ADD COLUMN paid_amount REAL NOT NULL DEFAULT 0;
    ALTER TABLE sales_records ADD COLUMN customer_id TEXT NOT NULL DEFAULT '';
    ALTER TABLE sales_records ADD COLUMN sync_status TEXT NOT NULL DEFAULT 'dirty';
    ALTER TABLE sales_records ADD COLUMN updated_at  TEXT NOT NULL DEFAULT '';
    UPDATE sales_records SET paid_amount = total_amount WHERE payment_method <> 'credit';
    UPDATE sales_records SET updated_at = created_at WHERE updated_at = '';

    CREATE TABLE categories (
        id           TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        color_hex    TEXT NOT NULL DEFAULT '#1976d2',
        sort_order   INTEGER NOT NULL DEFAULT 0,
        is_deleted   INTEGER NOT NULL DEFAULT 0,
        updated_at   TEXT NOT NULL,
        sync_status  TEXT NOT NULL DEFAULT 'dirty'
    );
    CREATE INDEX idx_categories_name ON categories (name COLLATE NOCASE);

    CREATE TABLE subcategories (
        id           TEXT PRIMARY KEY,
        category_id  TEXT NOT NULL REFERENCES categories (id) ON DELETE CASCADE,
        name         TEXT NOT NULL,
        sort_order   INTEGER NOT NULL DEFAULT 0,
        is_deleted   INTEGER NOT NULL DEFAULT 0,
        updated_at   TEXT NOT NULL,
        sync_status  TEXT NOT NULL DEFAULT 'dirty'
    );
    CREATE INDEX idx_subcategories_cat ON subcategories (category_id);

    ALTER TABLE products        ADD COLUMN sync_status  TEXT NOT NULL DEFAULT 'dirty';
    ALTER TABLE products        ADD COLUMN image_base64 TEXT NOT NULL DEFAULT '';
    ALTER TABLE stock_movements ADD COLUMN sync_status  TEXT NOT NULL DEFAULT 'dirty';
    ALTER TABLE stock_movements ADD COLUMN updated_at   TEXT NOT NULL DEFAULT '';
    UPDATE stock_movements SET updated_at = created_at WHERE updated_at = '';
    ALTER TABLE shop_profile    ADD COLUMN sync_status  TEXT NOT NULL DEFAULT 'dirty';
    ALTER TABLE shop_profile    ADD COLUMN updated_at   TEXT NOT NULL DEFAULT '';
    ALTER TABLE shop_profile    ADD COLUMN logo_base64  TEXT NOT NULL DEFAULT '';

    CREATE TABLE sync_queue (
        id           TEXT PRIMARY KEY,
        entity_type  TEXT NOT NULL,
        entity_id    TEXT NOT NULL,
        action       TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '',
        retry_count  INTEGER NOT NULL DEFAULT 0,
        created_at   TEXT NOT NULL
    );
    CREATE UNIQUE INDEX idx_sync_queue_entity ON sync_queue (entity_type, entity_id);
    CREATE INDEX idx_sync_queue_created ON sync_queue (created_at);
    "#,
];

pub struct Db {
    conn: Mutex<Connection>,
}

impl Db {
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        Self::init(conn)
    }

    pub fn open_in_memory() -> AppResult<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(mut conn: Connection) -> AppResult<Self> {
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        migrate(&mut conn)?;
        Ok(Self { conn: Mutex::new(conn) })
    }

    pub fn conn(&self) -> AppResult<MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|_| AppError::Internal("Database lock poisoned".into()))
    }

    /// Run `f` inside a transaction; commits on `Ok`, rolls back on `Err`.
    pub fn transaction<T>(&self, f: impl FnOnce(&Transaction) -> AppResult<T>) -> AppResult<T> {
        let mut conn = self.conn()?;
        let tx = conn.transaction()?;
        let out = f(&tx)?; // dropping `tx` on error rolls back
        tx.commit()?;
        Ok(out)
    }
}

fn migrate(conn: &mut Connection) -> AppResult<()> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL);")?;
    let current: i64 = conn
        .query_row("SELECT MAX(version) FROM schema_version", [], |r| r.get::<_, Option<i64>>(0))?
        .unwrap_or(0);

    for (idx, sql) in MIGRATIONS.iter().enumerate() {
        let version = idx as i64 + 1;
        if version <= current {
            continue;
        }
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.execute("INSERT INTO schema_version (version) VALUES (?1)", [version])?;
        tx.commit()?;
        log::info!("Applied database migration v{version}");
    }
    Ok(())
}

pub fn now_rfc3339() -> String {
    chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, false)
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrations_are_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("t.db");
        drop(Db::open(&path).unwrap());
        let db = Db::open(&path).unwrap(); // re-open must not re-run v1
        let n: i64 = db
            .conn()
            .unwrap()
            .query_row("SELECT COUNT(*) FROM schema_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, MIGRATIONS.len() as i64);
        let mode: String = db
            .conn()
            .unwrap()
            .query_row("PRAGMA journal_mode", [], |r| r.get(0))
            .unwrap();
        assert_eq!(mode.to_lowercase(), "wal");
    }

    #[test]
    fn v2_tables_and_sync_queue_work() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        for table in ["customers", "categories", "subcategories", "sync_queue"] {
            let exists: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?1",
                    [table],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(exists, 1, "missing table {table}");
        }
        sync::enqueue_sync(&conn, "product", "p1", "upsert", r#"{"id":"p1"}"#).unwrap();
        sync::enqueue_sync(&conn, "product", "p1", "upsert", r#"{"id":"p1","v":2}"#).unwrap();
        let items = sync::list_sync_queue(&conn, 10).unwrap();
        assert_eq!(items.len(), 1);
        assert!(items[0].payload_json.contains("\"v\":2"));
        sync::mark_queue_items_synced(&conn, &[items[0].id.clone()]).unwrap();
        assert_eq!(sync::count_pending_sync(&conn).unwrap(), 0);
    }
}
