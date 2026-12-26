/**
 * Typed client for the Printigo REST API (E:\printigo backend\API_DOCS.md).
 *
 * - Envelope: { success, message, data } / { success:false, code, message, details }
 * - Every call sends x-platform + x-app-version; authenticated calls also send
 *   Authorization: Bearer <JWT> and x-device-time (clock-tamper check).
 * - 60 s timeout (Render free plan cold start); after 4 s the UI shows "waking server".
 * - Errors are thrown as ApiError and *branch on `code`, never on `message`*.
 *   Gate codes (401/402/403/409 CLOCK_TAMPERED/429) are also broadcast to the
 *   listener registered with `onApiError` (the system gate store).
 */
import { useNetStore } from "../stores/useNetStore";
import type {
  AggregatorOrder, ApiUser, AppControl, AuthResult, BackupSnapshot, KhataSummaryRow, License, LicensePing, Page,
  PaymentRequest, ReportOverview, ServerCustomer, ServerHeldOrder, ServerKhataEntry, ServerProduct, ServerSale,
  ServerShop, ServerTable, SyncPull, SyncPushResult,
} from "../types/server";

export const DEFAULT_API_BASE = "https://printigo-backend.onrender.com/api/v1";
export const API_BASE: string = (import.meta.env?.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, "") || DEFAULT_API_BASE;
export const APP_VERSION: string = (import.meta.env?.VITE_APP_VERSION as string | undefined) || "1.0.0";
export const REQUEST_TIMEOUT_MS = 60_000;
const WAKING_AFTER_MS = 4_000;

/** Codes that move the app to a system gate screen. */
export const GATE_CODES = new Set(["UNAUTHORIZED", "TOKEN_REVOKED", "LICENSE_EXPIRED", "ACCOUNT_SUSPENDED", "ACCOUNT_DISABLED", "CLOCK_TAMPERED"]);

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  constructor(status: number, code: string, message: string, details: unknown = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
  /** No response at all (offline, DNS, CORS, timeout). Safe to retry later. */
  get isNetwork() {
    return this.status === 0;
  }
  get isTimeout() {
    return this.code === "TIMEOUT";
  }
  get isRateLimited() {
    return this.status === 429;
  }
}

export const isApiError = (e: unknown): e is ApiError => e instanceof ApiError;

/* ----------------------------- session ----------------------------- */

let authToken: string | null = null;
export const setAuthToken = (token: string | null) => {
  authToken = token;
};
export const getAuthToken = () => authToken;

type ErrorListener = (err: ApiError) => void;
let errorListener: ErrorListener | null = null;
/** The gate store subscribes here (one listener). */
export function onApiError(listener: ErrorListener | null) {
  errorListener = listener;
}

/* ----------------------------- core ----------------------------- */

type Query = Record<string, string | number | boolean | null | undefined>;

export interface RequestOptions {
  query?: Query;
  body?: unknown;
  /** Raw body (backup upload) — sent as-is with `contentType`. */
  raw?: BodyInit;
  contentType?: string;
  /** Send the bearer token (default true). */
  auth?: boolean;
  timeoutMs?: number;
  /** Return the raw Response body as a Blob (downloads). */
  blob?: boolean;
  signal?: AbortSignal;
  /** Don't broadcast gate errors (e.g. background license ping handles them itself). */
  silent?: boolean;
}

