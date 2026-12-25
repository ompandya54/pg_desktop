//! Unified error type shared by every Tauri command.
//!
//! Serialized to the frontend as `{ code, message, details }` so React can
//! show a meaningful toast without ever seeing a raw stack trace.

use serde::ser::SerializeStruct;
use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("Database error: {0}")]
    Database(#[from] rusqlite::Error),

    #[error("File error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Data format error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("{0}")]
    Validation(String),

    #[error("{0}")]
    NotFound(String),

    #[error("{0}")]
    DuplicateEntry(String),

    #[error("Not enough stock: {0}")]
    InsufficientStock(String),

    #[error("Printer unreachable: {0}")]
    PrinterUnreachable(String),

    #[error("Printer error: {0}")]
    Printer(String),

    #[error("Image error: {0}")]
    Image(String),

    #[error("{0}")]
    Internal(String),
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            AppError::Database(_) => "DATABASE",
            AppError::Io(_) => "IO",
            AppError::Json(_) => "SERIALIZATION",
            AppError::Validation(_) => "VALIDATION",
            AppError::NotFound(_) => "NOT_FOUND",
            AppError::DuplicateEntry(_) => "DUPLICATE_ENTRY",
            AppError::InsufficientStock(_) => "INSUFFICIENT_STOCK",
            AppError::PrinterUnreachable(_) => "PRINTER_UNREACHABLE",
            AppError::Printer(_) => "PRINTER",
            AppError::Image(_) => "IMAGE",
            AppError::Internal(_) => "INTERNAL",
        }
    }

    /// Low-level detail useful for logs / an expandable "details" section,
    /// but not shown as the headline message.
    fn details(&self) -> Option<String> {
        match self {
            AppError::Database(e) => Some(e.to_string()),
            AppError::Io(e) => Some(e.to_string()),
            AppError::Json(e) => Some(e.to_string()),
            _ => None,
        }
    }

    /// Message suitable for a cashier-facing toast.
    fn user_message(&self) -> String {
        match self {
            AppError::Database(_) => "Could not read or save data.".into(),
            AppError::Io(_) => "Could not access a file on this computer.".into(),
            AppError::Json(_) => "Stored data is in an unexpected format.".into(),
            other => other.to_string(),
        }
    }

    pub fn validation(msg: impl Into<String>) -> Self {
        AppError::Validation(msg.into())
    }

    pub fn not_found(msg: impl Into<String>) -> Self {
        AppError::NotFound(msg.into())
    }
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut s = serializer.serialize_struct("AppError", 3)?;
        s.serialize_field("code", self.code())?;
        s.serialize_field("message", &self.user_message())?;
        s.serialize_field("details", &self.details())?;
        s.end()
    }
}

pub type AppResult<T> = Result<T, AppError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_as_code_message_details() {
        let err = AppError::DuplicateEntry("SKU 'A1' already exists".into());
        let v = serde_json::to_value(&err).unwrap();
        assert_eq!(v["code"], "DUPLICATE_ENTRY");
        assert_eq!(v["message"], "SKU 'A1' already exists");
        assert!(v["details"].is_null());
    }

    #[test]
    fn database_errors_hide_internals_from_message() {
        let err = AppError::from(rusqlite::Error::InvalidQuery);
        let v = serde_json::to_value(&err).unwrap();
        assert_eq!(v["code"], "DATABASE");
        assert_eq!(v["message"], "Could not read or save data.");
        assert!(v["details"].is_string());
    }
}
