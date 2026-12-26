pub mod billing;
pub mod commands;
pub mod db;
pub mod error;
pub mod export;
pub mod models;
pub mod printer;
pub mod seed;
mod seed_food;
mod seed_grocery;
pub mod storekit;

use std::sync::Arc;

use tauri::Manager;
use tauri_plugin_log::{RotationStrategy, Target, TargetKind};

use commands::AppState;

const DB_FILE: &str = "printigo_pos.db";
/// Bundle identifier and database name used before the Printigo rebrand.
const LEGACY_IDENTIFIER: &str = "com.codehabit.receiptprinter";
const LEGACY_DB_FILE: &str = "receipt_pos.db";

/// One-time move of a ReceiptPrint install's data (database + images) into the
/// Printigo data folder. Runs only while the new folder has no database yet;
/// the old folder is left untouched as a fallback.
fn migrate_legacy_data_dir(data_dir: &std::path::Path) {
    if data_dir.join(DB_FILE).exists() {
        return;
    }
    let Some(legacy) = data_dir.parent().map(|p| p.join(LEGACY_IDENTIFIER)) else { return };
    if !legacy.join(LEGACY_DB_FILE).exists() {
        return;
    }
    match copy_dir(&legacy, data_dir) {
        Ok(()) => {
            for suffix in ["", "-wal", "-shm"] {
                let from = data_dir.join(format!("{LEGACY_DB_FILE}{suffix}"));
                if from.exists() {
                    let _ = std::fs::rename(&from, data_dir.join(format!("{DB_FILE}{suffix}")));
                }
            }
            log::info!("Migrated ReceiptPrint data from {}", legacy.display());
        }
        Err(e) => log::error!("Could not migrate ReceiptPrint data from {}: {e}", legacy.display()),
    }
}

fn copy_dir(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else if !target.exists() {
            std::fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir { file_name: Some("printigo".into()) }),
                ])
                .level(log::LevelFilter::Info)
                .max_file_size(2_000_000)
                .rotation_strategy(RotationStrategy::KeepSome(5))
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_deep_link::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            migrate_legacy_data_dir(&data_dir);
            let db_path = data_dir.join(DB_FILE);
            let db = db::Db::open(&db_path).map_err(|e| {
                log::error!("Failed to open database at {}: {e}", db_path.display());
                Box::<dyn std::error::Error>::from(e.to_string())
            })?;
            log::info!("Database ready at {}", db_path.display());
            app.manage(AppState { db: Arc::new(db), data_dir });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::seed_demo_data,
            commands::get_shop_profile,
            commands::save_shop_profile,
            commands::import_image,
            commands::import_image_bundle,
            commands::read_image,
            commands::list_products,
            commands::list_categories,
            commands::upsert_product,
            commands::delete_products,
            commands::set_products_active,
            commands::find_product_by_code,
            commands::adjust_stock,
            commands::list_stock_movements,
            commands::create_sale,
            commands::list_sales,
            commands::get_sale,
            commands::update_sale_payment,
            commands::void_sale,
            commands::delete_sales,
            commands::peek_bill_number,
            commands::list_khata_summaries,
            commands::list_khata_entries,
            commands::save_khata_entry,
            commands::delete_khata_entry,
            commands::list_tables,
            commands::save_table,
            commands::delete_table,
            commands::reorder_tables,
            commands::list_held_orders,
            commands::hold_order,
            commands::remove_held_order,
            commands::list_printers,
            commands::save_printer,
            commands::delete_printer,
            commands::set_default_printer,
            commands::list_serial_ports,
            commands::list_system_printers,
            commands::scan_bluetooth,
            commands::connect_bluetooth,
            commands::test_print,
            commands::print_sale,
            commands::printer_status,
            commands::get_setting,
            commands::set_setting,
            commands::get_settings_batch,
            commands::set_settings_batch,
            commands::sync_collect_outbox,
            commands::sync_mark_pushed,
            commands::sync_apply_inbox,
            commands::count_pending_sync,
            commands::mark_all_dirty,
            commands::wipe_business_data,
            commands::list_category_records,
            commands::upsert_category,
            commands::delete_category,
            commands::upsert_subcategory,
            commands::delete_subcategory,
            commands::list_customers,
            commands::upsert_customer,
            commands::receive_customer_payment,
            commands::delete_customer,
            commands::rename_customer,
            commands::open_external_url,
            commands::open_print_preview,
            commands::save_sale_pdf,
            commands::save_statement_pdf,
            commands::save_dues_report_pdf,
            commands::save_sales_statement_pdf,
            commands::save_download,
            commands::print_kot,
            commands::start_oauth_listener,
            commands::is_mac_app_store,
            commands::storekit_fetch_product,
            commands::storekit_purchase,
            commands::storekit_restore,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Printigo");
}
