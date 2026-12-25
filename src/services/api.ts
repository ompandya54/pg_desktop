// Typed wrappers around Tauri IPC commands (src-tauri/src/commands/mod.rs).
import { invoke } from "@tauri-apps/api/core";
import type {
  AppError, BleDevice, CategoryRecord, CheckoutInput, CodeMatch, ImportedImageBundle, PaymentMethod, PrinterConfig,
  PrinterInput, PrinterStatus, Product, ProductInput, SaleRecord, SalesFilter, SerialPortInfo, SettlementResult,
  ShopProfile, StockMovement, SubcategoryRecord, SyncQueueItem,
} from "../types";

/** Normalise anything thrown by invoke() into an AppError. */
export function toAppError(e: unknown): AppError {
  if (e && typeof e === "object" && "code" in e && "message" in e) return e as AppError;
  if (typeof e === "string") return { code: "INTERNAL", message: e };
  if (e instanceof Error) return { code: "INTERNAL", message: e.message };
  return { code: "INTERNAL", message: "Something went wrong" };
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw toAppError(e);
  }
}

export const api = {
  appInfo: () => call<{ version: string; dataDir: string }>("app_info"),
  seedDemoData: (replace: boolean) => call<number>("seed_demo_data", { replace }),

  getShopProfile: () => call<ShopProfile>("get_shop_profile"),
  saveShopProfile: (profile: ShopProfile) => call<ShopProfile>("save_shop_profile", { profile }),
  importImage: (sourcePath: string, kind: "logo" | "product") => call<string>("import_image", { sourcePath, kind }),
  importImageBundle: (sourcePath: string, kind: "logo" | "product") =>
    call<ImportedImageBundle>("import_image_bundle", { sourcePath, kind }),
  readImage: (relPath: string) => call<string>("read_image", { relPath }),

  listProducts: (includeInactive: boolean) => call<Product[]>("list_products", { includeInactive }),
  listCategories: () => call<string[]>("list_categories"),
  upsertProduct: (input: ProductInput) => call<Product>("upsert_product", { input }),
  deleteProducts: (ids: string[]) => call<{ deleted: number; archived: number }>("delete_products", { ids }),
  setProductsActive: (ids: string[], active: boolean) => call<number>("set_products_active", { ids, active }),
  findProductByCode: (code: string) => call<CodeMatch | null>("find_product_by_code", { code }),
  adjustStock: (adjustment: { productId: string; variantId: string | null; changeQty: number; reason: string; note: string }) =>
    call<StockMovement>("adjust_stock", { adjustment }),
  listStockMovements: (productId: string, limit?: number) => call<StockMovement[]>("list_stock_movements", { productId, limit }),

  createSale: (input: CheckoutInput) => call<SaleRecord>("create_sale", { input }),
  listSales: (filter: SalesFilter) => call<SaleRecord[]>("list_sales", { filter }),
  getSale: (id: string) => call<SaleRecord>("get_sale", { id }),
  updateSalePayment: (id: string, paymentMethod: PaymentMethod) => call<SaleRecord>("update_sale_payment", { id, paymentMethod }),

  listPrinters: () => call<PrinterConfig[]>("list_printers"),
  savePrinter: (input: PrinterInput) => call<PrinterConfig>("save_printer", { input }),
  deletePrinter: (id: string) => call<void>("delete_printer", { id }),
  setDefaultPrinter: (id: string) => call<void>("set_default_printer", { id }),
  listSerialPorts: () => call<SerialPortInfo[]>("list_serial_ports"),
  listSystemPrinters: () => call<string[]>("list_system_printers"),
  scanBluetooth: (seconds?: number) => call<BleDevice[]>("scan_bluetooth", { seconds }),
  connectBluetooth: (address: string) => call<void>("connect_bluetooth", { address }),
  testPrint: (printerId: string) => call<void>("test_print", { printerId }),
  printSale: (saleId: string, printerId?: string) => call<void>("print_sale", { saleId, printerId }),
  printerStatus: () => call<PrinterStatus>("printer_status"),

  getSetting: (key: string) => call<string | null>("get_setting", { key }),
  setSetting: (key: string, value: string) => call<void>("set_setting", { key, value }),
  getSettingsBatch: (keys: string[]) => call<Record<string, string>>("get_settings_batch", { keys }),
  setSettingsBatch: (entries: Record<string, string>) => call<void>("set_settings_batch", { entries }),
  listSyncQueue: (limit?: number) => call<SyncQueueItem[]>("list_sync_queue", { limit }),
  countPendingSync: () => call<number>("count_pending_sync"),
  markQueueItemsSynced: (ids: string[]) => call<void>("mark_queue_items_synced", { ids }),
  markAllDirty: () => call<void>("mark_all_dirty"),
  applySyncPull: (payload: {
    products: Record<string, unknown>[];
    customers: Record<string, unknown>[];
    sales: Record<string, unknown>[];
    categories: Record<string, unknown>[];
    stockMovements?: Record<string, unknown>[];
    shop?: Record<string, unknown> | null;
  }) => call<number>("apply_sync_pull", { payload }),
  listCategoryRecords: () => call<CategoryRecord[]>("list_category_records"),
  upsertCategory: (input: { id?: string | null; name: string; colorHex?: string; sortOrder?: number }) =>
    call<CategoryRecord>("upsert_category", input),
  deleteCategory: (id: string) => call<void>("delete_category", { id }),
  upsertSubcategory: (input: { id?: string | null; categoryId: string; name: string; sortOrder?: number }) =>
    call<SubcategoryRecord>("upsert_subcategory", input),
  deleteSubcategory: (id: string) => call<void>("delete_subcategory", { id }),
  receiveCustomerPayment: (customerName: string, customerPhone: string, amount: number) =>
    call<SettlementResult>("receive_customer_payment", { customerName, customerPhone, amount }),
  deleteCustomer: (customerName: string, customerPhone: string) =>
    call<void>("delete_customer", { customerName, customerPhone }),
  renameCustomer: (oldName: string, oldPhone: string, newName: string, newPhone: string) =>
    call<void>("rename_customer", { oldName, oldPhone, newName, newPhone }),
  openExternalUrl: (url: string) => call<void>("open_external_url", { url }),
  startOauthListener: () => call<number>("start_oauth_listener"),
  isMacAppStore: () => call<boolean>("is_mac_app_store"),
  storekitFetchProduct: (productId: string) =>
    call<{ id: string; displayName: string; description: string; displayPrice: string; price: number }>(
      "storekit_fetch_product",
      { productId },
    ),
  storekitPurchase: (productId: string) =>
    call<{ productId: string; transactionId: string; expiresAtMs: number }>("storekit_purchase", { productId }),
  storekitRestore: (productId: string) =>
    call<{ productId: string; transactionId: string; expiresAtMs: number } | null>("storekit_restore", { productId }),
};
