import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { api } from "./api";
import { getFirebaseDb } from "./firebase";
import { isMacPlatform } from "./locale";
import type { ShopProfile, SyncQueueItem } from "../types";

// Isolated top-level desktop_users/{uid}/ collection so Mobile users/{uid}/
// data is never touched, cluttered, or overwritten.
const ENTITY_COLLECTION: Record<string, string> = {
  product: "products",
  customer: "customers",
  sale: "sales",
  category: "categories",
  stock_movement: "stock_movements",
};

export interface SyncRunResult {
  pushed: number;
  pulled: number;
  syncedAt: string;
}

/**
 * Push dirty local records from SQLite `sync_queue` in chunks of 400 (Firestore batch limit is 500)
 * and pull only documents updated since `last_sync_at` to stay within Spark free-tier quotas.
 */
export async function runIncrementalSync(uid: string): Promise<SyncRunResult> {
  const db = getFirebaseDb();

  // If meta/sync does not exist in Firestore (brand-new Pro user or cleared test cloud),
  // mark all local SQLite records dirty so the initial upload backs up the full store.
  try {
    const metaSnap = await getDoc(doc(db, "desktop_users", uid, "meta", "sync"));
    if (!metaSnap.exists()) {
      await api.markAllDirty();
    }
  } catch {
    // Proceed with existing sync_queue if offline check fails.
  }

  let pushed = 0;
  while (true) {
    const queue = await api.listSyncQueue(400);
    if (queue.length === 0) break;

    const batch = writeBatch(db);
    const processedIds: string[] = [];

    for (const item of queue) {
      if (item.entityType === "shop") {
        const payload = safeParseJson(item);
        const ref = doc(db, "desktop_users", uid, "profile", "shop");
        batch.set(
          ref,
          {
            ...payload,
            platform: "desktop",
            updatedAt: (payload.updatedAt as string) || new Date().toISOString(),
          },
          { merge: true },
        );
        processedIds.push(item.id);
        continue;
      }
      const colName = ENTITY_COLLECTION[item.entityType];
      if (!colName) {
        processedIds.push(item.id);
        continue;
      }
      const ref = doc(db, "desktop_users", uid, colName, item.entityId);
      if (item.action === "delete") {
        batch.set(
          ref,
          {
            id: item.entityId,
            platform: "desktop",
            isDeleted: true,
            updatedAt: new Date().toISOString(),
          },
          { merge: true },
        );
      } else {
        const payload = safeParseJson(item);
        batch.set(
          ref,
          {
            ...payload,
            platform: "desktop",
            updatedAt: (payload.updatedAt as string) || new Date().toISOString(),
          },
          { merge: true },
        );
      }
      processedIds.push(item.id);
    }

    await batch.commit();
    await api.markQueueItemsSynced(processedIds);
    pushed += processedIds.length;
    if (queue.length < 400) break;
  }

  const lastSyncAt = (await api.getSetting("last_sync_at")) || "";
  const pulledDocs: Record<string, Record<string, unknown>[]> = {
    products: [],
    customers: [],
    sales: [],
    categories: [],
    stock_movements: [],
  };

  for (const colName of ["products", "customers", "sales", "categories", "stock_movements"] as const) {
    const colRef = collection(db, "desktop_users", uid, colName);
    const q = lastSyncAt ? query(colRef, where("updatedAt", ">", lastSyncAt)) : colRef;
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      pulledDocs[colName].push({ id: d.id, ...d.data() });
    }
  }

  let pulledShop: Record<string, unknown> | null = null;
  try {
    const shopSnap = await getDoc(doc(db, "desktop_users", uid, "profile", "shop"));
    if (shopSnap.exists()) {
      const data = shopSnap.data() as Record<string, unknown>;
      const remoteUpdated = String(data.updatedAt ?? "");
      if (!lastSyncAt || remoteUpdated > lastSyncAt) {
        pulledShop = data;
      }
    }
  } catch {
    // ignore
  }

  const totalFetched =
    pulledDocs.products.length +
    pulledDocs.customers.length +
    pulledDocs.sales.length +
    pulledDocs.categories.length +
    pulledDocs.stock_movements.length +
    (pulledShop ? 1 : 0);

  let pulled = 0;
  if (totalFetched > 0) {
    pulled = await api.applySyncPull({
      products: pulledDocs.products,
      customers: pulledDocs.customers,
      sales: pulledDocs.sales,
      categories: pulledDocs.categories,
      stockMovements: pulledDocs.stock_movements,
      shop: pulledShop,
    });
  }

  const syncedAt = new Date().toISOString();
  await api.setSetting("last_sync_at", syncedAt);

  if (pushed > 0 || pulled > 0) {
    await setDoc(
      doc(db, "desktop_users", uid, "meta", "sync"),
      {
        lastSyncedAt: syncedAt,
        platform: "desktop",
        pushed,
        pulled,
      },
      { merge: true },
    ).catch(() => {});
  }

  return { pushed, pulled, syncedAt };
}

export interface RestoreRunResult {
  applied: number;
  productsCount: number;
  salesCount: number;
  customersCount: number;
  syncedAt: string;
}

