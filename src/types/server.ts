// Shapes returned by the Printigo backend (E:\printigo backend, API_DOCS.md).
// Only what the desktop uses; unknown fields are ignored.

export interface ApiUser {
  id: string;
  name: string;
  email: string;
  role: "owner" | "admin" | string;
  avatar?: string | null;
  isVerified: boolean;
}

export interface AuthResult {
  token?: string;
  user?: ApiUser;
  requiresVerification?: boolean;
  email?: string;
}

export type PlanType = "trial" | "monthly" | "yearly" | "lifetime";

/** `GET /license/me` (mobile UserLicense map). */
export interface License {
  uid: string;
  email: string;
  owner_name: string;
  shop_name: string;
  phone_number: string;
  plan_type: PlanType;
  is_active: boolean;
  trial_days: number;
  subscription_expires_at: string | null;
  country_code: string | null;
  app_version?: string | null;
  personal_notice?: string | null;
  deletion_scheduled_for?: string | null;
  created_at?: string;
  serverTime: string;
}

export interface LicensePing {
  is_active: boolean;
  plan_type: PlanType;
  subscription_expires_at: string | null;
  serverTime: string;
}

/** `GET /config/app-control` (public, cached 60 s on the server). */
export interface AppControl {
  min_app_version: string;
  latest_app_version: string;
  is_maintenance_mode: boolean;
  maintenance_message: string;
  is_announcement_active: boolean;
  announcement_title: string;
  announcement_message: string;
  support_phone_number: string;
  admin_upi_id: string;
  paypal_me_handle: string;
  monthly_price: number;
  monthly_original_price: number;
  yearly_price: number;
  yearly_original_price: number;
  lifetime_price: number;
  lifetime_original_price: number;
  printer_price: number;
  monthly_price_usd: number;
  monthly_original_price_usd: number;
  yearly_price_usd: number;
  yearly_original_price_usd: number;
  lifetime_price_usd: number;
  lifetime_original_price_usd: number;
  default_trial_days: number;
  updatedAt?: string;
}

export interface PaymentRequest {
  id?: string;
  _id?: string;
  plan_type: Exclude<PlanType, "trial">;
  plan_title: string;
  currency: string;
  amount: number;
  payment_method: string;
  txn_reference: string;
  status: "pending" | "approved" | "rejected";
  rejection_reason?: string | null;
  createdAt: string;
  reviewed_at?: string | null;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  total?: number;
}

/** Server ShopProfile (camelCase). `taxRate` is a DECIMAL 0..1. */
export interface ServerShop {
  name?: string;
  address?: string;
  phone?: string;
  email?: string;
  footerMessage?: string;
  gstNumber?: string;
  fssaiNumber?: string;
  taxRate?: number;
  taxLabel?: string;
  taxIdLabel?: string;
  taxInclusive?: boolean;
  splitGstCgstSgst?: boolean;
  currencySymbol?: string;
  printerCurrencySymbol?: string;
  currencyCode?: string;
  countryCode?: string;
  dialCode?: string;
  locale?: string;
  useLocalTimezone?: boolean;
  logoPath?: string;
  logoBase64?: string | null;
  upiId?: string;
  socialHandle?: string;
  showOrderTokenSlip?: boolean;
  kitchenSlipMode?: "combined" | "separate";
  showUpiQrCode?: boolean;
  showBillBarcode?: boolean;
  showGstDetails?: boolean;
  showCustomerInfo?: boolean;
  showStoreLogo?: boolean;
  showStoreName?: boolean;
  receiptTemplate?: "modern" | "classic" | "cafe";
  paperSize?: "58mm" | "80mm";
  defaultCustomerName?: string;
  defaultCustomerPhone?: string;
  stockPolicy?: "block" | "warn";
  swiggyEnabled?: boolean;
  swiggyOutletId?: string;
  zomatoEnabled?: boolean;
  zomatoOutletId?: string;
  urbanPiperLocationId?: string;
  defaultPackagingCharge?: number;
  chargesTaxExcluded?: boolean;
  updatedAt?: string;
}

export interface ServerVariant {
  id: string;
  clientId?: string;
  name: string;
  sku?: string;
  barcode?: string;
  price: number;
  costPrice?: number | null;
  stockQty?: number | null;
  lowStockThreshold?: number;
}

/** Server product. `taxRate` is a PERCENT 0..100. */
export interface ServerProduct {
  id: string;
  clientId?: string;
  name: string;
  price: number;
  costPrice?: number | null;
  mrp?: number | null;
  taxRate?: number | null;
  category?: string;
  subCategory?: string;
  sku?: string;
  barcode?: string;
  unit?: string;
  stockQty?: number | null;
  lowStockThreshold?: number;
  trackInventory?: boolean;
  isActive?: boolean;
  imageUrl?: string;
  imagePath?: string;
  hasImage?: boolean;
  imageBase64?: string;
  variants?: ServerVariant[];
  updatedAt?: string;
  createdAt?: string;
}

export interface ServerSaleItem {
  productId?: string | null;
  variantId?: string | null;
  name: string;
  variantName?: string | null;
  category?: string;
  subCategory?: string;
  quantity: number;
  unitPrice: number;
  costPrice?: number | null;
  notes?: string | null;
  /** DECIMAL 0..1 */
  taxRate?: number | null;
  lineTotal?: number;
}

