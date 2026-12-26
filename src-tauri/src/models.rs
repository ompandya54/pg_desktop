//! Domain types shared between the database layer, printing and IPC.
//! Mirrors `lib/models/*` from the Flutter app, extended for desktop
//! (barcode, cost price, active flag, payment method, printers).
//! All types serialize as camelCase to match `src/types/index.ts`.

use serde::{Deserialize, Serialize};

// ---------------------------------------------------------------- shop

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ShopProfile {
    pub name: String,
    pub address: String,
    pub phone: String,
    pub email: String,
    /// GSTIN / VAT / Tax ID printed under the header.
    pub tax_id: String,
    pub footer_message: String,
    /// Percent, e.g. `5.0` for 5 %.
    pub tax_rate: f64,
    pub tax_label: String,
    /// When true, item prices already include tax.
    pub tax_inclusive: bool,
    pub currency_code: String,
    pub currency_symbol: String,
    pub locale: String,
    /// Relative to the app-data dir, e.g. `images/logo.png`.
    pub logo_path: Option<String>,
    pub hide_store_name_with_logo: bool,
    pub show_order_token_slip: bool,
    /// `58mm` | `80mm`
    pub paper_width: String,
    /// `block` (refuse overselling) | `warn` (allow, cashier is warned)
    pub stock_policy: String,
    pub owner_name: String,
    pub business_type: String,
    #[serde(default)]
    pub logo_base64: String,
    #[serde(default)]
    pub updated_at: String,

    // ---- Printigo mobile parity (lib/models/shop_profile.dart) ----
    pub fssai_number: String,
    pub upi_id: String,
    pub social_handle: String,
    /// `combined` (token on the bill) | `separate` (own kitchen slip)
    pub kitchen_slip_mode: String,
    pub show_upi_qr_code: bool,
    pub show_bill_barcode: bool,
    pub show_gst_details: bool,
    pub show_customer_info: bool,
    pub show_store_logo: bool,
    pub show_store_name: bool,
    /// `modern` | `classic` | `cafe`
    pub receipt_template: String,
    pub country_code: String,
    pub dial_code: String,
    /// ASCII currency for thermal printers that can't print ₹ (e.g. `Rs.`).
    pub printer_currency_symbol: String,
    /// Label printed before `tax_id`, e.g. `GSTIN`, `TRN`, `VAT No`.
    pub tax_id_label: String,
    pub split_gst_cgst_sgst: bool,
    /// Bill dates/numbers in this computer's timezone instead of IST.
    pub use_local_timezone: bool,
    /// When true (default), packaging is not taxed.
    pub charges_tax_excluded: bool,
    /// Default packaging charge offered on new bills.
    pub packaging_charge: f64,
    pub default_customer_name: String,
    pub swiggy_enabled: bool,
    pub zomato_enabled: bool,
    pub urban_piper_location_id: String,
}

impl Default for ShopProfile {
    fn default() -> Self {
        Self {
            name: "Your Shop Name".into(),
            address: String::new(),
            phone: String::new(),
            email: String::new(),
            tax_id: String::new(),
            footer_message: "Thank you for shopping with us! Visit again.".into(),
            tax_rate: 0.0,
            tax_label: "Tax".into(),
            tax_inclusive: false,
            currency_code: "INR".into(),
            currency_symbol: "₹".into(),
            locale: "en-IN".into(),
            logo_path: None,
            hide_store_name_with_logo: false,
            show_order_token_slip: false,
            paper_width: "58mm".into(),
            stock_policy: "warn".into(),
            owner_name: String::new(),
            business_type: "Retail".into(),
            logo_base64: String::new(),
            updated_at: String::new(),
            fssai_number: String::new(),
            upi_id: String::new(),
            social_handle: String::new(),
            kitchen_slip_mode: "combined".into(),
            show_upi_qr_code: true,
            show_bill_barcode: false,
            show_gst_details: false,
            show_customer_info: true,
            show_store_logo: true,
            show_store_name: true,
            receipt_template: "modern".into(),
            country_code: "IN".into(),
            dial_code: "91".into(),
            printer_currency_symbol: "Rs.".into(),
            tax_id_label: "GSTIN".into(),
            split_gst_cgst_sgst: true,
            use_local_timezone: false,
            charges_tax_excluded: true,
            packaging_charge: 0.0,
            default_customer_name: "Walk-in Customer".into(),
            swiggy_enabled: false,
            zomato_enabled: false,
            urban_piper_location_id: String::new(),
        }
    }
}

