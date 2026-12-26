// Typed wrappers around Tauri IPC commands (src-tauri/src/commands/mod.rs).
import { invoke } from "@tauri-apps/api/core";
import type {
  AppError, ApplyResult, BleDevice, CategoryRecord, CheckoutInput, CodeMatch, CustomerLedger, DiningTable, HeldOrder,
  ImportedImageBundle, KhataEntry, KhataInput, KhataSummary, PaymentMethod, PrinterConfig, PrinterInput, PrinterStatus,
  Product, ProductInput, PushedAck, SaleRecord, SalesFilter, SerialPortInfo, SettlementResult, ShopProfile, SplitPayment,
  StockMovement, SubcategoryRecord, SyncInbox, SyncOutbox,
} from "../types";

/** Normalise anything thrown by invoke() into an AppError. */
export function toAppError(e: unknown): AppError {
  if (e && typeof e === "object" && "code" in e && "message" in e) return e as AppError;
  if (typeof e === "string") return { code: "INTERNAL", message: e };
  if (e instanceof Error) return { code: "INTERNAL", message: e.message };
  return { code: "INTERNAL", message: "Something went wrong" };
}

/** Commands that change synced business data: each one schedules a cloud sync. */
const SYNCED_WRITES = new Set([
  "save_shop_profile", "upsert_product", "delete_products", "set_products_active", "adjust_stock", "create_sale",
  "update_sale_payment", "void_sale", "delete_sales", "save_khata_entry", "delete_khata_entry", "save_table", "delete_table",
  "reorder_tables", "hold_order", "remove_held_order", "upsert_category", "delete_category", "upsert_subcategory",
  "delete_subcategory", "receive_customer_payment", "delete_customer", "rename_customer", "upsert_customer",
]);
let onSyncedWrite: (() => void) | null = null;
/** Registered once by the app (the sync store) to debounce a sync after local edits. */
export function setSyncedWriteListener(fn: (() => void) | null) {
  onSyncedWrite = fn;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  let out: T;
  try {
    out = await invoke<T>(cmd, args);
  } catch (e) {
    throw toAppError(e);
  }
  if (SYNCED_WRITES.has(cmd)) onSyncedWrite?.();
  return out;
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
  updateSalePayment: (id: string, paymentMethod: PaymentMethod, splitPayments?: SplitPayment[]) =>
    call<SaleRecord>("update_sale_payment", { id, paymentMethod, splitPayments: splitPayments ?? null }),
  voidSale: (id: string, restock: boolean) => call<SaleRecord>("void_sale", { id, restock }),
  deleteSales: (ids: string[]) => call<number>("delete_sales", { ids }),
  peekBillNumber: () => call<string>("peek_bill_number"),

  listKhataSummaries: () => call<KhataSummary[]>("list_khata_summaries"),
  listKhataEntries: (customerKey: string) => call<KhataEntry[]>("list_khata_entries", { customerKey }),
  saveKhataEntry: (input: KhataInput) => call<KhataEntry>("save_khata_entry", { input }),
  deleteKhataEntry: (id: string) => call<void>("delete_khata_entry", { id }),

  listTables: () => call<DiningTable[]>("list_tables"),
  saveTable: (table: Partial<DiningTable> & { name: string }) => call<DiningTable>("save_table", { table }),
  deleteTable: (id: string) => call<void>("delete_table", { id }),
  reorderTables: (ids: string[]) => call<void>("reorder_tables", { ids }),
  listHeldOrders: () => call<HeldOrder[]>("list_held_orders"),
  holdOrder: (order: Partial<HeldOrder> & { tag: string; bill: HeldOrder["bill"] }) => call<HeldOrder>("hold_order", { order }),
  removeHeldOrder: (id: string) => call<void>("remove_held_order", { id }),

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
  printKot: (
    input: { tableOrToken: string; customerName: string; billNumber: string; kotNumber: number; items: { name: string; quantity: number; notes: string | null }[] },
    printerId?: string,
  ) => call<void>("print_kot", { input, printerId }),
  printerStatus: () => call<PrinterStatus>("printer_status"),

  getSetting: (key: string) => call<string | null>("get_setting", { key }),
  setSetting: (key: string, value: string) => call<void>("set_setting", { key, value }),
  getSettingsBatch: (keys: string[]) => call<Record<string, string>>("get_settings_batch", { keys }),
  setSettingsBatch: (entries: Record<string, string>) => call<void>("set_settings_batch", { entries }),
  syncCollectOutbox: (limit?: number) => call<SyncOutbox>("sync_collect_outbox", { limit: limit ?? null }),
  syncMarkPushed: (ack: PushedAck) => call<number>("sync_mark_pushed", { ack }),
  syncApplyInbox: (inbox: SyncInbox) => call<ApplyResult>("sync_apply_inbox", { inbox }),
  countPendingSync: () => call<number>("count_pending_sync"),
  markAllDirty: () => call<void>("mark_all_dirty"),
  wipeBusinessData: () => call<void>("wipe_business_data"),
  listCategoryRecords: () => call<CategoryRecord[]>("list_category_records"),
  upsertCategory: (input: { id?: string | null; name: string; colorHex?: string; sortOrder?: number }) =>
    call<CategoryRecord>("upsert_category", input),
  deleteCategory: (id: string) => call<void>("delete_category", { id }),
  upsertSubcategory: (input: { id?: string | null; categoryId: string; name: string; sortOrder?: number }) =>
    call<SubcategoryRecord>("upsert_subcategory", input),
  deleteSubcategory: (id: string) => call<void>("delete_subcategory", { id }),
  listCustomers: () => call<CustomerLedger[]>("list_customers"),
  receiveCustomerPayment: (customerName: string, customerPhone: string, amount: number, note?: string) =>
    call<SettlementResult>("receive_customer_payment", { customerName, customerPhone, amount, note: note ?? null }),
  deleteCustomer: (customerName: string, customerPhone: string) =>
    call<void>("delete_customer", { customerName, customerPhone }),
  renameCustomer: (oldName: string, oldPhone: string, newName: string, newPhone: string) =>
    call<void>("rename_customer", { oldName, oldPhone, newName, newPhone }),
  openExternalUrl: (url: string) => call<void>("open_external_url", { url }),
  saveDownload: (filename: string, base64Data: string) => call<string>("save_download", { filename, base64Data }),
  startOauthListener: () => call<number>("start_oauth_listener"),
};
