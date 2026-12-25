//! Saved printer configurations.

use rusqlite::{params, Connection, OptionalExtension, Row};

use super::{new_id, now_rfc3339};
use crate::error::{AppError, AppResult};
use crate::models::{PrinterConfig, PrinterInput};

pub const CONNECTION_TYPES: &[&str] = &["tcp", "serial", "system", "bluetooth", "os"];

const COLS: &str = "id, name, connection_type, address, baud_rate, paper_width, is_default, auto_cut, open_drawer";

fn from_row(r: &Row) -> rusqlite::Result<PrinterConfig> {
    Ok(PrinterConfig {
        id: r.get(0)?,
        name: r.get(1)?,
        connection_type: r.get(2)?,
        address: r.get(3)?,
        baud_rate: r.get(4)?,
        paper_width: r.get(5)?,
        is_default: r.get(6)?,
        auto_cut: r.get(7)?,
        open_drawer: r.get(8)?,
    })
}

pub fn list_printers(conn: &Connection) -> AppResult<Vec<PrinterConfig>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLS} FROM printers ORDER BY is_default DESC, name COLLATE NOCASE"
    ))?;
    let rows = stmt.query_map([], from_row)?.collect::<Result<_, _>>()?;
    Ok(rows)
}

pub fn get_printer(conn: &Connection, id: &str) -> AppResult<PrinterConfig> {
    conn.query_row(&format!("SELECT {COLS} FROM printers WHERE id = ?1"), [id], from_row)
        .optional()?
        .ok_or_else(|| AppError::not_found("Printer not found"))
}

pub fn default_printer(conn: &Connection) -> AppResult<Option<PrinterConfig>> {
    Ok(conn
        .query_row(
            &format!("SELECT {COLS} FROM printers ORDER BY is_default DESC, created_at LIMIT 1"),
            [],
            from_row,
        )
        .optional()?)
}

pub fn save_printer(conn: &Connection, input: &PrinterInput) -> AppResult<PrinterConfig> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(AppError::validation("Printer name is required"));
    }
    if !CONNECTION_TYPES.contains(&input.connection_type.as_str()) {
        return Err(AppError::validation("Unknown connection type"));
    }
    let address = input.address.trim();
    if input.connection_type != "os" && address.is_empty() {
        return Err(AppError::validation("Printer address is required"));
    }
    if input.connection_type == "tcp" {
        crate::printer::tcp::parse_address(address)?;
    }
    if input.connection_type == "bluetooth" {
        use crate::printer::bluetooth::{BLE_PREFIX, SPP_PREFIX};
        let target = address.strip_prefix(BLE_PREFIX).or_else(|| address.strip_prefix(SPP_PREFIX));
        if target.map_or(true, |t| t.trim().is_empty()) {
            return Err(AppError::validation("Choose a Bluetooth printer"));
        }
    }
    let paper = if input.paper_width == "80mm" { "80mm" } else { "58mm" };
    let is_first = list_printers(conn)?.is_empty();
    let make_default = input.is_default || is_first;

    if make_default {
        conn.execute("UPDATE printers SET is_default = 0", [])?;
    }
    let id = match &input.id {
        Some(id) => {
            let n = conn.execute(
                "UPDATE printers SET name=?2, connection_type=?3, address=?4, baud_rate=?5,
                    paper_width=?6, is_default=?7, auto_cut=?8, open_drawer=?9 WHERE id=?1",
                params![
                    id, name, input.connection_type, address, input.baud_rate, paper,
                    make_default, input.auto_cut, input.open_drawer
                ],
            )?;
            if n == 0 {
                return Err(AppError::not_found("Printer not found"));
            }
            id.clone()
        }
        None => {
            let id = new_id();
            conn.execute(
                "INSERT INTO printers (id, name, connection_type, address, baud_rate, paper_width,
                    is_default, auto_cut, open_drawer, created_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
                params![
                    id, name, input.connection_type, address, input.baud_rate, paper,
                    make_default, input.auto_cut, input.open_drawer, now_rfc3339()
                ],
            )?;
            id
        }
    };
    get_printer(conn, &id)
}

pub fn delete_printer(conn: &Connection, id: &str) -> AppResult<()> {
    let was_default: Option<bool> = conn
        .query_row("SELECT is_default FROM printers WHERE id = ?1", [id], |r| r.get(0))
        .optional()?;
    conn.execute("DELETE FROM printers WHERE id = ?1", [id])?;
    if was_default == Some(true) {
        conn.execute(
            "UPDATE printers SET is_default = 1
              WHERE id = (SELECT id FROM printers ORDER BY created_at LIMIT 1)",
            [],
        )?;
    }
    Ok(())
}

pub fn set_default_printer(conn: &Connection, id: &str) -> AppResult<()> {
    get_printer(conn, id)?;
    conn.execute("UPDATE printers SET is_default = (id = ?1)", [id])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    fn lan(name: &str, default: bool) -> PrinterInput {
        PrinterInput {
            id: None,
            name: name.into(),
            connection_type: "tcp".into(),
            address: "192.168.1.50:9100".into(),
            baud_rate: 9600,
            paper_width: "80mm".into(),
            is_default: default,
            auto_cut: true,
            open_drawer: false,
        }
    }

    #[test]
    fn first_printer_becomes_default_and_default_moves() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let a = save_printer(&conn, &lan("A", false)).unwrap();
        assert!(a.is_default);
        let b = save_printer(&conn, &lan("B", true)).unwrap();
        assert!(b.is_default);
        assert!(!get_printer(&conn, &a.id).unwrap().is_default);
        delete_printer(&conn, &b.id).unwrap();
        assert!(get_printer(&conn, &a.id).unwrap().is_default);
    }

    #[test]
    fn rejects_bad_tcp_address() {
        let db = Db::open_in_memory().unwrap();
        let conn = db.conn().unwrap();
        let mut p = lan("A", false);
        p.address = "not an ip".into();
        assert!(matches!(save_printer(&conn, &p), Err(AppError::Validation(_))));
    }
}
