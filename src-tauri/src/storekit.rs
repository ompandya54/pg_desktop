//! macOS StoreKit 2 bridge (active only when built with `--features mac-app-store`).

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreKitProduct {
    pub id: String,
    pub display_name: String,
    pub description: String,
    pub display_price: String,
    pub price: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreKitPurchaseResult {
    pub product_id: String,
    pub transaction_id: String,
    pub expires_at_ms: i64,
}

pub fn is_mac_app_store_build() -> bool {
    cfg!(all(target_os = "macos", feature = "mac-app-store"))
}

#[cfg(all(target_os = "macos", feature = "mac-app-store"))]
mod ffi {
    use std::ffi::{CStr, CString};
    use std::os::raw::c_char;

    extern "C" {
        pub fn sk_free_string(ptr: *mut c_char);
        pub fn sk_fetch_product(product_id: *const c_char) -> *mut c_char;
        pub fn sk_purchase_product(product_id: *const c_char) -> *mut c_char;
        pub fn sk_restore_purchases(product_id: *const c_char) -> *mut c_char;
    }

    pub fn call_json(f: unsafe extern "C" fn(*const c_char) -> *mut c_char, product_id: &str) -> Result<serde_json::Value, String> {
        let c_id = CString::new(product_id).map_err(|e| e.to_string())?;
        let raw = unsafe { f(c_id.as_ptr()) };
        if raw.is_null() {
            return Err("Empty StoreKit response".into());
        }
        let s = unsafe { CStr::from_ptr(raw) }.to_string_lossy().into_owned();
        unsafe { sk_free_string(raw) };
        serde_json::from_str(&s).map_err(|e| e.to_string())
    }
}

pub fn fetch_product(product_id: &str) -> AppResult<StoreKitProduct> {
    #[cfg(all(target_os = "macos", feature = "mac-app-store"))]
    {
        let v = ffi::call_json(ffi::sk_fetch_product, product_id).map_err(AppError::Internal)?;
        if let Some(err) = v.get("error").and_then(|e| e.as_str()) {
            return Err(AppError::Internal(err.to_string()));
        }
        return serde_json::from_value(v).map_err(|e| AppError::Internal(e.to_string()));
    }
    #[cfg(not(all(target_os = "macos", feature = "mac-app-store")))]
    {
        let _ = product_id;
        Err(AppError::validation("StoreKit is only enabled in Mac App Store builds."))
    }
}

pub fn purchase_product(product_id: &str) -> AppResult<StoreKitPurchaseResult> {
    #[cfg(all(target_os = "macos", feature = "mac-app-store"))]
    {
        let v = ffi::call_json(ffi::sk_purchase_product, product_id).map_err(AppError::Internal)?;
        if v.get("cancelled").and_then(|c| c.as_bool()) == Some(true) {
            return Err(AppError::validation("Purchase cancelled."));
        }
        if let Some(err) = v.get("error").and_then(|e| e.as_str()) {
            return Err(AppError::Internal(err.to_string()));
        }
        return serde_json::from_value(v).map_err(|e| AppError::Internal(e.to_string()));
    }
    #[cfg(not(all(target_os = "macos", feature = "mac-app-store")))]
    {
        let _ = product_id;
        Err(AppError::validation("StoreKit is only enabled in Mac App Store builds."))
    }
}

pub fn restore_purchases(product_id: &str) -> AppResult<Option<StoreKitPurchaseResult>> {
    #[cfg(all(target_os = "macos", feature = "mac-app-store"))]
    {
        let v = ffi::call_json(ffi::sk_restore_purchases, product_id).map_err(AppError::Internal)?;
        if let Some(err) = v.get("error").and_then(|e| e.as_str()) {
            return Err(AppError::Internal(err.to_string()));
        }
        if v.get("active").and_then(|a| a.as_bool()) != Some(true) {
            return Ok(None);
        }
        let res = serde_json::from_value(v).map_err(|e| AppError::Internal(e.to_string()))?;
        return Ok(Some(res));
    }
    #[cfg(not(all(target_os = "macos", feature = "mac-app-store")))]
    {
        let _ = product_id;
        Ok(None)
    }
}
