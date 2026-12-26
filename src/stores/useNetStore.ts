// Network status for the UI: online/offline, in-flight cloud calls and the
// "waking up the server" state (Render free plan cold start can take 30–60 s).
import { create } from "zustand";

interface NetState {
  online: boolean;
  /** Number of API calls in flight. */
  inflight: number;
  /** A call has been waiting long enough that the server is probably cold-starting. */
  waking: boolean;
  /** Last time the server answered (ms), used for the status hub. */
  lastReachableAt: number | null;
  setOnline: (online: boolean) => void;
  begin: () => void;
  end: (reached: boolean) => void;
  setWaking: (waking: boolean) => void;
}

export const useNetStore = create<NetState>((set) => ({
  online: typeof navigator === "undefined" ? true : navigator.onLine,
  inflight: 0,
  waking: false,
  lastReachableAt: null,
  setOnline: (online) => set({ online }),
  begin: () => set((s) => ({ inflight: s.inflight + 1 })),
  end: (reached) =>
    set((s) => {
      const inflight = Math.max(0, s.inflight - 1);
      return {
        inflight,
        waking: inflight === 0 ? false : s.waking,
        ...(reached ? { lastReachableAt: Date.now(), online: true } : {}),
      };
    }),
  setWaking: (waking) => set({ waking }),
}));

if (typeof window !== "undefined") {
  window.addEventListener("online", () => useNetStore.getState().setOnline(true));
  window.addEventListener("offline", () => useNetStore.getState().setOnline(false));
}
