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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir { file_name: Some("receipt-print".into()) }),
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
            let db_path = data_dir.join("receipt_pos.db");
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
            commands::list_sync_queue,
            commands::count_pending_sync,
            commands::mark_queue_items_synced,
            commands::mark_all_dirty,
            commands::apply_sync_pull,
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
            commands::start_oauth_listener,
            commands::is_mac_app_store,
            commands::storekit_fetch_product,
            commands::storekit_purchase,
            commands::storekit_restore,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ReceiptPrint - POS");
}
