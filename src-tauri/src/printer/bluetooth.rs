//! Bluetooth thermal printers.
//!
//! Two flavours are supported, both stored as connection type `bluetooth`:
//! - `ble:<device id>`: Bluetooth Low Energy printers (most cheap 58 mm
//!   "BT" printers). Scanned and driven directly through `btleplug`.
//! - `spp:<port>`: classic Bluetooth printers paired in the OS, which then
//!   expose a serial port (`COM5`, `/dev/cu.Printer`). Sent through `serial.rs`.
//!
//! BLE connections are slow to set up (1–3 s), so the last one is kept open
//! and reused for the next receipt.

use std::time::Duration;

use btleplug::api::{Central, CharPropFlags, Characteristic, Manager as _, Peripheral as _, ScanFilter, WriteType};
use btleplug::platform::{Adapter, Manager, Peripheral};
use serde::Serialize;
use tokio::sync::{Mutex, OnceCell};
use uuid::Uuid;

use crate::error::{AppError, AppResult};

pub const BLE_PREFIX: &str = "ble:";
pub const SPP_PREFIX: &str = "spp:";

/// Write characteristics used by common thermal-printer modules, preferred
/// over the generic "first writable characteristic" fallback.
const KNOWN_WRITE_CHARS: &[u128] = &[
    0x0000_2af1_0000_1000_8000_0080_5f9b_34fb, // service 18F0 (generic Chinese printers)
    0x4953_5343_8841_43f4_a8d4_ecbe_3472_9bb3, // Microchip / ISSC transparent UART
    0xbef8_d6c9_9c21_4c9e_b632_bd58_c100_9f9f, // service E7810A71 (Peripage, MTP)
    0x0000_ff02_0000_1000_8000_0080_5f9b_34fb, // service FF00
    0x0000_ffe1_0000_1000_8000_0080_5f9b_34fb, // HM-10 style FFE0
];

/// Standard GATT services that never carry print data.
const SKIP_SERVICES: &[u128] = &[
    0x0000_1800_0000_1000_8000_0080_5f9b_34fb, // Generic Access
    0x0000_1801_0000_1000_8000_0080_5f9b_34fb, // Generic Attribute
    0x0000_180a_0000_1000_8000_0080_5f9b_34fb, // Device Information
    0x0000_180f_0000_1000_8000_0080_5f9b_34fb, // Battery
];

const PRINTER_SERVICES: &[u128] = &[
    0x0000_18f0_0000_1000_8000_0080_5f9b_34fb,
    0x4953_5343_fe7d_4ae5_8fa9_9faf_d205_e455,
    0xe781_0a71_73ae_499d_8c15_faa9_aef0_c3f2,
    0x0000_ff00_0000_1000_8000_0080_5f9b_34fb,
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BleDevice {
    /// Value to store as the printer address (`ble:<id>`).
    pub address: String,
    pub name: String,
    pub rssi: Option<i16>,
    /// Name or advertised services look like a receipt printer.
    pub likely_printer: bool,
}

struct Link {
    id: String,
    peripheral: Peripheral,
    ch: Characteristic,
}

static ADAPTER: OnceCell<Adapter> = OnceCell::const_new();
static LINK: Mutex<Option<Link>> = Mutex::const_new(None);
/// Serialises scans so two callers never fight over the radio.
static SCAN: Mutex<()> = Mutex::const_new(());

fn ble_err(e: btleplug::Error) -> AppError {
    match e {
        btleplug::Error::PermissionDenied => {
            AppError::Printer("Bluetooth permission denied. Allow Bluetooth access for ReceiptPrint - POS in system settings.".into())
        }
        btleplug::Error::NoAdapterAvailable => no_adapter(),
        btleplug::Error::DeviceNotFound | btleplug::Error::NotConnected => {
            AppError::PrinterUnreachable("Bluetooth printer is off or out of range".into())
        }
        other => AppError::Printer(format!("Bluetooth: {other}")),
    }
}

fn no_adapter() -> AppError {
    AppError::PrinterUnreachable("No Bluetooth adapter found. Turn Bluetooth on and try again.".into())
}

async fn adapter() -> AppResult<&'static Adapter> {
    ADAPTER
        .get_or_try_init(|| async {
            let manager = Manager::new().await.map_err(ble_err)?;
            manager.adapters().await.map_err(ble_err)?.into_iter().next().ok_or_else(no_adapter)
        })
        .await
}

