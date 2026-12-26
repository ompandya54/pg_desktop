// Mirrors src-tauri/src/models.rs (serde camelCase). Keep in sync.

export type PaperWidth = "58mm" | "80mm";
/** Printigo payment modes (same strings as mobile and the backend). */
export type PaymentMethod = "Cash" | "Card" | "UPI / QR" | "Split" | "Credit / Due";
export type OrderChannel = "direct" | "takeaway" | "swiggy" | "zomato";
export type ReceiptTemplate = "modern" | "classic" | "cafe";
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
  // Printigo mobile parity
  fssaiNumber: string;
  upiId: string;
  socialHandle: string;
  kitchenSlipMode: "combined" | "separate";
  showUpiQrCode: boolean;
  showBillBarcode: boolean;
  showGstDetails: boolean;
  showCustomerInfo: boolean;
  showStoreLogo: boolean;
  showStoreName: boolean;
  receiptTemplate: ReceiptTemplate;
  countryCode: string;
  dialCode: string;
  printerCurrencySymbol: string;
  taxIdLabel: string;
  splitGstCgstSgst: boolean;
  useLocalTimezone: boolean;
  /** true (default): packaging is not taxed. */
  chargesTaxExcluded: boolean;
  packagingCharge: number;
  defaultCustomerName: string;
  swiggyEnabled: boolean;
  zomatoEnabled: boolean;
  urbanPiperLocationId: string;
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
  serverId?: string;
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
  mrp?: number | null;
  /** PERCENT 0..100; null = shop rate. */
  taxRate?: number | null;
  imageUrl?: string;
  serverId?: string;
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
  mrp?: number | null;
  /** PERCENT 0..100; null = shop rate. */
  taxRate?: number | null;
  imageUrl?: string;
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
  /** PERCENT applied to this line; null = bill rate. */
  taxRate?: number | null;
  notes?: string | null;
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
  taxIdLabel?: string;
  fssaiNumber?: string;
  upiId?: string;
  socialHandle?: string;
  printerCurrencySymbol?: string;
  receiptTemplate?: string;
  kitchenSlipMode?: string;
  showUpiQrCode?: boolean;
  showBillBarcode?: boolean;
  showGstDetails?: boolean;
  showCustomerInfo?: boolean;
  showStoreLogo?: boolean;
  showStoreName?: boolean;
  splitGstCgstSgst?: boolean;
}

export interface SplitPayment {
  mode: PaymentMethod | string;
  amount: number;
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
  paymentMethod: PaymentMethod | string;
  shop: ShopSnapshot;
  discountKind?: DiscountKind;
  discountValue?: number;
  packagingCharge?: number;
  splitPayments?: SplitPayment[];
  khataDueAmount?: number;
  tableOrToken?: string;
  orderChannel?: OrderChannel | string;
  externalOrderId?: string;
  isVoided?: boolean;
  serverId?: string;
  updatedAt?: string;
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
  /** PERCENT override; null = product rate → shop rate. */
  taxRate?: number | null;
  notes?: string | null;
}

export interface CheckoutInput {
  items: CartItemInput[];
  discount: Discount;
  customerName: string;
  customerPhone: string;
  paymentMethod: PaymentMethod;
  paidAmount?: number;
  allowOversell: boolean;
  splitPayments?: SplitPayment[];
  packagingCharge?: number;
  orderChannel?: OrderChannel;
  tableOrToken?: string | null;
  externalOrderId?: string | null;
  /** Number reserved by an open table / held bill. */
  billNumber?: string | null;
}

export interface SettlementResult {
  entryId: string;
  amountApplied: number;
  dueAfter: number;
}

export interface SalesFilter {
  from?: string | null;
  to?: string | null;
  search?: string | null;
  paymentMethod?: string | null;
  limit?: number | null;
  orderChannel?: string | null;
  includeVoided?: boolean;
}

/* ------------------------------------------------------------ khata */

export interface KhataEntry {
  id: string;
  customerKey: string;
  customerName: string;
  customerPhone: string;
  type: "debit" | "credit";
  amount: number;
  note: string;
  billNumber: string;
  date: string;
  updatedAt: string;
}

export interface KhataInput {
  id?: string | null;
  customerName: string;
  customerPhone: string;
  type: "debit" | "credit";
  amount: number;
  note?: string;
  billNumber?: string;
  date?: string;
}

export interface KhataSummary {
  customerKey: string;
  customerName: string;
  customerPhone: string;
  totalDebit: number;
  totalCredit: number;
  dueBalance: number;
  entryCount: number;
  lastTransactionDate: string;
}

export interface CustomerLedger {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  dueBalance: number;
  totalSpent: number;
  visitCount: number;
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------- tables & held orders */

/** Mobile `Bill` map, stored verbatim (item taxRate is a DECIMAL here). */
export type MobileBillMap = Record<string, unknown>;

export interface DiningTable {
  id: string;
  name: string;
  section: string;
  seats: number;
  sortOrder: number;
  status: "available" | "occupied" | "billPrinted";
  activeBill: MobileBillMap | null;
  printedKotQuantities: Record<string, number>;
  kotCount: number;
  occupiedAt: string | null;
  note: string;
  updatedAt: string;
}

export interface HeldOrder {
  id: string;
  tag: string;
  note: string;
  bill: MobileBillMap;
  itemCount: number;
  estimatedTotal: number;
  createdAt: string;
  updatedAt: string;
}

/* ---------------------------------------------------------------- sync */

export interface Tombstone {
  entity: "product" | "sale" | "khata" | "table" | "heldOrder";
  ref: string;
}

export interface OutProduct extends Product {
  baseStock: number;
  variantBaseStock: Record<string, number>;
}

export interface OutCategory {
  id: string;
  name: string;
  categoryName: string | null;
  deleted: boolean;
  updatedAt: string;
}

export interface SyncOutbox {
  products: OutProduct[];
  sales: SaleRecord[];
  khata: KhataEntry[];
  tables: DiningTable[];
  heldOrders: HeldOrder[];
  stockMovements: StockMovement[];
  categories: OutCategory[];
  shop: ShopProfile | null;
  deleted: Tombstone[];
}

/** `[localId, updatedAt]` pairs the cloud accepted. */
export type AckRow = [string, string];

export interface PushedAck {
  products?: AckRow[];
  sales?: AckRow[];
  khata?: AckRow[];
  tables?: AckRow[];
  heldOrders?: AckRow[];
  stockMovements?: string[];
  categories?: AckRow[];
  shopUpdatedAt?: string | null;
  deleted?: Tombstone[];
  renamedSales?: { id: string; billNumber: string }[];
}

export interface SyncInbox {
  products?: Product[];
  sales?: SaleRecord[];
  khata?: KhataEntry[];
  tables?: DiningTable[];
  heldOrders?: HeldOrder[];
  categories?: { name: string; categoryName?: string | null; deleted?: boolean }[];
  shop?: ShopProfile | null;
  deleted?: { entity: string; id: string; clientId?: string | null; deletedAt?: string }[];
}

export interface ApplyResult {
  applied: number;
  keptLocal: number;
  deleted: number;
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
