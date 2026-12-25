//! USB-to-serial / COM-port printers.

use std::io::Write;
use std::time::Duration;

use serde::Serialize;

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialPortInfo {
    pub name: String,
    pub description: String,
    /// Port belongs to a paired Bluetooth device (classic SPP), when the OS says so.
    pub bluetooth: bool,
}

pub fn list_ports() -> AppResult<Vec<SerialPortInfo>> {
    let ports = serialport::available_ports().map_err(|e| AppError::Printer(e.to_string()))?;
    Ok(ports
        .into_iter()
        .map(|p| {
            let bluetooth = matches!(p.port_type, serialport::SerialPortType::BluetoothPort)
                || p.port_name.to_ascii_lowercase().contains("bluetooth");
            let description = match p.port_type {
                serialport::SerialPortType::UsbPort(u) => {
                    [u.manufacturer, u.product].into_iter().flatten().collect::<Vec<_>>().join(" ")
                }
                serialport::SerialPortType::BluetoothPort => "Bluetooth".into(),
                serialport::SerialPortType::PciPort => "PCI".into(),
                serialport::SerialPortType::Unknown => String::new(),
            };
            SerialPortInfo { name: p.port_name, description, bluetooth }
        })
        .collect())
}

pub fn send(port: &str, baud: u32, bytes: &[u8]) -> AppResult<()> {
    let baud = if baud == 0 { 9600 } else { baud };
    let mut sp = serialport::new(port, baud)
        .timeout(Duration::from_secs(5))
        .open()
        .map_err(|e| AppError::PrinterUnreachable(format!("{port}: {e}")))?;
    // Write in chunks so slow printers' small buffers are not overrun.
    for chunk in bytes.chunks(512) {
        sp.write_all(chunk).map_err(|e| AppError::Printer(format!("{port}: {e}")))?;
    }
    sp.flush().map_err(|e| AppError::Printer(format!("{port}: {e}")))?;
    Ok(())
}

pub fn probe(port: &str) -> AppResult<()> {
    let exists = list_ports()?.iter().any(|p| p.name.eq_ignore_ascii_case(port));
    if exists {
        Ok(())
    } else {
        Err(AppError::PrinterUnreachable(format!("{port} is not connected")))
    }
}
