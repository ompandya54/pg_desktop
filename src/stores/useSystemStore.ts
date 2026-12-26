// App-wide gates: maintenance, force update, clock, suspended, paywall, plus
// the license (cached for offline use) and the 429 cooldown. Fed by
// GET /config/app-control, GET /license/me, POST /license/ping and by every
// gate error any API call returns (onApiError).
import { create } from "zustand";
import { evaluateGate, type Gate, viewLicense, type LicenseView } from "../services/license";
import { APP_VERSION, ApiError, onApiError, printigoApi } from "../services/printigoApi";
import { saveAppControl, saveLicense } from "../services/session";
import type { AppControl, License } from "../types/server";

interface SystemState {
  appControl: AppControl | null;
  license: License | null;
  lastServerTime: string | null;
  signedIn: boolean;
  gate: Gate | null;
  gateMessage: string | null;
  /** Epoch ms until which background calls should wait (HTTP 429). */
  cooldownUntil: number;
  announcementDismissed: boolean;
  view: () => LicenseView;
  hydrate: (s: { appControl: AppControl | null; license: License | null; lastServerTime: string | null; signedIn: boolean }) => void;
  setSignedIn: (signedIn: boolean) => void;
  refreshAppControl: () => Promise<void>;
  refreshLicense: () => Promise<License | null>;
  /** Light heartbeat (app version + server time for the clock check). */
  ping: () => Promise<void>;
  handleError: (e: ApiError) => void;
  dismissAnnouncement: () => void;
  reevaluate: () => void;
}

export const useSystemStore = create<SystemState>((set, get) => ({
  appControl: null,
  license: null,
  lastServerTime: null,
  signedIn: false,
  gate: null,
  gateMessage: null,
  cooldownUntil: 0,
  announcementDismissed: false,

  view: () => viewLicense(get().license),

  hydrate: (s) => {
    set({ ...s });
    get().reevaluate();
  },

  setSignedIn: (signedIn) => {
    set(signedIn ? { signedIn } : { signedIn, license: null, lastServerTime: null });
    get().reevaluate();
  },

  reevaluate: () => {
    const { appControl, license, lastServerTime, signedIn } = get();
    const gate = evaluateGate({ appControl, license, lastServerTime, signedIn });
    set({
      gate,
      gateMessage:
        gate === "maintenance" ? appControl?.maintenance_message || "Printigo is under maintenance. Please try again soon." : null,
    });
  },

  refreshAppControl: async () => {
    try {
      const appControl = await printigoApi.config.appControl();
      set({ appControl });
      await saveAppControl(appControl);
    } catch {
      // Offline: keep the cached copy.
    }
    get().reevaluate();
  },

  refreshLicense: async () => {
    if (!get().signedIn) return null;
    try {
      const license = await printigoApi.license.me();
      set({ license, lastServerTime: license.serverTime });
      await saveLicense(license);
      get().reevaluate();
      return license;
    } catch (e) {
      if (e instanceof ApiError) get().handleError(e);
      return get().license;
    }
  },

  ping: async () => {
    if (!get().signedIn || Date.now() < get().cooldownUntil) return;
    try {
      const p = await printigoApi.license.ping({ app_version: APP_VERSION }, { silent: true });
      const prev = get().license;
      const license: License | null = prev
        ? { ...prev, is_active: p.is_active, plan_type: p.plan_type, subscription_expires_at: p.subscription_expires_at, serverTime: p.serverTime }
        : null;
      set({ lastServerTime: p.serverTime, ...(license ? { license } : {}) });
      if (license) await saveLicense(license);
      get().reevaluate();
    } catch (e) {
      if (e instanceof ApiError && !e.isNetwork && !e.isTimeout) get().handleError(e);
    }
  },

  handleError: (e) => {
    switch (e.code) {
      case "LICENSE_EXPIRED": {
        const prev = get().license;
        const d = (e.details ?? {}) as { plan_type?: License["plan_type"]; subscription_expires_at?: string | null };
        if (prev) set({ license: { ...prev, plan_type: d.plan_type ?? prev.plan_type, subscription_expires_at: d.subscription_expires_at ?? prev.subscription_expires_at } });
        set({ gate: "paywall", gateMessage: e.message });
        return;
      }
      case "ACCOUNT_SUSPENDED":
      case "ACCOUNT_DISABLED":
        set({ gate: "suspended", gateMessage: e.message });
        return;
      case "CLOCK_TAMPERED":
        set({ gate: "clock", gateMessage: e.message });
        return;
      default:
        if (e.isRateLimited) set({ cooldownUntil: Date.now() + 60_000 });
    }
  },

  dismissAnnouncement: () => set({ announcementDismissed: true }),
}));

/** Route gate errors from any API call into the system store (once, at startup). */
export function wireSystemGates(onUnauthorized: () => void) {
  onApiError((e) => {
    if (e.code === "UNAUTHORIZED" || e.code === "TOKEN_REVOKED") {
      onUnauthorized();
      return;
    }
    useSystemStore.getState().handleError(e);
  });
}
