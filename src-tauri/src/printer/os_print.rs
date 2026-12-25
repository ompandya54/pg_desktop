//! Raw ESC/POS to a printer installed in the OS (USB thermal printers with a
//! vendor driver show up here, not as COM ports).
//!
//! - Windows: print spooler with the `RAW` datatype (winspool).
//! - macOS / Linux: CUPS `lp -o raw`.
//!
//! The "print dialog" fallback (`os` connection type) is handled in the
//! frontend with a receipt-sized HTML page + `window.print()`.

use crate::error::{AppError, AppResult};

#[cfg(windows)]
mod imp {
    use super::*;
    use std::ffi::c_void;
    use windows_sys::Win32::Graphics::Printing::{
        ClosePrinter, EndDocPrinter, EndPagePrinter, EnumPrintersW, OpenPrinterW, StartDocPrinterW,
        StartPagePrinter, WritePrinter, DOC_INFO_1W, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL,
        PRINTER_INFO_4W,
    };

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe fn from_wide(p: *const u16) -> String {
        if p.is_null() {
            return String::new();
        }
        let mut len = 0;
        while *p.add(len) != 0 {
            len += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(p, len))
    }

    pub fn list() -> AppResult<Vec<String>> {
        let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        let (mut needed, mut returned) = (0u32, 0u32);
        unsafe {
            EnumPrintersW(flags, std::ptr::null(), 4, std::ptr::null_mut(), 0, &mut needed, &mut returned);
        }
        if needed == 0 {
            return Ok(vec![]);
        }
        // u64 backing store keeps the PRINTER_INFO_4W array properly aligned.
        let mut buf = vec![0u64; (needed as usize).div_ceil(8)];
        let ok = unsafe {
            EnumPrintersW(flags, std::ptr::null(), 4, buf.as_mut_ptr() as *mut u8, needed, &mut needed, &mut returned)
        };
        if ok == 0 {
            return Err(AppError::Printer("Could not list installed printers".into()));
        }
        let infos = buf.as_ptr() as *const PRINTER_INFO_4W;
        let mut names = Vec::with_capacity(returned as usize);
        for i in 0..returned as usize {
            names.push(unsafe { from_wide((*infos.add(i)).pPrinterName) });
        }
        Ok(names)
    }

    pub fn send(printer: &str, job_name: &str, bytes: &[u8]) -> AppResult<()> {
        let name = wide(printer);
        let mut doc_name = wide(job_name);
        let mut datatype = wide("RAW");
        unsafe {
            let mut handle = std::mem::zeroed();
            if OpenPrinterW(name.as_ptr(), &mut handle, std::ptr::null()) == 0 {
                return Err(AppError::PrinterUnreachable(format!("'{printer}' is not installed")));
            }
            let doc = DOC_INFO_1W {
                pDocName: doc_name.as_mut_ptr(),
                pOutputFile: std::ptr::null_mut(),
                pDatatype: datatype.as_mut_ptr(),
            };
            let result = (|| {
                if StartDocPrinterW(handle, 1, &doc) == 0 {
                    return Err(AppError::Printer(format!("'{printer}' refused the print job")));
                }
                StartPagePrinter(handle);
                let mut written = 0u32;
                let ok = WritePrinter(handle, bytes.as_ptr() as *const c_void, bytes.len() as u32, &mut written);
                EndPagePrinter(handle);
                EndDocPrinter(handle);
                if ok == 0 || written as usize != bytes.len() {
                    return Err(AppError::Printer(format!("'{printer}' accepted only {written} of {} bytes", bytes.len())));
                }
                Ok(())
            })();
            ClosePrinter(handle);
            result
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;
    use std::io::Write;
    use std::process::{Command, Stdio};

    pub fn list() -> AppResult<Vec<String>> {
        let out = Command::new("lpstat").arg("-e").output();
        match out {
            Ok(o) if o.status.success() => Ok(String::from_utf8_lossy(&o.stdout)
                .lines()
                .map(|l| l.trim().to_string())
                .filter(|l| !l.is_empty())
                .collect()),
            _ => Ok(vec![]),
        }
    }

    pub fn send(printer: &str, job_name: &str, bytes: &[u8]) -> AppResult<()> {
        let mut child = Command::new("lp")
            .args(["-d", printer, "-t", job_name, "-o", "raw"])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| AppError::Printer(format!("Could not start lp: {e}")))?;
        child.stdin.take().expect("piped stdin").write_all(bytes)?;
        let out = child.wait_with_output()?;
        if !out.status.success() {
            return Err(AppError::PrinterUnreachable(format!(
                "'{printer}': {}",
                String::from_utf8_lossy(&out.stderr).trim()
            )));
        }
        Ok(())
    }
}

pub fn list_system_printers() -> AppResult<Vec<String>> {
    imp::list()
}

pub fn send_raw(printer: &str, job_name: &str, bytes: &[u8]) -> AppResult<()> {
    imp::send(printer, job_name, bytes)
}

pub fn probe(printer: &str) -> AppResult<()> {
    if list_system_printers()?.iter().any(|p| p == printer) {
        Ok(())
    } else {
        Err(AppError::PrinterUnreachable(format!("'{printer}' is not installed")))
    }
}
