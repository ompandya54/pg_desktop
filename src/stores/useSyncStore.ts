// Background sync state. Runs a push→pull cycle on start, every few minutes,
// when the network comes back and after local changes (debounced).
import { create } from "zustand";
import { api } from "../services/api";
import { ApiError, apiErrorMessage } from "../services/printigoApi";
import { runSync, SYNC_LAST_AT_KEY, SYNC_OWNER_KEY, type SyncReport } from "../services/syncEngine";
import { useAuthStore } from "./useAuthStore";
import { useCustomerStore } from "./useCustomerStore";
import { useFloorStore } from "./useFloorStore";
import { useNetStore } from "./useNetStore";
import { useProductStore } from "./useProductStore";
import { useSalesStore } from "./useSalesStore";
import { useShopStore } from "./useShopStore";
import { useSystemStore } from "./useSystemStore";
import { notify } from "./useToastStore";

export type SyncStatus = "idle" | "syncing" | "offline" | "error";

interface SyncState {
  status: SyncStatus;
  pendingCount: number;
  lastSyncAt: string | null;
  lastError: string | null;
  lastReport: SyncReport | null;
  refreshPending: () => Promise<void>;
  syncNow: (opts?: { manual?: boolean }) => Promise<SyncReport | null>;
  /** Debounced sync after a local change. */
  scheduleSync: () => void;
  /** Push everything again (after a restore or if the cloud lost data). */
  reuploadAll: () => Promise<SyncReport | null>;
  /** Replace this computer's data with the cloud copy (after a cloud restore, or to repair). */
  rebuildFromCloud: () => Promise<SyncReport | null>;
}

let debounce: ReturnType<typeof setTimeout> | null = null;

export const useSyncStore = create<SyncState>((set, get) => ({
  status: "idle",
  pendingCount: 0,
  lastSyncAt: null,
  lastError: null,
  lastReport: null,

  refreshPending: async () => {
    try {
      const [pendingCount, lastSyncAt] = await Promise.all([api.countPendingSync(), api.getSetting(SYNC_LAST_AT_KEY)]);
      set({ pendingCount, lastSyncAt: lastSyncAt || null });
    } catch {
      // Not fatal.
    }
  },

  syncNow: async ({ manual = false } = {}) => {
    const auth = useAuthStore.getState();
    const sys = useSystemStore.getState();
    if (auth.status !== "signed_in" || auth.isPendingDeletion) return null;
    if (sys.gate) return null;
    if (Date.now() < sys.cooldownUntil && !manual) return null;
    if (!useNetStore.getState().online) {
      set({ status: "offline" });
      return null;
    }
    if (get().status === "syncing") return null;
    set({ status: "syncing", lastError: null });
    try {
      const report = await runSync();
      if (report.pulled > 0) {
        await Promise.all([
          useProductStore.getState().load(),
          useSalesStore.getState().load(),
          useShopStore.getState().load(),
          useCustomerStore.getState().load(),
          useFloorStore.getState().load(),
        ]).catch(() => {});
      }
      for (const r of report.renamed) {
        notify.info("Bill number changed", `Bill ${r.from} was also used on another device, so it is now ${r.to}.`);
      }
      await get().refreshPending();
      set({ status: "idle", lastReport: report });
      if (manual) notify.success(report.pushed + report.pulled > 0 ? "Synced with the cloud" : "Everything is up to date");
      return report;
    } catch (e) {
      const offline = e instanceof ApiError && (e.isNetwork || e.isTimeout);
      set({ status: offline ? "offline" : "error", lastError: apiErrorMessage(e, "Sync failed") });
      if (manual) notify.error(e, "Sync failed");
      return null;
    }
  },

  scheduleSync: () => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = null;
      void get().syncNow();
    }, 8_000);
    void get().refreshPending();
  },

  reuploadAll: async () => {
    await api.markAllDirty();
    return get().syncNow({ manual: true });
  },

  rebuildFromCloud: async () => {
    const uid = useAuthStore.getState().user?.uid;
    if (!uid) return null;
    await api.wipeBusinessData();
    await api.setSetting(SYNC_OWNER_KEY, uid);
    await Promise.all([useProductStore.getState().load(), useShopStore.getState().load()]).catch(() => {});
    return get().syncNow({ manual: true });
  },
}));
