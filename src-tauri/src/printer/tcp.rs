//! LAN / network printers (raw TCP, usually port 9100).

use std::io::Write;
use std::net::{IpAddr, SocketAddr, TcpStream};
use std::time::Duration;

use crate::error::{AppError, AppResult};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
const WRITE_TIMEOUT: Duration = Duration::from_secs(10);
pub const DEFAULT_PORT: u16 = 9100;

/// Accepts `192.168.1.50`, `192.168.1.50:9100` or `[fe80::1]:9100`.
pub fn parse_address(address: &str) -> AppResult<SocketAddr> {
    let a = address.trim();
    if let Ok(sa) = a.parse::<SocketAddr>() {
        return Ok(sa);
    }
    if let Ok(ip) = a.parse::<IpAddr>() {
        return Ok(SocketAddr::new(ip, DEFAULT_PORT));
    }
    Err(AppError::validation(format!(
        "'{a}' is not a valid IP address. Use e.g. 192.168.1.50 or 192.168.1.50:9100"
    )))
}

fn send_once(addr: &SocketAddr, bytes: &[u8]) -> std::io::Result<()> {
    let mut stream = TcpStream::connect_timeout(addr, CONNECT_TIMEOUT)?;
    stream.set_write_timeout(Some(WRITE_TIMEOUT))?;
    stream.set_nodelay(true)?;
    stream.write_all(bytes)?;
    stream.flush()?;
    Ok(())
}

/// Send bytes, retrying once (printers often drop the first connection after waking).
pub fn send(address: &str, bytes: &[u8]) -> AppResult<()> {
    let addr = parse_address(address)?;
    match send_once(&addr, bytes) {
        Ok(()) => Ok(()),
        Err(first) => {
            log::warn!("TCP print to {addr} failed ({first}), retrying once");
            std::thread::sleep(Duration::from_millis(400));
            send_once(&addr, bytes).map_err(|e| {
                AppError::PrinterUnreachable(format!(
                    "{addr} did not respond ({e}). Check the printer is on and on the same network."
                ))
            })
        }
    }
}

/// Connect-only probe used by the status indicator.
pub fn probe(address: &str) -> AppResult<()> {
    let addr = parse_address(address)?;
    TcpStream::connect_timeout(&addr, Duration::from_millis(1500))
        .map(|_| ())
        .map_err(|e| AppError::PrinterUnreachable(format!("{addr}: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use std::net::TcpListener;

    #[test]
    fn parses_addresses() {
        assert_eq!(parse_address("10.0.0.5").unwrap().port(), 9100);
        assert_eq!(parse_address("10.0.0.5:6001").unwrap().port(), 6001);
        assert!(parse_address("printer.local").is_err());
    }

    #[test]
    fn sends_bytes_to_listener() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        let handle = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut buf = vec![];
            s.read_to_end(&mut buf).unwrap();
            buf
        });
        send(&addr, b"\x1b@hello").unwrap();
        assert_eq!(handle.join().unwrap(), b"\x1b@hello");
    }

    #[test]
    fn unreachable_is_reported() {
        // Bind then drop to get a (very likely) closed local port.
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let err = send(&format!("127.0.0.1:{port}"), b"x").unwrap_err();
        assert!(matches!(err, AppError::PrinterUnreachable(_)));
    }
}
