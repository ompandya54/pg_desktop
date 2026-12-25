// Mirrors printer_provider.dart: saved printers + default printer status.
import { create } from "zustand";
import { api } from "../services/api";
import type { PrinterConfig, PrinterStatus } from "../types";

interface PrinterState {
  printers: PrinterConfig[];
  status: PrinterStatus | null;
  checking: boolean;
  load: () => Promise<void>;
  refreshStatus: () => Promise<void>;
}

export const usePrinterStore = create<PrinterState>((set, get) => ({
  printers: [],
  status: null,
  checking: false,
  load: async () => {
    set({ printers: await api.listPrinters() });
    void get().refreshStatus();
  },
  refreshStatus: async () => {
    if (get().checking) return;
    set({ checking: true });
    try {
      set({ status: await api.printerStatus() });
    } catch {
      /* status is best-effort */
    } finally {
      set({ checking: false });
    }
  },
}));