fn uuid_in(u: &Uuid, list: &[u128]) -> bool {
    list.contains(&u.as_u128())
}

fn looks_like_printer(name: &str, services: &[Uuid]) -> bool {
    let n = name.to_ascii_lowercase();
    const HINTS: &[&str] = &["print", "pos", "thermal", "receipt", "pt-", "mpt", "mtp", "rpp", "xp-", "gp-", "zj", "bluetooth printer", "inner"];
    HINTS.iter().any(|h| n.contains(h)) || services.iter().any(|s| uuid_in(s, PRINTER_SERVICES))
}

/// Scan for nearby BLE devices for `secs` seconds. Named devices only;
/// likely printers first, then by signal strength.
pub async fn scan(secs: u64) -> AppResult<Vec<BleDevice>> {
    let _guard = SCAN.lock().await;
    let adapter = adapter().await?;
    adapter.start_scan(ScanFilter::default()).await.map_err(ble_err)?;
    tokio::time::sleep(Duration::from_secs(secs.clamp(2, 15))).await;
    let peripherals = adapter.peripherals().await.map_err(ble_err);
    let _ = adapter.stop_scan().await;

    let mut out = Vec::new();
    for p in peripherals? {
        let Ok(Some(props)) = p.properties().await else { continue };
        let Some(name) = props.local_name.or(props.advertisement_name).filter(|n| !n.trim().is_empty()) else {
            continue;
        };
        out.push(BleDevice {
            address: format!("{BLE_PREFIX}{}", p.id()),
            likely_printer: looks_like_printer(&name, &props.services),
            name,
            rssi: props.rssi,
        });
    }
    out.sort_by(|a, b| {
        b.likely_printer
            .cmp(&a.likely_printer)
            .then(b.rssi.unwrap_or(i16::MIN).cmp(&a.rssi.unwrap_or(i16::MIN)))
            .then(a.name.cmp(&b.name))
    });
    Ok(out)
}

/// Find a peripheral by id: already-known devices first, else scan briefly.
async fn find(id: &str) -> AppResult<Peripheral> {
    let adapter = adapter().await?;
    let lookup = || async {
        adapter
            .peripherals()
            .await
            .map(|ps| ps.into_iter().find(|p| p.id().to_string().eq_ignore_ascii_case(id)))
            .map_err(ble_err)
    };
    if let Some(p) = lookup().await? {
        return Ok(p);
    }
    let _guard = SCAN.lock().await;
    adapter.start_scan(ScanFilter::default()).await.map_err(ble_err)?;
    let mut found = None;
    for _ in 0..16 {
        tokio::time::sleep(Duration::from_millis(500)).await;
        if let Some(p) = lookup().await? {
            found = Some(p);
            break;
        }
    }
    let _ = adapter.stop_scan().await;
    found.ok_or_else(|| AppError::PrinterUnreachable("Bluetooth printer not found. Make sure it is on and nearby.".into()))
}

fn pick_write_char(p: &Peripheral) -> Option<Characteristic> {
    let writable = |c: &Characteristic| {
        c.properties.intersects(CharPropFlags::WRITE | CharPropFlags::WRITE_WITHOUT_RESPONSE)
    };
    let chars: Vec<Characteristic> = p.characteristics().into_iter().filter(writable).collect();
    for known in KNOWN_WRITE_CHARS {
        if let Some(c) = chars.iter().find(|c| c.uuid.as_u128() == *known) {
            return Some(c.clone());
        }
    }
    chars.into_iter().find(|c| !uuid_in(&c.service_uuid, SKIP_SERVICES))
}

async fn open_link(id: &str) -> AppResult<Link> {
    let peripheral = find(id).await?;
    if !peripheral.is_connected().await.unwrap_or(false) {
        peripheral.connect_with_timeout(Duration::from_secs(10)).await.map_err(ble_err)?;
    }
    peripheral.discover_services_with_timeout(Duration::from_secs(10)).await.map_err(ble_err)?;
    let ch = pick_write_char(&peripheral).ok_or_else(|| {
        AppError::Printer("This Bluetooth device has no printable channel. Is it a receipt printer?".into())
    })?;
    log::info!("Bluetooth printer {id} connected (char {}, mtu {})", ch.uuid, peripheral.mtu());
    Ok(Link { id: id.to_string(), peripheral, ch })
}

