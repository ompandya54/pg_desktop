// Mirrors src-tauri/src/models.rs (serde camelCase). Keep in sync.

export type PaperWidth = "58mm" | "80mm";
export type PaymentMethod = "cash" | "card" | "upi" | "credit";
export type ConnectionType = "tcp" | "serial" | "system" | "bluetooth" | "os";

export interface ShopProfile {
  name: string;
  address: string;
  phone: string;
  email: string;
  taxId: string;
  footerMessage: string;
  /** Percent, e.g. 5 for 5 %. */
  taxRate: number;
  taxLabel: string;
  taxInclusive: boolean;
  currencyCode: string;
  currencySymbol: string;
  locale: string;
  logoPath: string | null;
  hideStoreNameWithLogo: boolean;
  showOrderTokenSlip: boolean;
  paperWidth: PaperWidth;
  stockPolicy: "block" | "warn";
  ownerName?: string;
  businessType?: string;
  logoBase64?: string;
  updatedAt?: string;
}

export interface ProductVariant {
  id: string;
  productId: string;
  name: string;
  sku: string;
  barcode: string;
  price: number;
  costPrice: number;
  stockQty: number;
  lowStockThreshold: number;
}

export interface Product {
  id: string;
  name: string;
  sku: string;
  barcode: string;
  price: number;
  costPrice: number;
  category: string;
  subCategory: string;
  unit: string;
  imagePath: string;
  imageBase64?: string;
  trackInventory: boolean;
  stockQty: number;
  lowStockThreshold: number;
  isActive: boolean;
  variants: ProductVariant[];
  createdAt: string;
  updatedAt: string;
}

export interface VariantInput {
  id?: string | null;
  name: string;
  sku: string;
  barcode: string;
  price: number;
  costPrice: number;
  stockQty: number;
  lowStockThreshold: number;
}

export interface ProductInput {
  id?: string | null;
  name: string;
  sku: string;
  barcode: string;
  price: number;
  costPrice: number;
  category: string;
  subCategory: string;
  unit: string;
  imagePath: string;
  imageBase64?: string;
  trackInventory: boolean;
  stockQty: number;
  lowStockThreshold: number;
  isActive: boolean;
  variants: VariantInput[];
}

export interface CodeMatch {
  product: Product;
  variantId: string | null;
}

export type StockReason = "sale" | "restock" | "adjustment" | "damage" | "return" | "import";

export interface StockMovement {
  id: string;
  productId: string;
  variantId: string | null;
  changeQty: number;
  previousStock: number;
  newStock: number;
  reason: StockReason;
  referenceId: string;
  note: string;
  createdAt: string;
}

export interface SaleItem {
  productId: string | null;
  variantId: string | null;
  name: string;
  variantName: string | null;
  category: string;
  subCategory: string;
  quantity: number;
  unitPrice: number;
  costPrice: number;
  lineTotal: number;
}

export interface ShopSnapshot {
  name: string;
  address: string;
  phone: string;
  taxId: string;
  footerMessage: string;
  currencySymbol: string;
  hideStoreNameWithLogo: boolean;
  showOrderTokenSlip: boolean;
}

export interface SaleRecord {
  id: string;
  billNumber: string;
  billDate: string;
  createdAt: string;
  customerName: string;
  customerPhone: string;
  items: SaleItem[];
  subtotal: number;
  discountAmount: number;
  taxRate: number;
  taxLabel: string;
  taxInclusive: boolean;
  taxAmount: number;
  totalAmount: number;
  paidAmount?: number;
  customerId?: string;
  paymentMethod: PaymentMethod;
  shop: ShopSnapshot;
}

export type DiscountKind = "flat" | "percent";
export interface Discount {
  kind: DiscountKind;
  value: number;
}

export interface CartItemInput {
  productId: string | null;
  variantId: string | null;
  name: string;
  variantName: string | null;
  category: string;
  subCategory: string;
  quantity: number;
  unitPrice: number;
}

export interface CheckoutInput {
  items: CartItemInput[];
  discount: Discount;
  customerName: string;
  customerPhone: string;
  paymentMethod: PaymentMethod;
  paidAmount?: number;
  allowOversell: boolean;
}

export interface SettlementResult {
  settledBills: number;
  amountApplied: number;
  remainingUnapplied: number;
}

export interface SalesFilter {
  from?: string | null;
  to?: string | null;
  search?: string | null;
  paymentMethod?: string | null;
  limit?: number | null;
}

export interface PrinterConfig {
  id: string;
  name: string;
  connectionType: ConnectionType;
  address: string;
  baudRate: number;
  paperWidth: PaperWidth;
  isDefault: boolean;
  autoCut: boolean;
  openDrawer: boolean;
}

export type PrinterInput = Omit<PrinterConfig, "id"> & { id?: string | null };

export interface PrinterStatus {
  state: "none" | "online" | "offline" | "dialog";
  printer: PrinterConfig | null;
  message: string | null;
}

export interface SerialPortInfo {
  name: string;
  description: string;
  /** Port of a paired Bluetooth device, when the OS reports it. */
  bluetooth: boolean;
}

/** A nearby Bluetooth LE device found by scan_bluetooth. */
export interface BleDevice {
  /** Printer address to store: `ble:<id>`. */
  address: string;
  name: string;
  rssi: number | null;
  likelyPrinter: boolean;
}

/** Error shape produced by AppError's Serialize impl. */
export interface AppError {
  code: string;
  message: string;
  details?: string | null;
}

export interface SubcategoryRecord {
  id: string;
  categoryId: string;
  name: string;
  sortOrder: number;
  updatedAt: string;
}

export interface CategoryRecord {
  id: string;
  name: string;
  colorHex: string;
  sortOrder: number;
  updatedAt: string;
  subcategories: SubcategoryRecord[];
}

export interface ImportedImageBundle {
  relPath: string;
  imageBase64: string;
}

export interface SyncQueueItem {
  id: string;
  entityType: string;
  entityId: string;
  action: "upsert" | "delete" | string;
  payloadJson: string;
  retryCount: number;
  createdAt: string;
}
