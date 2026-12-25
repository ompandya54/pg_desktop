import { create } from "zustand";
import { persist } from "zustand/middleware";

export type Page = "pos" | "inventory" | "sales" | "customers" | "settings";
export type PosViewMode = "box" | "list";

interface NavState {
  page: Page;
  settingsTab: string;
  sidebarOpen: boolean;
  posView: PosViewMode;
  /** Set when an unknown barcode is scanned and the cashier chooses "Add product". */
  newProductBarcode: string | null;
  go: (page: Page, settingsTab?: string) => void;
  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  setPosView: (view: PosViewMode) => void;
  addProductWithBarcode: (code: string) => void;
  consumeNewProductBarcode: () => string | null;
}

export const useNavStore = create<NavState>()(
  persist(
    (set, get) => ({
      page: "pos",
      settingsTab: "shop",
      sidebarOpen: false,
      posView: "box",
      newProductBarcode: null,
      go: (page, settingsTab) => set((s) => ({ page, settingsTab: settingsTab ?? s.settingsTab })),
      setSidebarOpen: (sidebarOpen) => set({ sidebarOpen }),
      toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
      setPosView: (posView) => set({ posView }),
      addProductWithBarcode: (code) => set({ page: "inventory", newProductBarcode: code }),
      consumeNewProductBarcode: () => {
        const code = get().newProductBarcode;
        if (code) set({ newProductBarcode: null });
        return code;
      },
    }),
    {
      name: "rp.nav",
      partialize: (s) => ({ sidebarOpen: s.sidebarOpen, posView: s.posView }),
    },
  ),
);