export interface ServerSale {
  id: string;
  clientId?: string | null;
  billNumber: string;
  billDate?: string;
  date: string;
  customerName?: string;
  customerPhone?: string;
  items?: ServerSaleItem[];
  itemCount?: number;
  subtotal?: number;
  discountAmount?: number;
  /** DECIMAL 0..1 */
  taxRate?: number;
  taxLabel?: string;
  taxInclusive?: boolean;
  taxAmount?: number;
  packagingCharge?: number;
  grandTotal: number;
  paymentMode: string;
  splitPayments?: { mode: string; amount: number }[];
  khataDueAmount?: number;
  tableOrToken?: string | null;
  orderChannel?: "direct" | "takeaway" | "swiggy" | "zomato";
  externalOrderId?: string;
  shop?: Record<string, unknown>;
  updatedAt?: string;
}

export interface ServerKhataEntry {
  id: string;
  clientId?: string | null;
  customerName: string;
  customerPhone?: string;
  customerKey?: string;
  type: "debit" | "credit";
  amount: number;
  billNumber?: string | null;
  note?: string | null;
  date: string;
  updatedAt?: string;
}

export interface KhataSummaryRow {
  customerKey: string;
  customerName: string;
  customerPhone: string;
  totalDebit: number;
  totalCredit: number;
  dueBalance: number;
  entryCount: number;
  lastTransactionDate: string;
}

export interface ServerCustomer {
  key: string;
  name: string;
  phone: string;
  visits: number;
  totalSpent: number;
  lastVisit: string;
  creditDue: number;
}

/** Mobile `Bill` map stored on tables / held orders (item taxRate DECIMAL). */
export interface MobileBill {
  items: { name: string; quantity: number; price: number; category?: string; subCategory?: string; variant?: string; notes?: string; productId?: string; variantId?: string; taxRate?: number }[];
  taxRate?: number;
  taxInclusive?: boolean;
  discount?: number;
  packagingCharge?: number;
  customerName?: string;
  customerPhone?: string;
  tableOrToken?: string;
  [k: string]: unknown;
}

export interface ServerTable {
  id: string;
  clientId: string;
  name: string;
  section: string;
  seats: number;
  sortOrder: number;
  status: "available" | "occupied" | "billPrinted";
  activeBill?: MobileBill | null;
  printedKotQuantities?: Record<string, number>;
  kotCount?: number;
  occupiedAt?: string | null;
  note?: string | null;
  itemCount?: number;
  total?: number;
  updatedAt?: string;
}

export interface ServerHeldOrder {
  id: string;
  clientId?: string;
  tag: string;
  note?: string | null;
  bill?: MobileBill;
  itemCount: number;
  estimatedTotal: number;
  createdAt: string;
  updatedAt?: string;
}

export interface SyncDeleted {
  entity: "product" | "sale" | "khata" | "table" | "heldOrder" | string;
  id: string;
  clientId?: string | null;
  deletedAt: string;
}

export interface SyncPull {
  products: ServerProduct[];
  sales: ServerSale[];
  khata: ServerKhataEntry[];
  tables: ServerTable[];
  heldOrders: ServerHeldOrder[];
  shop?: ServerShop | null;
  categories?: { name: string; isCustom?: boolean; isDeleted?: boolean }[];
  subcategories?: { categoryName: string; name: string; isCustom?: boolean; isDeleted?: boolean }[];
  deleted?: SyncDeleted[];
  syncTime: string;
  nextCursor: string | null;
}

export interface PushCounts {
  inserted: number;
  updated: number;
  failed: number;
}

export interface SyncPushResult {
  products?: PushCounts;
  sales?: PushCounts & { renamed?: { clientId: string; from: string; billNumber: string }[] };
  khata?: PushCounts;
  tables?: PushCounts;
  heldOrders?: PushCounts;
  stockMovements?: { applied: number; duplicate: number; skipped: number; invalid: number };
  deleted?: number;
  serverTime: string;
}

export interface ReportOverview {
  from: string;
  to: string;
  revenue: number;
  bills: number;
  avgBill: number;
  itemsSold: number;
  taxTotal: number;
  discountTotal: number;
  packagingTotal: number;
  creditDue: number;
  netSales: number;
  costTotal: number;
  estimatedProfit: number;
  uncostedLines: number;
  paymentBreakdown: { mode: string; amount: number; count: number }[];
}

export interface BackupSnapshot {
  id: string;
  name: string;
  kind: "manual" | "auto" | "safety";
  sizeBytes: number;
  platform: string;
  shopName: string;
  productCount: number;
  salesCount: number;
  khataCount: number;
  dueBalance: number;
  backupVersion: number;
  isPinned: boolean;
  createdAt: string;
}

export interface AggregatorOrder {
  id: string;
  channel: "swiggy" | "zomato";
  externalOrderId: string;
  customerName?: string;
  customerPhone?: string;
  items: { name: string; variantName?: string | null; quantity: number; unitPrice: number }[];
  subtotal: number;
  packagingCharge: number;
  taxAmount: number;
  totalAmount: number;
  status: "pending" | "accepted" | "rejected";
  saleId?: string | null;
  createdAt: string;
}
