//! Printer dispatch: pick the transport for a saved printer config.

pub mod bluetooth;
pub mod escpos;
pub mod os_print;
pub mod pdf;
pub mod serial;
pub mod tcp;

use crate::error::{AppError, AppResult};
use crate::models::PrinterConfig;

/// BLE device id for a `bluetooth` printer using Bluetooth Low Energy.
fn ble_address(printer: &PrinterConfig) -> Option<&str> {
    (printer.connection_type == "bluetooth" && printer.address.starts_with(bluetooth::BLE_PREFIX))
        .then_some(printer.address.as_str())
}

/// Serial port of a classic (paired, SPP) Bluetooth printer.
fn spp_port(address: &str) -> AppResult<&str> {
    address
        .strip_prefix(bluetooth::SPP_PREFIX)
        .filter(|p| !p.is_empty())
        .ok_or_else(|| AppError::validation("Choose a Bluetooth printer"))
}

/// Send already-built ESC/POS bytes to `printer`. Blocking: call from a
/// worker thread (`spawn_blocking`) so the UI never freezes. BLE printers
/// are async-only; use [`send_async`].
pub fn send(printer: &PrinterConfig, job_name: &str, bytes: &[u8]) -> AppResult<()> {
    match printer.connection_type.as_str() {
        "tcp" => tcp::send(&printer.address, bytes),
        "serial" => serial::send(&printer.address, printer.baud_rate, bytes),
        "system" => os_print::send_raw(&printer.address, job_name, bytes),
        "bluetooth" if ble_address(printer).is_none() => {
            serial::send(spp_port(&printer.address)?, printer.baud_rate, bytes)
        }
        "bluetooth" => Err(AppError::Internal("BLE printers must be sent with send_async".into())),
        "os" => Err(AppError::validation(
            "This printer uses the system print dialog; it is printed from the app window.",
        )),
        other => Err(AppError::validation(format!("Unknown printer type '{other}'"))),
    }
}

/// Lightweight reachability check for the status indicator. Blocking.
pub fn probe(printer: &PrinterConfig) -> AppResult<()> {
    match printer.connection_type.as_str() {
        "tcp" => tcp::probe(&printer.address),
        "serial" => serial::probe(&printer.address),
        "system" => os_print::probe(&printer.address),
        "bluetooth" if ble_address(printer).is_none() => serial::probe(spp_port(&printer.address)?),
        _ => Ok(()),
    }
}

/// [`send`] for any printer type, off the async runtime's worker threads.
pub async fn send_async(printer: PrinterConfig, job_name: String, bytes: Vec<u8>) -> AppResult<()> {
    if let Some(addr) = ble_address(&printer) {
        return bluetooth::send(addr, &bytes).await;
    }
    tauri::async_runtime::spawn_blocking(move || send(&printer, &job_name, &bytes))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

/// [`probe`] for any printer type.
pub async fn probe_async(printer: PrinterConfig) -> AppResult<()> {
    if let Some(addr) = ble_address(&printer) {
        return bluetooth::probe(addr).await;
    }
    tauri::async_runtime::spawn_blocking(move || probe(&printer))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}