function buildUrl(path: string, query?: Query) {
  const url = new URL(API_BASE + (path.startsWith("/") ? path : `/${path}`));
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

export async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  const { query, body, raw, contentType, auth = true, timeoutMs = REQUEST_TIMEOUT_MS, blob = false, signal, silent = false } = opts;
  const headers: Record<string, string> = {
    Accept: "application/json",
    "x-platform": "desktop",
    "x-app-version": APP_VERSION,
  };
  if (auth) {
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    headers["x-device-time"] = new Date().toISOString();
  }
  let payload: BodyInit | undefined;
  if (raw !== undefined) {
    payload = raw;
    if (contentType) headers["Content-Type"] = contentType;
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers["Content-Type"] = "application/json";
  }

  const ctrl = new AbortController();
  const onOuterAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onOuterAbort);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  const net = useNetStore.getState();
  net.begin();
  const wakeTimer = setTimeout(() => useNetStore.getState().setWaking(true), WAKING_AFTER_MS);
  let reached = false;

  try {
    let res: Response;
    try {
      res = await fetch(buildUrl(path, query), { method, headers, body: payload, signal: ctrl.signal });
    } catch {
      if (timedOut) throw new ApiError(0, "TIMEOUT", "The server took too long to respond. Check your internet and try again.");
      if (signal?.aborted) throw new ApiError(0, "ABORTED", "Request cancelled");
      throw new ApiError(0, "NETWORK_ERROR", "You're offline or the server can't be reached. Your work is saved on this computer.");
    }
    reached = true;

    if (blob && res.ok) return (await res.blob()) as T;

    const type = res.headers.get("content-type") || "";
    let json: { success?: boolean; data?: unknown; code?: string; message?: string; details?: unknown } | null = null;
    if (type.includes("json")) {
      try {
        json = await res.json();
      } catch {
        json = null;
      }
    }
    if (res.ok && (json === null || json.success !== false)) {
      return (json && "data" in json ? json.data : json) as T;
    }
    const err = new ApiError(
      res.status,
      json?.code || (res.status === 429 ? "RATE_LIMITED" : `HTTP_${res.status}`),
      json?.message || `Request failed (${res.status})`,
      json?.details ?? null,
    );
    if (!silent && (GATE_CODES.has(err.code) || err.status === 429)) errorListener?.(err);
    throw err;
  } finally {
    clearTimeout(timer);
    clearTimeout(wakeTimer);
    signal?.removeEventListener("abort", onOuterAbort);
    useNetStore.getState().end(reached);
  }
}

const get = <T>(path: string, query?: Query, o?: RequestOptions) => request<T>("GET", path, { ...o, query });
const post = <T>(path: string, body?: unknown, o?: RequestOptions) => request<T>("POST", path, { ...o, body });
const put = <T>(path: string, body?: unknown, o?: RequestOptions) => request<T>("PUT", path, { ...o, body });
const patch = <T>(path: string, body?: unknown, o?: RequestOptions) => request<T>("PATCH", path, { ...o, body });
const del = <T>(path: string, body?: unknown, o?: RequestOptions) => request<T>("DELETE", path, { ...o, body });
const enc = encodeURIComponent;

/* ----------------------------- endpoints ----------------------------- */

