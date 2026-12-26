//! Tauri IPC commands exposed to React (`src/services/api.ts`).
//!
//! Every command is `async` so it runs off the main thread; blocking printer
//! I/O additionally goes through `spawn_blocking`.

use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use base64::Engine;
use serde::Serialize;
use tauri::{Emitter, State};

use crate::db::{categories, customers, held_orders, khata, printers, products, sales, shop, sync, tables, Db};
use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::printer::{self, escpos};

pub struct AppState {
    pub db: Arc<Db>,
    pub data_dir: PathBuf,
}

impl AppState {
    /// Resolve a stored relative path (e.g. `images/logo.png`) inside the
    /// app-data dir, refusing anything that could escape it.
    fn resolve_data_path(&self, rel: &str) -> AppResult<PathBuf> {
        let p = Path::new(rel);
        if p.is_absolute() || p.components().any(|c| !matches!(c, Component::Normal(_))) {
            return Err(AppError::validation("Invalid file path"));
        }
        Ok(self.data_dir.join(p))
    }
}

type Cmd<T> = Result<T, AppError>;

// ------------------------------------------------------------------ app

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: String,
    data_dir: String,
}

#[tauri::command]
pub async fn app_info(app: tauri::AppHandle, state: State<'_, AppState>) -> Cmd<AppInfo> {
    Ok(AppInfo {
        version: app.package_info().version.to_string(),
        data_dir: state.data_dir.display().to_string(),
    })
}

#[tauri::command]
pub async fn seed_demo_data(state: State<'_, AppState>, replace: bool) -> Cmd<usize> {
    state.db.transaction(|tx| crate::seed::seed_demo_data(tx, replace))
}

// ----------------------------------------------------------------- shop

#[tauri::command]
pub async fn get_shop_profile(state: State<'_, AppState>) -> Cmd<ShopProfile> {
    shop::get_shop_profile(&*state.db.conn()?)
}

#[tauri::command]
pub async fn save_shop_profile(state: State<'_, AppState>, profile: ShopProfile) -> Cmd<ShopProfile> {
    shop::save_shop_profile(&*state.db.conn()?, &profile)
}

