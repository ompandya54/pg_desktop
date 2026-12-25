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
        }
    }
}

// ------------------------------------------------------------ products

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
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
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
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
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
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
    /// `cash` | `card` | `upi` | `credit`
    pub payment_method: String,
    pub shop: ShopSnapshot,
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

#[derive(Debug, Clone, Deserialize)]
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
}

fn default_payment() -> String {
    "cash".into()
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
