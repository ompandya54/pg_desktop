// Offline-first sync with the Printigo backend, using only the existing
// endpoints: POST /sync/push, GET /sync/pull, PUT /shop/profile and the
// categories API. One cycle = push everything dirty, then pull what changed
// since the last cycle. Safe to retry at any point: pushes are idempotent
// (clientId keyed, stock as deltas) and rows edited mid-push stay dirty.
import { api } from "./api";
import {
  categoryOps, heldToServer, inboxFromPull, khataToServer, productToServer, saleToServer, shopToServer,
  stockMovementToServer, tableToServer,
} from "./mappers";
import { ApiError, printigoApi } from "./printigoApi";
import type { AckRow, PushedAck, SyncOutbox } from "../types";

export const SYNC_SINCE_KEY = "sync.since";
export const SYNC_LAST_AT_KEY = "sync.last_at";
export const SYNC_OWNER_KEY = "sync.owner";

/** Server caps each entity at 500 per push. */
const BATCH = 200;
const MAX_PUSH_ROUNDS = 25;
const PULL_LIMIT = 200;
const MAX_PULL_PAGES = 200;

export interface SyncReport {
  pushed: number;
  pulled: number;
  /** Rows the server refused (bad data); they are not retried. */
  rejected: number;
  /** Bills renamed because another device used the same number. */
  renamed: { from: string; to: string }[];
  keptLocal: number;
}

const ack = (rows: { id: string; updatedAt?: string }[]): AckRow[] => rows.map((r) => [r.id, r.updatedAt ?? ""]);

/** Builds the `/sync/push` body for one outbox batch. */
export function pushBody(out: SyncOutbox): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (out.products.length) body.products = out.products.map(productToServer);
  if (out.sales.length) body.sales = out.sales.map(saleToServer);
  if (out.stockMovements.length) body.stockMovements = out.stockMovements.map(stockMovementToServer);
  if (out.khata.length) body.khata = out.khata.map(khataToServer);
  if (out.tables.length) body.tables = out.tables.map(tableToServer);
  if (out.heldOrders.length) body.heldOrders = out.heldOrders.map(heldToServer);
  if (out.deleted.length) body.deleted = out.deleted.map((d) => ({ entity: d.entity, id: d.ref }));
  return body;
}

async function pushCategories(out: SyncOutbox): Promise<AckRow[]> {
  const done: AckRow[] = [];
  for (const op of categoryOps(out.categories)) {
    try {
      if (op.kind === "create") await printigoApi.categories.create(op.name, op.categoryName);
      else if (op.categoryName) await printigoApi.categories.removeSub(op.categoryName, op.name);
      else await printigoApi.categories.remove(op.name);
      done.push([op.row.id, op.row.updatedAt]);
    } catch (e) {
      // Already there / already gone is fine; anything else is retried next cycle.
      if (e instanceof ApiError && [404, 409].includes(e.status)) done.push([op.row.id, op.row.updatedAt]);
      else if (e instanceof ApiError && (e.isNetwork || e.isTimeout || e.status >= 500 || e.status === 429)) throw e;
    }
  }
  return done;
}

async function pushOnce(report: SyncReport): Promise<boolean> {
  const out = await api.syncCollectOutbox(BATCH);
  const body = pushBody(out);
  const hasRecords = Object.keys(body).length > 0;
  if (!hasRecords && !out.categories.length && !out.shop) return false;

  const result: PushedAck = {};
  if (hasRecords) {
    const res = await printigoApi.sync.push(body);
    result.products = ack(out.products);
    result.sales = ack(out.sales);
    result.khata = ack(out.khata);
    result.tables = ack(out.tables);
    result.heldOrders = ack(out.heldOrders);
    result.stockMovements = out.stockMovements.map((m) => m.id);
    result.deleted = out.deleted;
    result.renamedSales = (res.sales?.renamed ?? []).map((r) => ({ id: r.clientId, billNumber: r.billNumber }));
    report.renamed.push(...(res.sales?.renamed ?? []).map((r) => ({ from: r.from, to: r.billNumber })));
    report.rejected +=
      (res.products?.failed ?? 0) + (res.sales?.failed ?? 0) + (res.khata?.failed ?? 0) +
      (res.tables?.failed ?? 0) + (res.heldOrders?.failed ?? 0) + (res.stockMovements?.invalid ?? 0);
  }
  if (out.categories.length) result.categories = await pushCategories(out);
  if (out.shop) {
    await printigoApi.shop.update(shopToServer(out.shop));
    result.shopUpdatedAt = out.shop.updatedAt ?? "";
  }
  const marked = await api.syncMarkPushed(result);
  report.pushed +=
    out.products.length + out.sales.length + out.khata.length + out.tables.length + out.heldOrders.length +
    out.stockMovements.length + out.deleted.length + (result.categories?.length ?? 0) + (out.shop ? 1 : 0);
  // Nothing could be marked (every row changed meanwhile): stop, next cycle retries.
  return marked > 0;
}

async function pull(report: SyncReport): Promise<void> {
  const since = (await api.getSetting(SYNC_SINCE_KEY)) || null;
  let cursor: string | null = null;
  let syncTime: string | null = null;
  for (let page = 0; page < MAX_PULL_PAGES; page++) {
    const res = await printigoApi.sync.pull({ since, cursor, limit: PULL_LIMIT });
    syncTime = res.syncTime;
    const localShop = res.shop ? await api.getShopProfile() : null;
    const applied = await api.syncApplyInbox(inboxFromPull(res, localShop));
    report.pulled += applied.applied + applied.deleted;
    report.keptLocal += applied.keptLocal;
    cursor = res.nextCursor;
    if (!cursor) break;
  }
  if (syncTime) await api.setSetting(SYNC_SINCE_KEY, syncTime);
}

let running: Promise<SyncReport> | null = null;

/** One push-then-pull cycle. Concurrent calls share the running cycle. */
export function runSync(): Promise<SyncReport> {
  if (running) return running;
  running = (async () => {
    const report: SyncReport = { pushed: 0, pulled: 0, rejected: 0, renamed: [], keptLocal: 0 };
    for (let round = 0; round < MAX_PUSH_ROUNDS; round++) {
      if (!(await pushOnce(report))) break;
    }
    await pull(report);
    await api.setSetting(SYNC_LAST_AT_KEY, new Date().toISOString());
    return report;
  })().finally(() => {
    running = null;
  });
  return running;
}

/**
 * Called after sign-in. Same account (or first sign-in on this computer):
 * keep local data. Another account: local business data belongs to the
 * previous one, so it is cleared and pulled fresh.
 * Returns how many unpushed records were discarded (0 normally).
 */
export async function bindSyncOwner(userId: string): Promise<{ switched: boolean; discarded: number }> {
  const owner = await api.getSetting(SYNC_OWNER_KEY);
  if (owner === userId) return { switched: false, discarded: 0 };
  let discarded = 0;
  if (owner) {
    discarded = await api.countPendingSync();
    await api.wipeBusinessData();
  } else {
    // First account on this computer: everything local goes up once.
    await api.markAllDirty();
  }
  await api.setSetting(SYNC_SINCE_KEY, "");
  await api.setSetting(SYNC_OWNER_KEY, userId);
  return { switched: Boolean(owner), discarded };
}

/** For the account-switch warning before signing in as someone else. */
export async function pendingForOwner(): Promise<{ owner: string | null; pending: number }> {
  const [owner, pending] = await Promise.all([api.getSetting(SYNC_OWNER_KEY), api.countPendingSync()]);
  return { owner: owner || null, pending };
}