// ------------------------------------------------------------ products

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ProductVariant {
    pub id: String,
    pub product_id: String,
    pub name: String,
    pub sku: String,
    pub barcode: String,
    pub price: f64,
    pub cost_price: f64,
    pub stock_qty: f64,
    pub low_stock_threshold: f64,
    /// Printigo backend id (Mongo ObjectId) once synced; empty before.
    #[serde(default)]
    pub server_id: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Product {
    pub id: String,
    pub name: String,
    pub sku: String,
    pub barcode: String,
    pub price: f64,
    pub cost_price: f64,
    pub category: String,
    pub sub_category: String,
    pub unit: String,
    pub image_path: String,
    #[serde(default)]
    pub image_base64: String,
    pub track_inventory: bool,
    /// Base stock. For products with variants, stock lives on each variant.
    pub stock_qty: f64,
    pub low_stock_threshold: f64,
    pub is_active: bool,
    pub variants: Vec<ProductVariant>,
    pub created_at: String,
    pub updated_at: String,
    /// Maximum retail price (printed as "You saved" when above the price).
    #[serde(default)]
    pub mrp: Option<f64>,
    /// PERCENT 0..100; `None` = use the shop tax rate.
    #[serde(default)]
    pub tax_rate: Option<f64>,
    /// Cloud image (Cloudinary/server) URL.
    #[serde(default)]
    pub image_url: String,
    #[serde(default)]
    pub server_id: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct VariantInput {
    pub id: Option<String>,
    pub name: String,
    pub sku: String,
    pub barcode: String,
    pub price: f64,
    pub cost_price: f64,
    pub stock_qty: f64,
    pub low_stock_threshold: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProductInput {
    pub id: Option<String>,
    pub name: String,
    pub sku: String,
    pub barcode: String,
    pub price: f64,
    pub cost_price: f64,
    pub category: String,
    pub sub_category: String,
    pub unit: String,
    pub image_path: String,
    #[serde(default)]
    pub image_base64: String,
    pub track_inventory: bool,
    pub stock_qty: f64,
    pub low_stock_threshold: f64,
    pub is_active: bool,
    pub variants: Vec<VariantInput>,
    pub mrp: Option<f64>,
    /// PERCENT 0..100; `None` = shop rate.
    pub tax_rate: Option<f64>,
    pub image_url: String,
}

impl Default for ProductInput {
    fn default() -> Self {
        Self {
            id: None,
            name: String::new(),
            sku: String::new(),
            barcode: String::new(),
            price: 0.0,
            cost_price: 0.0,
            category: "General".into(),
            sub_category: String::new(),
            unit: "item".into(),
            image_path: String::new(),
            image_base64: String::new(),
            track_inventory: false,
            stock_qty: 0.0,
            low_stock_threshold: 0.0,
            is_active: true,
            variants: vec![],
            mrp: None,
            tax_rate: None,
            image_url: String::new(),
        }
    }
}

/// Result of a barcode / SKU lookup.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeMatch {
    pub product: Product,
    pub variant_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StockMovement {
    pub id: String,
    pub product_id: String,
    pub variant_id: Option<String>,
    pub change_qty: f64,
    pub previous_stock: f64,
    pub new_stock: f64,
    /// `sale` | `restock` | `adjustment` | `damage` | `return` | `import`
    pub reason: String,
    pub reference_id: String,
    pub note: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StockAdjustment {
    pub product_id: String,
    pub variant_id: Option<String>,
    pub change_qty: f64,
    pub reason: String,
    #[serde(default)]
    pub note: String,
}

// --------------------------------------------------------------- sales

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SaleItem {
    pub product_id: Option<String>,
    pub variant_id: Option<String>,
    pub name: String,
    pub variant_name: Option<String>,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub sub_category: String,
    pub quantity: i64,
    pub unit_price: f64,
    #[serde(default)]
    pub cost_price: f64,
    pub line_total: f64,
    /// PERCENT 0..100 actually applied to this line; `None` = bill rate.
    #[serde(default)]
    pub tax_rate: Option<f64>,
    #[serde(default)]
    pub notes: Option<String>,
}

impl SaleItem {
    /// Customer-facing title: `Name (Variant)`.
    pub fn display_name(&self) -> String {
        match &self.variant_name {
            Some(v) if !v.trim().is_empty() => format!("{} ({})", self.name, v.trim()),
            _ => self.name.clone(),
        }
    }
}

/// Shop details frozen at sale time so a reprint matches the original.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ShopSnapshot {
    pub name: String,
    pub address: String,
    pub phone: String,
    pub tax_id: String,
    pub footer_message: String,
    pub currency_symbol: String,
    pub hide_store_name_with_logo: bool,
    pub show_order_token_slip: bool,
    pub tax_id_label: String,
    pub fssai_number: String,
    pub upi_id: String,
    pub social_handle: String,
    pub printer_currency_symbol: String,
    pub receipt_template: String,
    pub kitchen_slip_mode: String,
    pub show_upi_qr_code: bool,
    pub show_bill_barcode: bool,
    pub show_gst_details: bool,
    pub show_customer_info: bool,
    pub show_store_logo: bool,
    pub show_store_name: bool,
    pub split_gst_cgst_sgst: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct SplitPayment {
    pub mode: String,
    pub amount: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct SaleRecord {
    pub id: String,
    pub bill_number: String,
    /// Local calendar date, `YYYY-MM-DD`.
    pub bill_date: String,
    /// RFC 3339 with local offset.
    pub created_at: String,
    pub customer_name: String,
    pub customer_phone: String,
    pub items: Vec<SaleItem>,
    pub subtotal: f64,
    pub discount_amount: f64,
    pub tax_rate: f64,
    pub tax_label: String,
    pub tax_inclusive: bool,
    pub tax_amount: f64,
    pub total_amount: f64,
    #[serde(default)]
    pub paid_amount: f64,
    #[serde(default)]
    pub customer_id: String,
    /// Printigo payment mode: `Cash` | `Card` | `UPI / QR` | `Split` | `Credit / Due`
    /// (older rows may hold the legacy lowercase values until migration v3 rewrites them).
    pub payment_method: String,
    pub shop: ShopSnapshot,
    /// `flat` | `percent` — what the cashier typed; `discount_amount` is the result.
    #[serde(default)]
    pub discount_kind: String,
    #[serde(default)]
    pub discount_value: f64,
    #[serde(default)]
    pub packaging_charge: f64,
    #[serde(default)]
    pub split_payments: Vec<SplitPayment>,
    /// Part of the bill put on the customer's khata (credit / due).
    #[serde(default)]
    pub khata_due_amount: f64,
    #[serde(default)]
    pub table_or_token: String,
    /// `direct` | `takeaway` | `swiggy` | `zomato`
    #[serde(default)]
    pub order_channel: String,
    #[serde(default)]
    pub external_order_id: String,
    #[serde(default)]
    pub is_voided: bool,
    #[serde(default)]
    pub server_id: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum DiscountKind {
    #[default]
    Flat,
    Percent,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Discount {
    pub kind: DiscountKind,
    pub value: f64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CartItemInput {
    pub product_id: Option<String>,
    pub variant_id: Option<String>,
    pub name: String,
    pub variant_name: Option<String>,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub sub_category: String,
    pub quantity: i64,
    pub unit_price: f64,
    /// PERCENT override for this line; `None` → product rate → shop rate.
    #[serde(default)]
    pub tax_rate: Option<f64>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckoutInput {
    pub items: Vec<CartItemInput>,
    #[serde(default)]
    pub discount: Discount,
    #[serde(default)]
    pub customer_name: String,
    #[serde(default)]
    pub customer_phone: String,
    #[serde(default = "default_payment")]
    pub payment_method: String,
    #[serde(default)]
    pub paid_amount: Option<f64>,
    /// Cashier confirmed selling beyond available stock.
    #[serde(default)]
    pub allow_oversell: bool,
    #[serde(default)]
    pub split_payments: Vec<SplitPayment>,
    #[serde(default)]
    pub packaging_charge: f64,
    #[serde(default)]
    pub order_channel: Option<String>,
    #[serde(default)]
    pub table_or_token: Option<String>,
    #[serde(default)]
    pub external_order_id: Option<String>,
    /// Number already reserved by an open table / held bill (mobile keeps it).
    #[serde(default)]
    pub bill_number: Option<String>,
}

impl Default for CheckoutInput {
    fn default() -> Self {
        Self {
            items: vec![],
            discount: Discount::default(),
            customer_name: String::new(),
            customer_phone: String::new(),
            payment_method: default_payment(),
            paid_amount: None,
            allow_oversell: false,
            split_payments: vec![],
            packaging_charge: 0.0,
            order_channel: None,
            table_or_token: None,
            external_order_id: None,
            bill_number: None,
        }
    }
}

fn default_payment() -> String {
    "Cash".into()
}

// --------------------------------------------------------------- khata

/// One line of a customer's credit ledger (mobile `KhataEntry`).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct KhataEntry {
    pub id: String,
    /// Phone when present, else the lowercased name.
    pub customer_key: String,
    pub customer_name: String,
    pub customer_phone: String,
    /// `debit` (customer owes more) | `credit` (customer paid)
    #[serde(rename = "type")]
    pub entry_type: String,
    pub amount: f64,
    pub note: String,
    pub bill_number: String,
    pub date: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KhataSummary {
    pub customer_key: String,
    pub customer_name: String,
    pub customer_phone: String,
    pub total_debit: f64,
    pub total_credit: f64,
    pub due_balance: f64,
    pub entry_count: i64,
    pub last_transaction_date: String,
}

// -------------------------------------------------------- tables & held

/// Dining table. `active_bill` is a mobile `Bill` map (item taxRate DECIMAL),
/// stored verbatim so tables round-trip unchanged between desktop and mobile.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct DiningTable {
    pub id: String,
    pub name: String,
    pub section: String,
    pub seats: i64,
    pub sort_order: i64,
    /// `available` | `occupied` | `billPrinted`
    pub status: String,
    pub active_bill: Option<serde_json::Value>,
    /// `{ "<name>::<variant>": qty }` already sent to the kitchen.
    pub printed_kot_quantities: serde_json::Map<String, serde_json::Value>,
    pub kot_count: i64,
    pub occupied_at: Option<String>,
    pub note: String,
    pub updated_at: String,
}

/// Parked bill (mobile held order). `bill` is a mobile `Bill` map.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct HeldOrder {
    pub id: String,
    pub tag: String,
    pub note: String,
    pub bill: serde_json::Value,
    pub item_count: f64,
    pub estimated_total: f64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SalesFilter {
    /// Inclusive, `YYYY-MM-DD`.
    pub from: Option<String>,
    /// Inclusive, `YYYY-MM-DD`.
    pub to: Option<String>,
    pub search: Option<String>,
    pub payment_method: Option<String>,
    pub limit: Option<i64>,
    /// `direct` | `takeaway` | `swiggy` | `zomato`
    pub order_channel: Option<String>,
    /// Include voided bills (shown struck through).
    pub include_voided: bool,
}

// ------------------------------------------------------------ printers

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrinterConfig {
    pub id: String,
    pub name: String,
    /// `tcp` | `serial` | `system` (raw to an installed OS printer) | `bluetooth` | `os` (print dialog)
    pub connection_type: String,
    /// `ip:port` for tcp, `COM3` / `/dev/tty.x` for serial, printer name for system,
    /// `ble:<device id>` or `spp:<port>` for bluetooth.
    pub address: String,
    pub baud_rate: u32,
    /// `58mm` | `80mm`
    pub paper_width: String,
    pub is_default: bool,
    pub auto_cut: bool,
    pub open_drawer: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterInput {
    pub id: Option<String>,
    pub name: String,
    pub connection_type: String,
    pub address: String,
    #[serde(default = "default_baud")]
    pub baud_rate: u32,
    #[serde(default = "default_paper")]
    pub paper_width: String,
    #[serde(default)]
    pub is_default: bool,
    #[serde(default = "default_true")]
    pub auto_cut: bool,
    #[serde(default)]
    pub open_drawer: bool,
}

fn default_baud() -> u32 {
    9600
}
fn default_paper() -> String {
    "58mm".into()
}
fn default_true() -> bool {
    true
}