/// Returns the open link for `id`, connecting if needed.
async fn ensure_link<'a>(slot: &'a mut Option<Link>, id: &str) -> AppResult<&'a Link> {
    let reusable = match slot.as_ref() {
        Some(l) if l.id.eq_ignore_ascii_case(id) => l.peripheral.is_connected().await.unwrap_or(false),
        _ => false,
    };
    if !reusable {
        if let Some(old) = slot.take() {
            let _ = old.peripheral.disconnect().await;
        }
        *slot = Some(open_link(id).await?);
    }
    Ok(slot.as_ref().expect("link was just set"))
}

async fn write_all(link: &Link, bytes: &[u8]) -> AppResult<()> {
    // Prefer WriteWithResponse when supported: on macOS CoreBluetooth, btleplug
    // does not wait for `canSendWriteWithoutResponse`, so WithoutResponse can
    // silently drop packets mid-receipt when the printer's buffer fills up.
    let with_response = link.ch.properties.contains(CharPropFlags::WRITE);
    let kind = if with_response { WriteType::WithResponse } else { WriteType::WithoutResponse };
    let mtu_cap = if with_response { 64 } else { 20 };
    let chunk = (link.peripheral.mtu().saturating_sub(3) as usize).clamp(20, mtu_cap);
    for (i, part) in bytes.chunks(chunk).enumerate() {
        tokio::time::timeout(Duration::from_secs(5), link.peripheral.write(&link.ch, part, kind))
            .await
            .map_err(|_| AppError::Printer("Bluetooth printer stopped responding mid-print".into()))?
            .map_err(ble_err)?;
        let delay_ms = if with_response {
            if i % 16 == 15 { 35 } else { 10 }
        } else if i % 10 == 9 {
            60
        } else {
            30
        };
        tokio::time::sleep(Duration::from_millis(delay_ms)).await;
    }
    Ok(())
}

fn device_id(address: &str) -> AppResult<&str> {
    address
        .strip_prefix(BLE_PREFIX)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::validation("Choose a Bluetooth printer"))
}

/// Send ESC/POS bytes to a BLE printer.
pub async fn send(address: &str, bytes: &[u8]) -> AppResult<()> {
    let id = device_id(address)?;
    let job = async {
        let mut slot = LINK.lock().await;
        let link = ensure_link(&mut slot, id).await?;
        match write_all(link, bytes).await {
            Ok(()) => Ok(()),
            Err(first) => {
                // A stale link fails on the first write; reconnect once.
                // Anything else is reported rather than risking a double print.
                if link.peripheral.is_connected().await.unwrap_or(false) {
                    return Err(first);
                }
                log::warn!("Bluetooth printer {id} dropped, reconnecting: {first}");
                *slot = None;
                let link = ensure_link(&mut slot, id).await?;
                write_all(link, bytes).await
            }
        }
    };
    tokio::time::timeout(Duration::from_secs(90), job)
        .await
        .map_err(|_| AppError::Printer("Bluetooth printer timed out".into()))?
}

/// Status check: connected link, or the printer is advertising nearby.
pub async fn probe(address: &str) -> AppResult<()> {
    let id = device_id(address)?;
    {
        let slot = LINK.lock().await;
        if let Some(l) = slot.as_ref().filter(|l| l.id.eq_ignore_ascii_case(id)) {
            if l.peripheral.is_connected().await.unwrap_or(false) {
                return Ok(());
            }
        }
    }
    find(id).await.map(|_| ())
}

/// Connect now so the first receipt prints without a delay.
pub async fn connect(address: &str) -> AppResult<()> {
    let id = device_id(address)?;
    let mut slot = LINK.lock().await;
    ensure_link(&mut slot, id).await.map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn printer_name_hints() {
        assert!(looks_like_printer("MPT-II", &[]));
        assert!(looks_like_printer("BlueTooth Printer", &[]));
        assert!(!looks_like_printer("Galaxy Buds", &[]));
        let svc = Uuid::from_u128(PRINTER_SERVICES[0]);
        assert!(looks_like_printer("XYZ", &[svc]));
    }

    #[test]
    fn device_id_requires_prefix() {
        assert_eq!(device_id("ble:AA:BB").unwrap(), "AA:BB");
        assert!(device_id("spp:COM5").is_err());
        assert!(device_id("ble:").is_err());
    }
}