/** Downloads and merges all Desktop cloud records from `desktop_users/{uid}` into local SQLite. */
export async function runFullRestore(uid: string): Promise<RestoreRunResult> {
  const db = getFirebaseDb();
  const pulledDocs: Record<string, Record<string, unknown>[]> = {
    products: [],
    customers: [],
    sales: [],
    categories: [],
    stock_movements: [],
  };

  for (const colName of ["products", "customers", "sales", "categories", "stock_movements"] as const) {
    const snap = await getDocs(collection(db, "desktop_users", uid, colName));
    for (const d of snap.docs) {
      pulledDocs[colName].push({ id: d.id, ...d.data() });
    }
  }

  let pulledShop: Record<string, unknown> | null = null;
  try {
    const shopSnap = await getDoc(doc(db, "desktop_users", uid, "profile", "shop"));
    if (shopSnap.exists()) {
      pulledShop = shopSnap.data() as Record<string, unknown>;
    }
  } catch {
    // ignore
  }

  const applied = await api.applySyncPull({
    products: pulledDocs.products,
    customers: pulledDocs.customers,
    sales: pulledDocs.sales,
    categories: pulledDocs.categories,
    stockMovements: pulledDocs.stock_movements,
    shop: pulledShop,
  });

  const syncedAt = new Date().toISOString();
  await api.setSetting("last_sync_at", syncedAt);
  return {
    applied,
    productsCount: pulledDocs.products.length,
    salesCount: pulledDocs.sales.length,
    customersCount: pulledDocs.customers.length,
    syncedAt,
  };
}

/** Marks all local records dirty and pushes a full backup to `desktop_users/{uid}`. */
export async function runFullBackup(uid: string): Promise<SyncRunResult> {
  await api.markAllDirty();
  return runIncrementalSync(uid);
}

function safeParseJson(item: SyncQueueItem): Record<string, unknown> {
  if (!item.payloadJson) return { id: item.entityId };
  try {
    return JSON.parse(item.payloadJson) as Record<string, unknown>;
  } catch {
    return { id: item.entityId };
  }
}

export interface AccountDeletionStatus {
  accountStatus: "active" | "pending_deletion";
  purgeDateIso?: string;
}

const DESKTOP_USER_SUBCOLLECTIONS = [
  "products",
  "customers",
  "sales",
  "categories",
  "stock_movements",
  "profile",
  "meta",
] as const;

export async function scheduleDesktopAccountDeletion(uid: string, graceDays = 30): Promise<string> {
  const db = getFirebaseDb();
  const purgeDate = new Date(Date.now() + graceDays * 24 * 60 * 60 * 1000);
  const purgeDateIso = purgeDate.toISOString();
  await setDoc(
    doc(db, "desktop_users", uid),
    {
      account_status: "pending_deletion",
      deletion_requested_at: serverTimestamp(),
      purge_date_iso: purgeDateIso,
    },
    { merge: true },
  );
  return purgeDateIso;
}

export async function cancelDesktopAccountDeletion(uid: string): Promise<void> {
  const db = getFirebaseDb();
  await setDoc(
    doc(db, "desktop_users", uid),
    {
      account_status: "active",
      deletion_requested_at: deleteField(),
      purge_date_iso: deleteField(),
    },
    { merge: true },
  );
}

export async function getDesktopAccountDeletionStatus(uid: string): Promise<AccountDeletionStatus | null> {
  try {
    const db = getFirebaseDb();
    const snap = await getDoc(doc(db, "desktop_users", uid));
    if (!snap.exists()) return { accountStatus: "active" };
    const data = snap.data() as Record<string, unknown>;
    if (data.account_status === "pending_deletion") {
      return {
        accountStatus: "pending_deletion",
        purgeDateIso: typeof data.purge_date_iso === "string" ? data.purge_date_iso : undefined,
      };
    }
    return { accountStatus: "active" };
  } catch {
    return null;
  }
}

export async function syncDesktopUserOverview(params: {
  uid: string;
  email?: string;
  displayName?: string;
  authProvider?: string;
  activeSessionId?: string;
  shop?: ShopProfile | null;
}): Promise<void> {
  const { uid, email, displayName, authProvider, activeSessionId, shop } = params;
  if (!uid) return;
  try {
    const db = getFirebaseDb();
    const payload: Record<string, unknown> = {
      uid,
      platform: isMacPlatform() ? "macos" : "windows",
      last_login_at: serverTimestamp(),
    };
    if (email !== undefined) payload.email = email;
    if (displayName !== undefined) payload.display_name = displayName;
    if (authProvider !== undefined) payload.auth_provider = authProvider;
    if (activeSessionId) {
      payload.active_session_id = activeSessionId;
      payload.session_updated_at = serverTimestamp();
    }
    if (shop) {
      payload.shop_name = shop.name || "Your Shop Name";
      payload.shop_address = shop.address || "";
      payload.shop_phone = shop.phone || "";
      payload.store_overview = {
        shop_name: shop.name || "Your Shop Name",
        shop_address: shop.address || "",
        shop_phone: shop.phone || "",
      };
    }
    await setDoc(doc(db, "desktop_users", uid), payload, { merge: true });
  } catch {
    // Offline: skip overview sync.
  }
}

export async function deleteDesktopUserData(uid: string): Promise<void> {
  const db = getFirebaseDb();
  for (const colName of DESKTOP_USER_SUBCOLLECTIONS) {
    try {
      const snap = await getDocs(collection(db, "desktop_users", uid, colName));
      const docs = snap.docs;
      for (let i = 0; i < docs.length; i += 400) {
        const chunk = docs.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const d of chunk) {
          batch.delete(d.ref);
        }
        await batch.commit();
      }
    } catch {
      // Continue wiping remaining subcollections even if one fails or is empty.
    }
  }
  await deleteDoc(doc(db, "desktop_users", uid)).catch(() => {});
}
