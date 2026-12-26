//! SQLite access: connection, pragmas and versioned migrations.
//!
//! A single connection behind a mutex is plenty for a single-till desktop POS
//! and keeps every multi-step write trivially serialised.

pub mod categories;
pub mod customers;
pub mod held_orders;
pub mod khata;
pub mod printers;
pub mod products;
pub mod sales;
pub mod shop;
pub mod sync;
pub mod tables;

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
    // 3 — Printigo backend parity: per-product tax/MRP, split/credit/packaging sales,
    //     khata ledger, dining tables, held orders, server ids & delete tombstones.
    //     Local tax rates stay PERCENT (converted to decimals only on the wire).
    r#"
    ALTER TABLE products ADD COLUMN mrp       REAL;
    ALTER TABLE products ADD COLUMN tax_rate  REAL;
    ALTER TABLE products ADD COLUMN image_url TEXT NOT NULL DEFAULT '';
    ALTER TABLE products ADD COLUMN server_id TEXT NOT NULL DEFAULT '';
    ALTER TABLE product_variants ADD COLUMN server_id TEXT NOT NULL DEFAULT '';
    CREATE INDEX idx_products_server ON products (server_id) WHERE server_id <> '';

    ALTER TABLE sales_records ADD COLUMN discount_kind       TEXT NOT NULL DEFAULT 'flat';
    ALTER TABLE sales_records ADD COLUMN discount_value      REAL NOT NULL DEFAULT 0;
    ALTER TABLE sales_records ADD COLUMN packaging_charge    REAL NOT NULL DEFAULT 0;
    ALTER TABLE sales_records ADD COLUMN split_payments_json TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE sales_records ADD COLUMN khata_due_amount    REAL NOT NULL DEFAULT 0;
    ALTER TABLE sales_records ADD COLUMN table_or_token      TEXT NOT NULL DEFAULT '';
    ALTER TABLE sales_records ADD COLUMN order_channel       TEXT NOT NULL DEFAULT 'direct';
    ALTER TABLE sales_records ADD COLUMN external_order_id   TEXT NOT NULL DEFAULT '';
    ALTER TABLE sales_records ADD COLUMN is_voided           INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE sales_records ADD COLUMN server_id           TEXT NOT NULL DEFAULT '';
    CREATE INDEX idx_sales_sync ON sales_records (sync_status) WHERE sync_status <> 'synced';
    -- Another device can briefly hold the same bill number (the cloud renames one
    -- of them on push), so the local index can no longer be unique.
    DROP INDEX idx_sales_bill;
    CREATE INDEX idx_sales_bill ON sales_records (bill_date, bill_number);

    -- Legacy desktop payment methods → Printigo payment modes. Part-paid credit
    -- bills become a Cash + Credit split, exactly like mobile.
    UPDATE sales_records SET khata_due_amount = ROUND(MAX(total_amount - paid_amount, 0), 2)
     WHERE lower(payment_method) = 'credit';
    UPDATE sales_records
       SET split_payments_json = json_array(
             json_object('mode', 'Cash', 'amount', ROUND(paid_amount, 2)),
             json_object('mode', 'Credit / Due', 'amount', khata_due_amount)),
           payment_method = 'Split'
     WHERE lower(payment_method) = 'credit' AND paid_amount > 0.004 AND khata_due_amount > 0.004;
    UPDATE sales_records SET payment_method = CASE lower(payment_method)
        WHEN 'cash' THEN 'Cash' WHEN 'card' THEN 'Card' WHEN 'upi' THEN 'UPI / QR'
        WHEN 'credit' THEN 'Credit / Due' ELSE payment_method END;

    CREATE TABLE khata_entries (
        id             TEXT PRIMARY KEY,
        customer_key   TEXT NOT NULL,
        customer_name  TEXT NOT NULL,
        customer_phone TEXT NOT NULL DEFAULT '',
        type           TEXT NOT NULL CHECK (type IN ('debit', 'credit')),
        amount         REAL NOT NULL,
        note           TEXT NOT NULL DEFAULT '',
        bill_number    TEXT NOT NULL DEFAULT '',
        date           TEXT NOT NULL,
        updated_at     TEXT NOT NULL,
        is_deleted     INTEGER NOT NULL DEFAULT 0,
        sync_status    TEXT NOT NULL DEFAULT 'dirty',
        server_id      TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX idx_khata_customer ON khata_entries (customer_key, date);
    CREATE INDEX idx_khata_bill ON khata_entries (bill_number) WHERE bill_number <> '';

    -- Remaining dues of old credit bills become khata debits (one per bill).
    INSERT INTO khata_entries (id, customer_key, customer_name, customer_phone, type, amount, note,
                               bill_number, date, updated_at)
    SELECT 'khata_' || id,
           CASE WHEN trim(customer_phone) <> '' THEN trim(customer_phone) ELSE lower(trim(customer_name)) END,
           CASE WHEN trim(customer_name) <> '' THEN trim(customer_name) ELSE trim(customer_phone) END,
           trim(customer_phone), 'debit', khata_due_amount, 'Bill ' || bill_number, bill_number,
           created_at, created_at
      FROM sales_records
     WHERE khata_due_amount > 0.004 AND (trim(customer_name) <> '' OR trim(customer_phone) <> '');

    CREATE TABLE dining_tables (
        id               TEXT PRIMARY KEY,
        name             TEXT NOT NULL,
        section          TEXT NOT NULL DEFAULT 'Main Hall',
        seats            INTEGER NOT NULL DEFAULT 4,
        sort_order       INTEGER NOT NULL DEFAULT 0,
        status           TEXT NOT NULL DEFAULT 'available',
        active_bill_json TEXT,
        printed_kot_json TEXT NOT NULL DEFAULT '{}',
        kot_count        INTEGER NOT NULL DEFAULT 0,
        occupied_at      TEXT,
        note             TEXT NOT NULL DEFAULT '',
        updated_at       TEXT NOT NULL,
        is_deleted       INTEGER NOT NULL DEFAULT 0,
        sync_status      TEXT NOT NULL DEFAULT 'dirty',
        server_id        TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX idx_tables_sort ON dining_tables (sort_order, name);

    CREATE TABLE held_orders (
        id              TEXT PRIMARY KEY,
        tag             TEXT NOT NULL,
        note            TEXT NOT NULL DEFAULT '',
        bill_json       TEXT NOT NULL,
        item_count      REAL NOT NULL DEFAULT 0,
        estimated_total REAL NOT NULL DEFAULT 0,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL,
        is_deleted      INTEGER NOT NULL DEFAULT 0,
        sync_status     TEXT NOT NULL DEFAULT 'dirty',
        server_id       TEXT NOT NULL DEFAULT ''
    );

    -- Deletes waiting to be pushed (`/sync/push` deleted: [{ entity, id }]).
    CREATE TABLE sync_tombstones (
        entity     TEXT NOT NULL,
        ref        TEXT NOT NULL,
        deleted_at TEXT NOT NULL,
        PRIMARY KEY (entity, ref)
    );

    -- First contact with the Printigo backend: everything is pushed once.
    -- Stock history stays local (products carry their current stock instead).
    UPDATE products        SET sync_status = 'dirty' WHERE sync_status <> 'deleted';
    UPDATE sales_records   SET sync_status = 'dirty';
    UPDATE categories      SET sync_status = 'dirty' WHERE sync_status <> 'deleted';
    UPDATE subcategories   SET sync_status = 'dirty' WHERE sync_status <> 'deleted';
    UPDATE shop_profile    SET sync_status = 'dirty';
    UPDATE stock_movements SET sync_status = 'synced';
    DELETE FROM sync_queue;
    DELETE FROM app_settings WHERE key LIKE 'sync.%' OR key LIKE 'firebase.%';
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
    fn v3_tables_exist_and_legacy_credit_is_backfilled() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        for table in ["customers", "categories", "khata_entries", "dining_tables", "held_orders", "sync_tombstones"] {
            let exists: i64 = conn
                .query_row("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?1", [table], |r| r.get(0))
                .unwrap();
            assert_eq!(exists, 1, "missing table {table}");
        }
        assert_eq!(sync::count_pending(&conn).unwrap(), 0);
    }

    /// A ReceiptPrint (v2) database with old data upgrades cleanly to v3.
    #[test]
    fn v2_database_upgrades_with_backfill() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE schema_version (version INTEGER NOT NULL);").unwrap();
        for (i, sql) in MIGRATIONS[..2].iter().enumerate() {
            conn.execute_batch(sql).unwrap();
            conn.execute("INSERT INTO schema_version (version) VALUES (?1)", [i as i64 + 1]).unwrap();
        }
        let sale = |id: &str, bill: &str, method: &str, total: f64, paid: f64, name: &str| {
            conn.execute(
                "INSERT INTO sales_records (id, bill_number, bill_date, created_at, customer_name, subtotal, total_amount,
                    payment_method, items_json, paid_amount, updated_at)
                 VALUES (?1, ?2, '2026-12-01', '2026-12-01T10:00:00+05:30', ?6, ?4, ?4, ?3, '[]', ?5, '2026-12-01T10:00:00+05:30')",
                rusqlite::params![id, bill, method, total, paid, name],
            )
            .unwrap();
        };
        sale("s1", "261201-001", "cash", 100.0, 100.0, "");
        sale("s2", "261201-002", "credit", 80.0, 0.0, "Ravi");
        sale("s3", "261201-003", "credit", 90.0, 40.0, "Asha");
        sale("s4", "261201-004", "upi", 50.0, 50.0, "");
        migrate(&mut conn).unwrap();

        let row = |id: &str| -> (String, f64, String) {
            conn.query_row(
                "SELECT payment_method, khata_due_amount, split_payments_json FROM sales_records WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap()
        };
        assert_eq!(row("s1").0, "Cash");
        assert_eq!(row("s4").0, "UPI / QR");
        assert_eq!((row("s2").0.as_str(), row("s2").1), ("Credit / Due", 80.0));
        let s3 = row("s3");
        assert_eq!((s3.0.as_str(), s3.1), ("Split", 50.0));
        let splits: serde_json::Value = serde_json::from_str(&s3.2).unwrap();
        assert_eq!(splits, serde_json::json!([{ "mode": "Cash", "amount": 40.0 }, { "mode": "Credit / Due", "amount": 50.0 }]));

        let dues: Vec<(String, f64)> = conn
            .prepare("SELECT customer_key, amount FROM khata_entries WHERE type = 'debit' ORDER BY customer_key")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(dues, vec![("asha".to_string(), 50.0), ("ravi".to_string(), 80.0)]);
        // Everything goes up once on first sync.
        assert_eq!(sync::count_pending(&conn).unwrap(), 4 + 2);
    }
}