/// Copy a user-picked image into app data as a normalised PNG (max 512 px)
/// and return its relative path.
#[tauri::command]
pub async fn import_image(state: State<'_, AppState>, source_path: String, kind: String) -> Cmd<String> {
    let data_dir = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || -> AppResult<String> {
        let img = image::open(&source_path).map_err(|e| AppError::Image(format!("Could not open image: {e}")))?;
        let img = if img.width() > 512 || img.height() > 512 {
            img.resize(512, 512, image::imageops::FilterType::Lanczos3)
        } else {
            img
        };
        let rel = match kind.as_str() {
            "logo" => "images/logo.png".to_string(),
            _ => format!("images/products/{}.png", crate::db::new_id()),
        };
        let dest = data_dir.join(&rel);
        std::fs::create_dir_all(dest.parent().unwrap())?;
        img.save_with_format(&dest, image::ImageFormat::Png)
            .map_err(|e| AppError::Image(e.to_string()))?;
        Ok(rel)
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedImageBundle {
    pub rel_path: String,
    pub image_base64: String,
}

/// Helper: compress an image to max 400x400 JPEG Base64 (~15–25 KB) for Spark-safe sync.
pub fn compress_to_jpeg_base64(img: &image::DynamicImage) -> AppResult<String> {
    let thumb = if img.width() > 400 || img.height() > 400 {
        img.resize(400, 400, image::imageops::FilterType::Lanczos3)
    } else {
        img.clone()
    };
    let rgb = thumb.to_rgb8();
    let mut buf = std::io::Cursor::new(Vec::new());
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, 72);
    encoder
        .encode_image(&rgb)
        .map_err(|e| AppError::Image(e.to_string()))?;
    let bytes = buf.into_inner();
    Ok(format!(
        "data:image/jpeg;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

/// Import an image: saves a crisp 512px PNG locally and returns both `relPath`
/// and a compressed <= 400px JPEG `imageBase64` (small enough to sync).
#[tauri::command]
pub async fn import_image_bundle(
    state: State<'_, AppState>,
    source_path: String,
    kind: String,
) -> Cmd<ImportedImageBundle> {
    let data_dir = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || -> AppResult<ImportedImageBundle> {
        let img = image::open(&source_path)
            .map_err(|e| AppError::Image(format!("Could not open image: {e}")))?;
        let image_base64 = compress_to_jpeg_base64(&img)?;
        let local_img = if img.width() > 512 || img.height() > 512 {
            img.resize(512, 512, image::imageops::FilterType::Lanczos3)
        } else {
            img
        };
        let rel_path = match kind.as_str() {
            "logo" => "images/logo.png".to_string(),
            _ => format!("images/products/{}.png", crate::db::new_id()),
        };
        let dest = data_dir.join(&rel_path);
        std::fs::create_dir_all(dest.parent().unwrap())?;
        local_img
            .save_with_format(&dest, image::ImageFormat::Png)
            .map_err(|e| AppError::Image(e.to_string()))?;
        Ok(ImportedImageBundle {
            rel_path,
            image_base64,
        })
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Returns a `data:` URL so the webview can show app-data images without
/// widening the asset-protocol scope.
#[tauri::command]
pub async fn read_image(state: State<'_, AppState>, rel_path: String) -> Cmd<String> {
    let path = state.resolve_data_path(&rel_path)?;
    let bytes = std::fs::read(&path)?;
    let mime = if rel_path.ends_with(".jpg") || rel_path.ends_with(".jpeg") { "image/jpeg" } else { "image/png" };
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

// ------------------------------------------------------------- products

#[tauri::command]
pub async fn list_products(state: State<'_, AppState>, include_inactive: bool) -> Cmd<Vec<Product>> {
    products::list_products(&*state.db.conn()?, include_inactive)
}

#[tauri::command]
pub async fn list_categories(state: State<'_, AppState>) -> Cmd<Vec<String>> {
    products::list_categories(&*state.db.conn()?)
}

#[tauri::command]
pub async fn upsert_product(state: State<'_, AppState>, input: ProductInput) -> Cmd<Product> {
    state.db.transaction(|tx| products::upsert_product(tx, &input))
}

#[tauri::command]
pub async fn delete_products(state: State<'_, AppState>, ids: Vec<String>) -> Cmd<products::DeleteOutcome> {
    state.db.transaction(|tx| products::delete_products(tx, &ids))
}

#[tauri::command]
pub async fn set_products_active(state: State<'_, AppState>, ids: Vec<String>, active: bool) -> Cmd<usize> {
    state.db.transaction(|tx| products::set_products_active(tx, &ids, active))
}

#[tauri::command]
pub async fn find_product_by_code(state: State<'_, AppState>, code: String) -> Cmd<Option<CodeMatch>> {
    products::find_by_code(&*state.db.conn()?, &code)
}

#[tauri::command]
pub async fn adjust_stock(state: State<'_, AppState>, adjustment: StockAdjustment) -> Cmd<StockMovement> {
    state.db.transaction(|tx| products::adjust_stock(tx, &adjustment))
}

#[tauri::command]
pub async fn list_stock_movements(state: State<'_, AppState>, product_id: String, limit: Option<i64>) -> Cmd<Vec<StockMovement>> {
    products::list_stock_movements(&*state.db.conn()?, &product_id, limit.unwrap_or(200))
}

// ---------------------------------------------------------------- sales

#[tauri::command]
pub async fn create_sale(state: State<'_, AppState>, input: CheckoutInput) -> Cmd<SaleRecord> {
    let sale = state.db.transaction(|tx| sales::create_sale(tx, &input))?;
    log::info!("Sale {} saved: {} items, total {}", sale.bill_number, sale.items.len(), sale.total_amount);
    Ok(sale)
}

#[tauri::command]
pub async fn list_sales(state: State<'_, AppState>, filter: SalesFilter) -> Cmd<Vec<SaleRecord>> {
    sales::list_sales(&*state.db.conn()?, &filter)
}

#[tauri::command]
pub async fn get_sale(state: State<'_, AppState>, id: String) -> Cmd<SaleRecord> {
    sales::get_sale(&*state.db.conn()?, &id)
}

#[tauri::command]
pub async fn update_sale_payment(
    state: State<'_, AppState>,
    id: String,
    payment_method: String,
    split_payments: Option<Vec<SplitPayment>>,
) -> Cmd<SaleRecord> {
    let splits = split_payments.unwrap_or_default();
    let sale = state.db.transaction(|tx| sales::update_sale_payment(tx, &id, &payment_method, &splits))?;
    log::info!("Sale {} payment updated to {}", sale.bill_number, sale.payment_method);
    Ok(sale)
}

#[tauri::command]
pub async fn void_sale(state: State<'_, AppState>, id: String, restock: bool) -> Cmd<SaleRecord> {
    let sale = state.db.transaction(|tx| sales::void_sale(tx, &id, restock))?;
    log::info!("Sale {} voided (restock: {restock})", sale.bill_number);
    Ok(sale)
}

#[tauri::command]
pub async fn delete_sales(state: State<'_, AppState>, ids: Vec<String>) -> Cmd<usize> {
    state.db.transaction(|tx| sales::delete_sales(tx, &ids))
}

#[tauri::command]
pub async fn peek_bill_number(state: State<'_, AppState>) -> Cmd<String> {
    sales::peek_bill_number(&*state.db.conn()?)
}

// ---------------------------------------------------------------- khata

#[tauri::command]
pub async fn list_khata_summaries(state: State<'_, AppState>) -> Cmd<Vec<KhataSummary>> {
    khata::list_summaries(&*state.db.conn()?)
}

#[tauri::command]
pub async fn list_khata_entries(state: State<'_, AppState>, customer_key: String) -> Cmd<Vec<KhataEntry>> {
    khata::list_entries(&*state.db.conn()?, &customer_key)
}

#[tauri::command]
pub async fn save_khata_entry(state: State<'_, AppState>, input: khata::KhataInput) -> Cmd<KhataEntry> {
    state.db.transaction(|tx| khata::save_entry(tx, &input))
}

#[tauri::command]
pub async fn delete_khata_entry(state: State<'_, AppState>, id: String) -> Cmd<()> {
    state.db.transaction(|tx| khata::delete_entry(tx, &id))
}

// ------------------------------------------------------ tables & held

#[tauri::command]
pub async fn list_tables(state: State<'_, AppState>) -> Cmd<Vec<DiningTable>> {
    tables::list_tables(&*state.db.conn()?)
}

#[tauri::command]
pub async fn save_table(state: State<'_, AppState>, table: DiningTable) -> Cmd<DiningTable> {
    state.db.transaction(|tx| tables::save_table(tx, &table))
}

#[tauri::command]
pub async fn delete_table(state: State<'_, AppState>, id: String) -> Cmd<()> {
    state.db.transaction(|tx| tables::delete_table(tx, &id))
}

#[tauri::command]
pub async fn reorder_tables(state: State<'_, AppState>, ids: Vec<String>) -> Cmd<()> {
    state.db.transaction(|tx| tables::reorder_tables(tx, &ids))
}

#[tauri::command]
pub async fn list_held_orders(state: State<'_, AppState>) -> Cmd<Vec<HeldOrder>> {
    held_orders::list_held(&*state.db.conn()?)
}

#[tauri::command]
pub async fn hold_order(state: State<'_, AppState>, order: HeldOrder) -> Cmd<HeldOrder> {
    state.db.transaction(|tx| held_orders::hold_order(tx, &order))
}

#[tauri::command]
pub async fn remove_held_order(state: State<'_, AppState>, id: String) -> Cmd<()> {
    state.db.transaction(|tx| held_orders::remove_held(tx, &id))
}

// ------------------------------------------------------------- printers

#[tauri::command]
pub async fn list_printers(state: State<'_, AppState>) -> Cmd<Vec<PrinterConfig>> {
    printers::list_printers(&*state.db.conn()?)
}

#[tauri::command]
pub async fn save_printer(state: State<'_, AppState>, input: PrinterInput) -> Cmd<PrinterConfig> {
    state.db.transaction(|tx| printers::save_printer(tx, &input))
}

#[tauri::command]
pub async fn delete_printer(state: State<'_, AppState>, id: String) -> Cmd<()> {
    state.db.transaction(|tx| printers::delete_printer(tx, &id))
}

#[tauri::command]
pub async fn set_default_printer(state: State<'_, AppState>, id: String) -> Cmd<()> {
    state.db.transaction(|tx| printers::set_default_printer(tx, &id))
}

#[tauri::command]
pub async fn list_serial_ports() -> Cmd<Vec<printer::serial::SerialPortInfo>> {
    tauri::async_runtime::spawn_blocking(printer::serial::list_ports)
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn list_system_printers() -> Cmd<Vec<String>> {
    tauri::async_runtime::spawn_blocking(printer::os_print::list_system_printers)
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Scan for nearby Bluetooth Low Energy printers.
#[tauri::command]
pub async fn scan_bluetooth(seconds: Option<u64>) -> Cmd<Vec<printer::bluetooth::BleDevice>> {
    printer::bluetooth::scan(seconds.unwrap_or(6)).await
}

/// Connect to a Bluetooth LE printer now (keeps the link open for printing).
#[tauri::command]
pub async fn connect_bluetooth(address: String) -> Cmd<()> {
    printer::bluetooth::connect(&address).await
}

fn pick_printer(db: &Db, printer_id: Option<&str>) -> AppResult<PrinterConfig> {
    let conn = db.conn()?;
    match printer_id {
        Some(id) => printers::get_printer(&conn, id),
        None => printers::default_printer(&conn)?
            .ok_or_else(|| AppError::not_found("No printer set up yet. Add one in Settings → Printers.")),
    }
}

async fn send_blocking(printer: PrinterConfig, job: String, bytes: Vec<u8>) -> AppResult<()> {
    printer::send_async(printer, job, bytes).await
}

fn connection_label(t: &str) -> &'static str {
    match t {
        "tcp" => "Network",
        "serial" => "Serial / USB",
        "system" => "System printer",
        "bluetooth" => "Bluetooth",
        _ => "Print dialog",
    }
}

#[tauri::command]
pub async fn test_print(state: State<'_, AppState>, printer_id: String) -> Cmd<()> {
    let p = pick_printer(&state.db, Some(&printer_id))?;
    let bytes = escpos::test_receipt(&p.name, connection_label(&p.connection_type), escpos::Paper::parse(&p.paper_width), p.auto_cut);
    send_blocking(p, "Test print".into(), bytes).await
}

/// Print (or reprint) a saved sale. Uses the default printer when
/// `printer_id` is omitted.
#[tauri::command]
pub async fn print_sale(state: State<'_, AppState>, sale_id: String, printer_id: Option<String>) -> Cmd<()> {
    let p = pick_printer(&state.db, printer_id.as_deref())?;
    let (sale, profile) = {
        let conn = state.db.conn()?;
        (sales::get_sale(&conn, &sale_id)?, shop::get_shop_profile(&conn)?)
    };
    let logo = match &profile.logo_path {
        Some(rel) => Some(state.resolve_data_path(rel)?).filter(|p| p.exists()),
        None => None,
    };
    let bytes = escpos::bill_receipt(
        &sale,
        &escpos::ReceiptOptions {
            paper: escpos::Paper::parse(&p.paper_width),
            logo: logo.as_deref(),
            auto_cut: p.auto_cut,
            open_drawer: p.open_drawer,
        },
    );
    send_blocking(p, format!("Bill {}", sale.bill_number), bytes).await?;
    log::info!("Printed bill {}", sale.bill_number);
    Ok(())
}

/// Print a kitchen order ticket for the given items (new items since the last KOT).
#[tauri::command]
pub async fn print_kot(state: State<'_, AppState>, input: escpos::KotInput, printer_id: Option<String>) -> Cmd<()> {
    if input.items.is_empty() {
        return Err(AppError::validation("No new items for the kitchen"));
    }
    let p = pick_printer(&state.db, printer_id.as_deref())?;
    let bytes = escpos::kot_ticket(&input, escpos::Paper::parse(&p.paper_width), p.auto_cut);
    let title = if input.table_or_token.is_empty() { "KOT".to_string() } else { format!("KOT {}", input.table_or_token) };
    send_blocking(p, title, bytes).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterStatus {
    /// `none` | `online` | `offline` | `dialog`
    state: String,
    printer: Option<PrinterConfig>,
    message: Option<String>,
}

#[tauri::command]
pub async fn printer_status(state: State<'_, AppState>) -> Cmd<PrinterStatus> {
    let printer = printers::default_printer(&*state.db.conn()?)?;
    let Some(p) = printer else {
        return Ok(PrinterStatus { state: "none".into(), printer: None, message: None });
    };
    if p.connection_type == "os" {
        return Ok(PrinterStatus { state: "dialog".into(), printer: Some(p), message: None });
    }
    let result = printer::probe_async(p.clone()).await;
    Ok(match result {
        Ok(()) => PrinterStatus { state: "online".into(), printer: Some(p), message: None },
        Err(e) => PrinterStatus { state: "offline".into(), printer: Some(p), message: Some(e.to_string()) },
    })
}

// ------------------------------------------------ settings & sync queue

#[tauri::command]
pub async fn get_setting(state: State<'_, AppState>, key: String) -> Cmd<Option<String>> {
    shop::get_setting(&*state.db.conn()?, &key)
}

#[tauri::command]
pub async fn set_setting(state: State<'_, AppState>, key: String, value: String) -> Cmd<()> {
    shop::set_setting(&*state.db.conn()?, &key, &value)
}

#[tauri::command]
pub async fn get_settings_batch(
    state: State<'_, AppState>,
    keys: Vec<String>,
) -> Cmd<HashMap<String, String>> {
    sync::get_settings_batch(&*state.db.conn()?, &keys)
}

#[tauri::command]
pub async fn set_settings_batch(
    state: State<'_, AppState>,
    entries: HashMap<String, String>,
) -> Cmd<()> {
    state.db.transaction(|tx| sync::set_settings_batch(tx, &entries))
}

#[tauri::command]
pub async fn sync_collect_outbox(state: State<'_, AppState>, limit: Option<i64>) -> Cmd<sync::SyncOutbox> {
    sync::collect_outbox(&*state.db.conn()?, limit.unwrap_or(500))
}

#[tauri::command]
pub async fn sync_mark_pushed(state: State<'_, AppState>, ack: sync::PushedAck) -> Cmd<usize> {
    state.db.transaction(|tx| sync::mark_pushed(tx, &ack))
}

#[tauri::command]
pub async fn sync_apply_inbox(state: State<'_, AppState>, inbox: sync::SyncInbox) -> Cmd<sync::ApplyResult> {
    state.db.transaction(|tx| sync::apply_inbox(tx, &inbox))
}

#[tauri::command]
pub async fn count_pending_sync(state: State<'_, AppState>) -> Cmd<i64> {
    sync::count_pending(&*state.db.conn()?)
}

#[tauri::command]
pub async fn mark_all_dirty(state: State<'_, AppState>) -> Cmd<()> {
    state.db.transaction(|tx| sync::mark_all_dirty(tx))
}

#[tauri::command]
pub async fn wipe_business_data(state: State<'_, AppState>) -> Cmd<()> {
    log::warn!("Wiping local business data (account switch)");
    state.db.transaction(|tx| sync::wipe_business_data(tx))
}

// ------------------------------------------------ categories & subcategories

#[tauri::command]
pub async fn list_category_records(state: State<'_, AppState>) -> Cmd<Vec<categories::CategoryRecord>> {
    categories::list_category_records(&*state.db.conn()?)
}

#[tauri::command]
pub async fn upsert_category(
    state: State<'_, AppState>,
    id: Option<String>,
    name: String,
    color_hex: Option<String>,
    sort_order: Option<i64>,
) -> Cmd<categories::CategoryRecord> {
    state
        .db
        .transaction(|tx| categories::upsert_category(tx, id, &name, color_hex, sort_order))
}

#[tauri::command]
pub async fn delete_category(state: State<'_, AppState>, id: String) -> Cmd<()> {
    state.db.transaction(|tx| categories::delete_category(tx, &id))
}

#[tauri::command]
pub async fn upsert_subcategory(
    state: State<'_, AppState>,
    id: Option<String>,
    category_id: String,
    name: String,
    sort_order: Option<i64>,
) -> Cmd<categories::SubcategoryRecord> {
    state
        .db
        .transaction(|tx| categories::upsert_subcategory(tx, id, &category_id, &name, sort_order))
}

#[tauri::command]
pub async fn delete_subcategory(state: State<'_, AppState>, id: String) -> Cmd<()> {
    state.db.transaction(|tx| categories::delete_subcategory(tx, &id))
}

// ------------------------------------------------ customers

#[tauri::command]
pub async fn list_customers(state: State<'_, AppState>) -> Cmd<Vec<customers::CustomerLedger>> {
    customers::list_customers(&*state.db.conn()?)
}

#[tauri::command]
pub async fn upsert_customer(
    state: State<'_, AppState>,
    input: customers::CustomerInput,
) -> Cmd<customers::CustomerLedger> {
    state.db.transaction(|tx| customers::upsert_customer(tx, &input))
}

#[tauri::command]
pub async fn receive_customer_payment(
    state: State<'_, AppState>,
    customer_name: String,
    customer_phone: String,
    amount: f64,
    note: Option<String>,
) -> Cmd<customers::SettlementResult> {
    let note = note.unwrap_or_default();
    state
        .db
        .transaction(|tx| customers::receive_customer_payment(tx, &customer_name, &customer_phone, amount, &note))
}

#[tauri::command]
pub async fn delete_customer(
    state: State<'_, AppState>,
    customer_name: String,
    customer_phone: String,
) -> Cmd<()> {
    state
        .db
        .transaction(|tx| customers::delete_customer(tx, &customer_name, &customer_phone))
}

#[tauri::command]
pub async fn rename_customer(
    state: State<'_, AppState>,
    old_name: String,
    old_phone: String,
    new_name: String,
    new_phone: String,
) -> Cmd<()> {
    state
        .db
        .transaction(|tx| customers::rename_customer(tx, &old_name, &old_phone, &new_name, &new_phone))
}

// ------------------------------------------------ external URL & OAuth

#[tauri::command]
pub async fn open_external_url(url: String) -> Cmd<()> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
        return Err(AppError::validation("Only http/https URLs can be opened"));
    }
    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open").arg(trimmed).status();
    #[cfg(target_os = "windows")]
    // Not `cmd /C start`: cmd treats `&` in query strings as a command separator.
    let status = std::process::Command::new("rundll32.exe").args(["url.dll,FileProtocolHandler", trimmed]).status();
    #[cfg(all(unix, not(target_os = "macos")))]
    let status = std::process::Command::new("xdg-open").arg(trimmed).status();

    let status = status.map_err(|e| AppError::Internal(format!("Failed to open browser: {e}")))?;
    if !status.success() {
        return Err(AppError::Internal("Browser exited with an error".into()));
    }
    Ok(())
}

/// Write a receipt/statement HTML document to a temp file and open it in the
/// system browser with an auto-print trigger so macOS/Windows native Print &
/// "Save as PDF" dialogs work reliably (WKWebView ignores `window.print()`).
#[tauri::command]
pub async fn open_print_preview(html: String) -> Cmd<()> {
    let injected = if html.contains("</body>") {
        html.replacen(
            "</body>",
            r#"<script>window.addEventListener("load",function(){setTimeout(function(){window.print();},180);});</script></body>"#,
            1,
        )
    } else {
        format!(
            r#"{html}<script>window.addEventListener("load",function(){{setTimeout(function(){{window.print();}},180);}});</script>"#
        )
    };
    let path = std::env::temp_dir().join("receipt-print-preview.html");
    std::fs::write(&path, injected.as_bytes())
        .map_err(|e| AppError::Internal(format!("Could not write print preview: {e}")))?;

    #[cfg(target_os = "macos")]
    let status = std::process::Command::new("open").arg(&path).status();
    #[cfg(target_os = "windows")]
    let status = std::process::Command::new("cmd")
        .args(["/C", "start", "", &path.to_string_lossy()])
        .status();
    #[cfg(all(unix, not(target_os = "macos")))]
    let status = std::process::Command::new("xdg-open").arg(&path).status();

    let status = status.map_err(|e| AppError::Internal(format!("Failed to open print preview: {e}")))?;
    if !status.success() {
        return Err(AppError::Internal("Print preview browser exited with an error".into()));
    }
    Ok(())
}

fn sanitize_filename_part(s: &str) -> String {
    let clean: String = s
        .trim()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    let collapsed = clean.trim_matches('-');
    if collapsed.is_empty() { "file".into() } else { collapsed.to_string() }
}

fn write_download_pdf(app: &tauri::AppHandle, filename: &str, bytes: &[u8]) -> AppResult<String> {
    use tauri::Manager;
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().desktop_dir())
        .map_err(|e| AppError::Internal(format!("Could not locate Downloads folder: {e}")))?;
    std::fs::create_dir_all(&dir)
        .map_err(|e| AppError::Internal(format!("Could not create Downloads folder: {e}")))?;
    let path = dir.join(filename);
    std::fs::write(&path, bytes)
        .map_err(|e| AppError::Internal(format!("Could not save PDF: {e}")))?;
    Ok(path.to_string_lossy().to_string())
}

/// Render a receipt PDF and save it directly into the user's Downloads folder
/// (e.g. `~/Downloads/Bill-261224-007.pdf`), returning the saved path.
#[tauri::command]
pub async fn save_sale_pdf(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    sale_id: String,
    paper: String,
) -> Cmd<String> {
    let sale = {
        let conn = state.db.conn()?;
        sales::get_sale(&conn, &sale_id)?
    };
    let bytes = printer::pdf::render_receipt_pdf(&sale, printer::escpos::Paper::parse(&paper));
    let safe_bill = sanitize_filename_part(&sale.bill_number);
    write_download_pdf(&app, &format!("Bill-{safe_bill}.pdf"), &bytes)
}

#[tauri::command]
pub async fn save_statement_pdf(
    app: tauri::AppHandle,
    input: printer::pdf::StatementPdfInput,
) -> Cmd<String> {
    let safe_name = sanitize_filename_part(&input.customer_name);
    let bytes = printer::pdf::render_statement_pdf(&input);
    write_download_pdf(&app, &format!("Statement-{safe_name}.pdf"), &bytes)
}

#[tauri::command]
pub async fn save_dues_report_pdf(
    app: tauri::AppHandle,
    input: printer::pdf::DuesReportPdfInput,
) -> Cmd<String> {
    let bytes = printer::pdf::render_dues_report_pdf(&input);
    write_download_pdf(&app, "Customer-Dues-Report.pdf", &bytes)
}

#[tauri::command]
pub async fn save_sales_statement_pdf(
    app: tauri::AppHandle,
    input: printer::pdf::SalesStatementPdfInput,
) -> Cmd<String> {
    let safe_period = sanitize_filename_part(&input.period_label);
    let bytes = printer::pdf::render_sales_statement_pdf(&input);
    write_download_pdf(&app, &format!("Sales-Statement-{safe_period}.pdf"), &bytes)
}

/// Save a downloaded file (e.g. the cloud `.printigobackup`) into Downloads.
/// Only a plain file name is accepted; the bytes come base64-encoded.
#[tauri::command]
pub async fn save_download(app: tauri::AppHandle, filename: String, base64_data: String) -> Cmd<String> {
    use base64::Engine;
    let (stem, ext) = filename.rsplit_once('.').unwrap_or((filename.as_str(), "bin"));
    let ext: String = ext.chars().filter(|c| c.is_ascii_alphanumeric()).take(16).collect();
    let name = format!("{}.{}", sanitize_filename_part(stem), if ext.is_empty() { "bin" } else { &ext });
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_data.trim())
        .map_err(|_| AppError::validation("Invalid file data"))?;
    write_download_pdf(&app, &name, &bytes)
}

/// Bind a loopback HTTP listener on `127.0.0.1:<port>` for desktop Google OAuth.
/// Returns the chosen port immediately and emits `oauth-callback` with the
/// raw query string when the browser redirects to `/callback?...`.
#[tauri::command]
pub async fn start_oauth_listener(app: tauri::AppHandle) -> Cmd<u16> {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use tauri::Manager;

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| AppError::Internal(format!("OAuth listener failed: {e}")))?;
    let port = listener
        .local_addr()
        .map_err(|e| AppError::Internal(e.to_string()))?
        .port();

    std::thread::spawn(move || {
        let _ = listener.set_nonblocking(false);
        if let Ok((mut stream, _)) = listener.accept() {
            let mut buf = [0u8; 8192];
            let n = stream.read(&mut buf).unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]);
            let first_line = req.lines().next().unwrap_or("");
            let path = first_line.split_whitespace().nth(1).unwrap_or("");
            let query = if let Some((_, body)) = req.split_once("\r\n\r\n") {
                if !body.trim().is_empty() {
                    body.trim().to_string()
                } else {
                    path.split_once('?').map(|(_, q)| q.to_string()).unwrap_or_default()
                }
            } else {
                path.split_once('?').map(|(_, q)| q.to_string()).unwrap_or_default()
            };

            let is_error = query.contains("error=");
            let heading = if is_error {
                "Cancelled"
            } else {
                "Sign-in complete"
            };
            let accent = if is_error { "#dc2626" } else { "#059669" };
            let badge = if is_error { "&#10005;" } else { "&#10003;" };
            let html = format!(
                "<!doctype html><html><head><title>Printigo — {heading}</title><script>if(window.history&&window.history.replaceState){{window.history.replaceState(null,\"\",\"/callback\");}}setTimeout(function(){{window.location.href=\"printigo://return\";}},120);</script></head><body style='font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#fffbfb;color:#1f1215'><div style='text-align:center;padding:36px 40px;background:#fff;border-radius:16px;box-shadow:0 8px 30px rgba(0,0,0,0.08);max-width:380px'><div style='width:52px;height:52px;border-radius:999px;background:{accent}1a;color:{accent};display:inline-flex;align-items:center;justify-content:center;font-size:24px;font-weight:700;margin-bottom:14px'>{badge}</div><h2 style='margin:0 0 8px;font-size:20px'>{heading}</h2><p style='margin:0 0 14px;color:#475569;font-size:14px;line-height:1.5'>You should be redirected back to <b>Printigo</b>.</p><a href='printigo://return' style='color:#ea335d;font-size:13px;font-weight:600;text-decoration:none'>Click here if not working</a></div></body></html>"
            );
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                html.len(),
                html
            );
            let _ = stream.write_all(resp.as_bytes());
            let _ = stream.flush();
            let _ = app.emit("oauth-callback", query);
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }
    });

    Ok(port)
}

// ------------------------------------------------ Mac App Store StoreKit 2

#[tauri::command]
pub async fn is_mac_app_store() -> Cmd<bool> {
    Ok(crate::storekit::is_mac_app_store_build())
}

#[tauri::command]
pub async fn storekit_fetch_product(product_id: String) -> Cmd<crate::storekit::StoreKitProduct> {
    tauri::async_runtime::spawn_blocking(move || crate::storekit::fetch_product(&product_id))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn storekit_purchase(product_id: String) -> Cmd<crate::storekit::StoreKitPurchaseResult> {
    tauri::async_runtime::spawn_blocking(move || crate::storekit::purchase_product(&product_id))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn storekit_restore(product_id: String) -> Cmd<Option<crate::storekit::StoreKitPurchaseResult>> {
    tauri::async_runtime::spawn_blocking(move || crate::storekit::restore_purchases(&product_id))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}
