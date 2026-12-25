// Mirrors sales_provider.dart: period filters + sales history.
import { create } from "zustand";
import { api } from "../services/api";
import { isoDay } from "../services/format";
import type { PaymentMethod, SaleRecord } from "../types";
import { useCustomerStore } from "./useCustomerStore";

export type Period = "today" | "yesterday" | "week" | "month" | "all" | "custom";

export const PERIOD_LABELS: Record<Period, string> = {
  today: "Today",
  yesterday: "Yesterday",
  week: "This Week",
  month: "This Month",
  all: "All Time",
  custom: "Custom",
};

/** Inclusive local-date range for a preset (week starts Monday, like the mobile app). */
export function periodRange(p: Period, custom: { from: string; to: string }, now = new Date()): { from: string | null; to: string | null } {
  const day = (d: Date) => isoDay(d);
  const shift = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
  switch (p) {
    case "today":
      return { from: day(now), to: day(now) };
    case "yesterday":
      return { from: day(shift(-1)), to: day(shift(-1)) };
    case "week": {
      const offset = (now.getDay() + 6) % 7; // Monday = 0
      return { from: day(shift(-offset)), to: day(now) };
    }
    case "month":
      return { from: day(new Date(now.getFullYear(), now.getMonth(), 1)), to: day(now) };
    case "custom":
      return { from: custom.from || null, to: custom.to || null };
    default:
      return { from: null, to: null };
  }
}

interface SalesState {
  period: Period;
  custom: { from: string; to: string };
  search: string;
  payment: string;
  records: SaleRecord[];
  loading: boolean;
  set: (patch: Partial<Pick<SalesState, "period" | "custom" | "search" | "payment">>) => void;
  load: () => Promise<void>;
  updatePayment: (id: string, paymentMethod: PaymentMethod) => Promise<SaleRecord>;
}

export const useSalesStore = create<SalesState>((set, get) => ({
  period: "today",
  custom: { from: isoDay(new Date()), to: isoDay(new Date()) },
  search: "",
  payment: "",
  records: [],
  loading: false,
  set: (patch) => {
    set(patch);
    void get().load();
  },
  load: async () => {
    const s = get();
    set({ loading: true });
    try {
      const range = periodRange(s.period, s.custom);
      const records = await api.listSales({ ...range, search: s.search || null, paymentMethod: s.payment || null });
      set({ records });
    } finally {
      set({ loading: false });
    }
  },
  updatePayment: async (id, paymentMethod) => {
    const updated = await api.updateSalePayment(id, paymentMethod);
    set((s) => ({
      records: s.records
        .map((r) => (r.id === id ? updated : r))
        .filter((r) => !s.payment || r.paymentMethod === s.payment),
    }));
    void useCustomerStore.getState().load().catch(() => {});
    return updated;
  },
}));

export interface SalesSummary {
  revenue: number;
  bills: number;
  average: number;
  tax: number;
  discounts: number;
  profit: number;
  topItems: { name: string; qty: number; revenue: number }[];
}

export function summarize(records: SaleRecord[]): SalesSummary {
  let revenue = 0, tax = 0, discounts = 0, cost = 0;
  const items = new Map<string, { qty: number; revenue: number }>();
  for (const r of records) {
    revenue += r.totalAmount;
    tax += r.taxAmount;
    discounts += r.discountAmount;
    for (const it of r.items) {
      cost += it.costPrice * it.quantity;
      const name = it.variantName ? `${it.name} (${it.variantName})` : it.name;
      const e = items.get(name) ?? { qty: 0, revenue: 0 };
      e.qty += it.quantity;
      e.revenue += it.lineTotal;
      items.set(name, e);
    }
  }
  // Estimated profit = sales excluding tax (collected for the government) − cost of goods.
  const net = revenue - tax;
  return {
    revenue,
    bills: records.length,
    average: records.length ? revenue / records.length : 0,
    tax,
    discounts,
    profit: net - cost,
    topItems: [...items.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.qty - a.qty).slice(0, 5),
  };
}
