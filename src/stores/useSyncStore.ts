import { create } from "zustand";
import { api } from "../services/api";
import { runFullBackup, runFullRestore, runIncrementalSync } from "../services/sync";
import { useAuthStore } from "./useAuthStore";
import { useCustomerStore } from "./useCustomerStore";
import { useProductStore } from "./useProductStore";
import { useSalesStore } from "./useSalesStore";
import { useShopStore } from "./useShopStore";
import { useSubscriptionStore } from "./useSubscriptionStore";

export type SyncStatus = "idle" | "syncing" | "offline" | "error";
export type BackupFrequency = "daily" | "weekly" | "manual";

interface SyncState {
  status: SyncStatus;
  pendingCount: number;
  lastSyncAt: string | null;
  lastError: string | null;
  backupFrequency: BackupFrequency;
  backupTime: string;
  refreshPending: () => Promise<void>;
  updateBackupSchedule: (opts: { frequency?: BackupFrequency; time?: string }) => Promise<void>;
  syncNow: () => Promise<{ pushed: number; pulled: number } | null>;
  backupNow: () => Promise<{ pushed: number; pulled: number } | null>;
  restoreNow: () => Promise<{ applied: number; productsCount: number; salesCount: number } | null>;
  checkScheduledBackup: () => Promise<void>;
}

export const useSyncStore = create<SyncState>((set, get) => ({
  status: "idle",
  pendingCount: 0,
  lastSyncAt: null,
  lastError: null,
  backupFrequency: "daily",
  backupTime: "22:00",

  refreshPending: async () => {
    try {
      const [pendingCount, settings] = await Promise.all([
        api.countPendingSync(),
        api.getSettingsBatch(["last_sync_at", "backup_frequency", "backup_time"]),
      ]);
      const freq = settings.backup_frequency;
      set({
        pendingCount,
        lastSyncAt: settings.last_sync_at || null,
        backupFrequency: freq === "weekly" || freq === "manual" ? freq : "daily",
        backupTime: settings.backup_time || "22:00",
      });
    } catch {
      // ignore
    }
  },

  updateBackupSchedule: async ({ frequency, time }) => {
    const patch: Record<string, string> = {};
    if (frequency !== undefined) patch.backup_frequency = frequency;
    if (time !== undefined) patch.backup_time = time;
    if (Object.keys(patch).length > 0) {
      await api.setSettingsBatch(patch);
    }
    set((s) => ({
      backupFrequency: frequency ?? s.backupFrequency,
      backupTime: time ?? s.backupTime,
    }));
  },

  syncNow: async () => {
    const auth = useAuthStore.getState();
    const sub = useSubscriptionStore.getState();
    if (auth.status !== "signed_in" || !auth.user?.uid || !sub.isDesktopPro) {
      return null;
    }
    if (get().status === "syncing") return null;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      set({ status: "offline" });
      return null;
    }

    set({ status: "syncing", lastError: null });
    try {
      const res = await runIncrementalSync(auth.user.uid);
      if (res.pulled > 0) {
        await Promise.all([
          useProductStore.getState().load(),
          useCustomerStore.getState().load(),
          useSalesStore.getState().load(),
          useShopStore.getState().load(),
        ]).catch(() => {});
      }
      const pendingCount = await api.countPendingSync();
      set({
        status: "idle",
        pendingCount,
        lastSyncAt: res.syncedAt,
        lastError: null,
      });
      return { pushed: res.pushed, pulled: res.pulled };
    } catch (e) {
      set({
        status: "error",
        lastError: (e as { message?: string })?.message || "Sync failed",
      });
      throw e;
    }
  },
  backupNow: async () => {
    const auth = useAuthStore.getState();
    const sub = useSubscriptionStore.getState();
    if (auth.status !== "signed_in" || !auth.user?.uid || !sub.isDesktopPro) {
      return null;
    }
    if (get().status === "syncing") return null;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      set({ status: "offline" });
      return null;
    }
    set({ status: "syncing", lastError: null });
    try {
      const res = await runFullBackup(auth.user.uid);
      const pendingCount = await api.countPendingSync();
      set({ status: "idle", pendingCount, lastSyncAt: res.syncedAt, lastError: null });
      return { pushed: res.pushed, pulled: res.pulled };
    } catch (e) {
      set({ status: "error", lastError: (e as { message?: string })?.message || "Backup failed" });
      throw e;
    }
  },

  restoreNow: async () => {
    const auth = useAuthStore.getState();
    const sub = useSubscriptionStore.getState();
    if (auth.status !== "signed_in" || !auth.user?.uid || !sub.isDesktopPro) {
      return null;
    }
    if (get().status === "syncing") return null;
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      set({ status: "offline" });
      return null;
    }
    set({ status: "syncing", lastError: null });
    try {
      const res = await runFullRestore(auth.user.uid);
      await Promise.all([
        useProductStore.getState().load(),
        useCustomerStore.getState().load(),
        useSalesStore.getState().load(),
        useShopStore.getState().load(),
      ]).catch(() => {});
      const pendingCount = await api.countPendingSync();
      set({ status: "idle", pendingCount, lastSyncAt: res.syncedAt, lastError: null });
      return { applied: res.applied, productsCount: res.productsCount, salesCount: res.salesCount };
    } catch (e) {
      set({ status: "error", lastError: (e as { message?: string })?.message || "Restore failed" });
      throw e;
    }
  },

  checkScheduledBackup: async () => {
    const { backupFrequency, backupTime, lastSyncAt } = get();
    if (backupFrequency === "manual") return;
    const now = new Date();
    const [hh, mm] = backupTime.split(":").map(Number);
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) return;
    const scheduledToday = new Date(now);
    scheduledToday.setHours(hh, mm, 0, 0);
    if (now < scheduledToday) return;

    if (lastSyncAt) {
      const last = new Date(lastSyncAt);
      if (backupFrequency === "daily" && last >= scheduledToday) return;
      if (backupFrequency === "weekly" && now.getTime() - last.getTime() < 7 * 86_400_000) return;
    }
    await get().syncNow().catch(() => {});
  },
}));
