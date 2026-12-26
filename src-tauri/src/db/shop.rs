//! Shop profile (single row) and small key/value app settings.
//!
//! The profile is stored as one JSON document: new optional fields can be
//! added with `#[serde(default)]` without a schema migration.

use rusqlite::{params, Connection, OptionalExtension};

use super::now_rfc3339;
use crate::error::{AppError, AppResult};
use crate::models::ShopProfile;

pub fn get_shop_profile(conn: &Connection) -> AppResult<ShopProfile> {
    let json: Option<String> = conn
        .query_row("SELECT data_json FROM shop_profile WHERE id = 1", [], |r| r.get(0))
        .optional()?;
    match json {
        Some(j) => Ok(serde_json::from_str(&j)?),
        None => Ok(ShopProfile::default()),
    }
}

pub fn save_shop_profile(conn: &Connection, profile: &ShopProfile) -> AppResult<ShopProfile> {
    write_profile(conn, profile, "dirty", None)
}

/// Profile pulled from the cloud: stored as-is (keeping its timestamp) and not re-pushed.
pub fn save_synced_profile(conn: &Connection, profile: &ShopProfile) -> AppResult<ShopProfile> {
    let at = if profile.updated_at.is_empty() { None } else { Some(profile.updated_at.clone()) };
    let mut p = profile.clone();
    if p.name.trim().is_empty() {
        p.name = get_shop_profile(conn)?.name;
    }
    if p.name.trim().is_empty() {
        p.name = "My Shop".into();
    }
    write_profile(conn, &p, "synced", at)
}

fn write_profile(conn: &Connection, profile: &ShopProfile, status: &str, updated_at: Option<String>) -> AppResult<ShopProfile> {
    let mut p = profile.clone();
    p.name = p.name.trim().to_string();
    if p.name.is_empty() {
        return Err(AppError::validation("Shop name is required"));
    }
    if !(0.0..=100.0).contains(&p.tax_rate) {
        return Err(AppError::validation("Tax rate must be between 0 and 100"));
    }
    if p.paper_width != "58mm" && p.paper_width != "80mm" {
        p.paper_width = "58mm".into();
    }
    if p.stock_policy != "block" && p.stock_policy != "warn" {
        p.stock_policy = "warn".into();
    }
    if p.tax_label.trim().is_empty() {
        p.tax_label = "Tax".into();
    }
    if p.kitchen_slip_mode != "separate" {
        p.kitchen_slip_mode = "combined".into();
    }
    if p.default_customer_name.trim().is_empty() {
        p.default_customer_name = "Walk-in Customer".into();
    }
    if !p.packaging_charge.is_finite() || p.packaging_charge < 0.0 {
        p.packaging_charge = 0.0;
    }
    p.updated_at = updated_at.unwrap_or_else(now_rfc3339);
    let json = serde_json::to_string(&p)?;
    conn.execute(
        "INSERT INTO shop_profile (id, data_json, sync_status, updated_at, logo_base64) VALUES (1, ?1, ?4, ?2, ?3)
         ON CONFLICT(id) DO UPDATE SET
           data_json = excluded.data_json,
           sync_status = excluded.sync_status,
           updated_at = excluded.updated_at,
           logo_base64 = excluded.logo_base64",
        params![json, p.updated_at, p.logo_base64, status],
    )?;
    Ok(p)
}

pub fn get_setting(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row("SELECT value FROM app_settings WHERE key = ?1", [key], |r| r.get(0))
        .optional()?)
}

pub fn set_setting(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    #[test]
    fn defaults_then_roundtrip() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let mut p = get_shop_profile(&conn).unwrap();
        assert_eq!(p.paper_width, "58mm");
        p.name = "  Chai Point ".into();
        p.tax_rate = 5.0;
        save_shop_profile(&conn, &p).unwrap();
        let back = get_shop_profile(&conn).unwrap();
        assert_eq!(back.name, "Chai Point");
        assert_eq!(back.tax_rate, 5.0);
    }

    #[test]
    fn rejects_invalid_tax() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let p = ShopProfile { tax_rate: 150.0, ..Default::default() };
        assert!(matches!(save_shop_profile(&conn, &p), Err(AppError::Validation(_))));
    }
}