export const printigoApi = {
  health: () => get<{ db: string; uptime: number; serverTime: string }>("/health", undefined, { auth: false, timeoutMs: 20_000 }),

  config: {
    appControl: () => get<AppControl>("/config/app-control", undefined, { auth: false }),
  },

  auth: {
    register: (b: { name: string; email: string; password: string; shopName?: string }) => post<AuthResult>("/auth/register", b, { auth: false }),
    verifyOtp: (email: string, otp: string) => post<AuthResult>("/auth/verify-otp", { email, otp }, { auth: false }),
    resendOtp: (email: string) => post<{ email: string }>("/auth/resend-otp", { email }, { auth: false }),
    login: (email: string, password: string) => post<AuthResult>("/auth/login", { email, password }, { auth: false }),
    google: (idToken: string) => post<AuthResult>("/auth/google", { idToken }, { auth: false }),
    forgotPassword: (email: string) => post<{ email: string }>("/auth/forgot-password", { email }, { auth: false }),
    resetPassword: (email: string, otp: string, newPassword: string) => post<{ reset: true }>("/auth/reset-password", { email, otp, newPassword }, { auth: false }),
    changePassword: (currentPassword: string, newPassword: string) => post<{ token: string }>("/auth/change-password", { currentPassword, newPassword }),
    me: () => get<ApiUser>("/auth/me"),
    /** Permanent deletion. Re-auth: `{ password }` or `{ credential }` (fresh Google ID token). */
    deleteAccount: (reauth: { password?: string; credential?: string }) => del<{ deleted: true }>("/auth/account", reauth),
  },

  license: {
    me: () => get<License>("/license/me"),
    ping: (b: { app_version?: string; country_code?: string }, o?: RequestOptions) => post<LicensePing>("/license/ping", b, o),
    updateProfile: (b: { owner_name?: string; shop_name?: string; phone_number?: string }) => put<License>("/license/profile", b),
    requestDeletion: (reason?: string) => post<License>("/license/deletion-request", { reason }),
    cancelDeletion: () => post<License>("/license/deletion-cancel"),
  },

  payments: {
    create: (b: { plan_type: "monthly" | "yearly" | "lifetime"; plan_title: string; currency: string; amount: number; payment_method: string; txn_reference: string; country_code?: string }) =>
      post<PaymentRequest>("/payments/requests", b),
    latest: () => get<PaymentRequest | null>("/payments/requests/latest"),
    mine: (cursor?: string) => get<Page<PaymentRequest>>("/payments/requests/me", { cursor }),
  },

  shop: {
    get: (omitLogo = true) => get<ServerShop>("/shop/profile", { omitLogo }),
    update: (b: Partial<ServerShop>) => put<ServerShop>("/shop/profile", b),
  },

  categories: {
    list: (includeDeleted = false) => get<{ categories: { name: string }[]; subcategories: { categoryName: string; name: string }[] }>("/categories", { includeDeleted }),
    create: (name: string, categoryName?: string) => post<unknown>("/categories", categoryName ? { name, categoryName } : { name }),
    remove: (name: string, deactivate = false) => del<{ productsAffected: number }>(`/categories/${enc(name)}`, undefined, { query: { deactivate } }),
    removeSub: (categoryName: string, name: string, deactivate = false) =>
      del<{ productsAffected: number }>(`/categories/sub/${enc(categoryName)}/${enc(name)}`, undefined, { query: { deactivate } }),
  },

  products: {
    list: (q: Query = {}) => get<Page<ServerProduct>>("/products", q),
    get: (id: string) => get<ServerProduct>(`/products/${enc(id)}`),
    lookup: (code: string) => get<{ product: ServerProduct; variantId: string | null } | null>("/products/lookup", { code }),
    upsert: (b: Record<string, unknown>) => post<ServerProduct & { created?: boolean }>("/products/upsert", b),
    batchUpsert: (products: Record<string, unknown>[]) =>
      post<{ inserted: number; updated: number; skippedCount: number; skipped: { index: number; message: string }[] }>("/products/batch-upsert", { products }),
    remove: (ids: string[]) => post<{ deleted: number }>("/products/delete", { ids }),
    setActive: (ids: string[], isActive: boolean) => post<{ updated: number }>("/products/active", { ids, isActive }),
    adjustStock: (b: { productId: string; variantId?: string | null; changeQty: number; reason: string; note?: string }) => post<unknown>("/products/stock/adjust", b),
    movements: (productId: string, cursor?: string) => get<Page<Record<string, unknown>>>(`/products/${enc(productId)}/movements`, { cursor }),
  },

  sales: {
    list: (q: Query = {}) => get<Page<ServerSale>>("/sales", q),
    get: (id: string) => get<ServerSale>(`/sales/${enc(id)}`),
    create: (b: Record<string, unknown>) => post<ServerSale & { created?: boolean }>("/sales", b),
    updatePayment: (id: string, b: { paymentMode?: string; splitPayments?: { mode: string; amount: number }[] }) => patch<ServerSale>(`/sales/${enc(id)}/payment`, b),
    void: (id: string) => del<{ id: string; billNumber: string; restoredItems: number }>(`/sales/${enc(id)}`),
    clearAll: () => del<{ deleted: number; billSequenceReset: true }>("/sales", { confirm: true }, { query: { confirm: true } }),
  },

  khata: {
    summary: (q: Query = {}) => get<Page<KhataSummaryRow> & { totals?: { totalDue: number; customers: number } }>("/khata/summary", q),
    entries: (q: Query = {}) => get<Page<ServerKhataEntry>>("/khata/entries", q),
    add: (b: Record<string, unknown>) => post<ServerKhataEntry>("/khata/entries", b),
    update: (id: string, b: Record<string, unknown>) => put<ServerKhataEntry>(`/khata/entries/${enc(id)}`, b),
    remove: (id: string) => del<{ id: string }>(`/khata/entries/${enc(id)}`),
  },

  customers: {
    list: (q: Query = {}) => get<Page<ServerCustomer>>("/customers", q),
  },

  tables: {
    list: (summary = true) => get<ServerTable[]>("/tables", { summary }),
    seedDefaults: () => post<{ created: number }>("/tables/seed-defaults"),
    create: (b: Record<string, unknown>) => post<ServerTable>("/tables", b),
    get: (id: string) => get<ServerTable>(`/tables/${enc(id)}`),
    update: (id: string, b: Record<string, unknown>) => put<ServerTable>(`/tables/${enc(id)}`, b),
    remove: (id: string, force = false) => del<{ id: string }>(`/tables/${enc(id)}`, undefined, { query: { force } }),
    kot: (id: string, activeBill?: unknown) => post<{ kotNumber: number | null; items: { name: string; variant?: string; quantity: number }[]; tableOrToken: string }>(`/tables/${enc(id)}/kot`, { activeBill }),
    merge: (fromId: string, toId: string) => post<{ mode: "merge" | "shift" }>("/tables/merge", { fromId, toId }),
    settle: (id: string, b: Record<string, unknown>) => post<{ sale: ServerSale; table: ServerTable }>(`/tables/${enc(id)}/settle`, b),
  },

  heldOrders: {
    list: (includeBill = false) => get<Page<ServerHeldOrder>>("/held-orders", { includeBill }),
    get: (id: string) => get<ServerHeldOrder>(`/held-orders/${enc(id)}`),
    save: (b: { id: string; tag: string; bill: unknown }) => post<ServerHeldOrder>("/held-orders", b),
    remove: (id: string) => del<{ id: string }>(`/held-orders/${enc(id)}`),
  },

  reports: {
    overview: (q: Query) => get<ReportOverview>("/reports/overview", q),
    trend: (q: Query) => get<{ bucket: string; points: { bucket: string; revenue: number; bills: number; tax: number }[] }>("/reports/trend", q),
    topItems: (q: Query) => get<{ name: string; variantName?: string | null; category?: string; quantity: number; revenue: number }[]>("/reports/top-items", q),
    lowStock: (q: Query = {}) => get<ServerProduct[]>("/reports/low-stock", q),
  },

  upload: {
    image: (file: Blob, filename: string, folder: "products" | "logos" | "uploads" = "products") => {
      const form = new FormData();
      form.append("image", file, filename);
      return request<{ path: string; storage: "cloudinary" | "local"; publicId?: string }>("POST", "/upload/image", { raw: form, query: { folder } });
    },
  },

  sync: {
    pull: (q: { since?: string | null; cursor?: string | null; limit?: number }) => get<SyncPull>("/sync/pull", q),
    push: (b: Record<string, unknown>) => post<SyncPushResult>("/sync/push", b),
  },

  backup: {
    export: (gzip = true) => request<Blob>("GET", "/backup/export", { query: { gzip }, blob: true, timeoutMs: 120_000 }),
    snapshots: () => get<BackupSnapshot[]>("/backup/snapshots"),
    upload: (body: Blob, { gzip = true, auto = false, pin = false } = {}) =>
      request<{ snapshot?: BackupSnapshot; skipped?: boolean; retentionRemoved?: number }>("POST", "/backup/snapshots", {
        raw: body,
        contentType: gzip ? "application/gzip" : "application/json",
        query: { auto, pin },
        timeoutMs: 120_000,
      }),
    download: (id: string, format: "gzip" | "json" = "gzip") =>
      request<Blob>("GET", `/backup/snapshots/${enc(id)}/download`, { query: format === "json" ? { format: "json" } : undefined, blob: true, timeoutMs: 120_000 }),
    pin: (id: string, isPinned?: boolean) => patch<BackupSnapshot>(`/backup/snapshots/${enc(id)}/pin`, isPinned === undefined ? {} : { isPinned }),
    restore: (id: string) => post<{ restored: boolean; safetySnapshotId?: string }>(`/backup/snapshots/${enc(id)}/restore`, undefined, { timeoutMs: 120_000 }),
    remove: (id: string) => del<{ id: string }>(`/backup/snapshots/${enc(id)}`),
  },

  aggregator: {
    orders: (status?: "pending" | "accepted" | "rejected") => get<AggregatorOrder[] | Page<AggregatorOrder>>("/aggregator/orders", { status }),
    accept: (id: string) => post<{ order: AggregatorOrder; sale: ServerSale }>(`/aggregator/orders/${enc(id)}/accept`),
    reject: (id: string) => post<AggregatorOrder>(`/aggregator/orders/${enc(id)}/reject`),
    simulate: (channel: "swiggy" | "zomato") => post<AggregatorOrder>("/aggregator/simulate", { channel }),
  },
};

/** Human message for any thrown value (toasts). */
export function apiErrorMessage(e: unknown, fallback = "Something went wrong"): string {
  if (isApiError(e)) return e.message || fallback;
  if (e && typeof e === "object" && "message" in e && typeof (e as { message: unknown }).message === "string") return (e as { message: string }).message;
  return typeof e === "string" ? e : fallback;
}

/** Semver-ish compare: "1.2.10" > "1.2.9". Build suffix (+N) ignored. */
export function compareVersions(a: string, b: string): number {
  const pa = String(a).split("+")[0].split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b).split("+")[0].split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}
