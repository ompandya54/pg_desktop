// Mirrors bill_provider.dart: the active cart. Persisted to localStorage so
// an accidental close never loses an in-progress bill.
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { api } from "../services/api";
import { computeTotals, lineTotal, type Totals } from "../services/billing";
import type { Discount, PaymentMethod, Product, SaleRecord } from "../types";
import { useCustomerStore } from "./useCustomerStore";
import { stockOf } from "./useProductStore";

export interface CartLine {
  key: string;
  productId: string | null;
  variantId: string | null;
  name: string;
  variantName: string | null;
  category: string;
  subCategory: string;
  unitPrice: number;
  quantity: number;
}

export type AddResult = { ok: true; warning?: string } | { ok: false; reason: string };

interface BillState {
  lines: CartLine[];
  discount: Discount;
  customerName: string;
  customerPhone: string;
  paymentMethod: PaymentMethod;
  paidNow: number;
  /** Key of the line last touched (highlighted / receives +/- shortcuts). */
  activeKey: string | null;

  addProduct: (p: Product, variantId: string | null, policy: "block" | "warn") => AddResult;
  addCustom: (name: string, unitPrice: number, quantity: number) => void;
  setQty: (key: string, qty: number, product?: Product, policy?: "block" | "warn") => AddResult;
  remove: (key: string) => void;
  setDiscount: (d: Discount) => void;
  setCustomer: (name: string, phone: string) => void;
  setPayment: (m: PaymentMethod) => void;
  setPaidNow: (amount: number) => void;
  loadFromSale: (sale: SaleRecord) => void;
  clear: () => void;
  checkout: (allowOversell: boolean) => Promise<SaleRecord>;
}

const lineKey = (productId: string | null, variantId: string | null) => `${productId ?? "custom"}:${variantId ?? ""}`;

function checkStock(p: Product, variantId: string | null, wanted: number, policy: "block" | "warn"): AddResult {
  if (!p.trackInventory) return { ok: true };
  const available = stockOf(p, variantId);
  if (wanted <= available) return { ok: true };
  const msg = available <= 0 ? "Out of stock" : `Only ${available} in stock`;
  return policy === "block" ? { ok: false, reason: msg } : { ok: true, warning: msg };
}

const empty = {
  lines: [] as CartLine[],
  discount: { kind: "flat", value: 0 } as Discount,
  customerName: "",
  customerPhone: "",
  paymentMethod: "cash" as PaymentMethod,
  paidNow: 0,
  activeKey: null as string | null,
};

export const useBillStore = create<BillState>()(
  persist(
    (set, get) => ({
      ...empty,

      addProduct: (p, variantId, policy) => {
        const variant = variantId ? p.variants.find((v) => v.id === variantId) : undefined;
        if (variantId && !variant) return { ok: false, reason: "Variant not found" };
        const key = lineKey(p.id, variantId);
        const existing = get().lines.find((l) => l.key === key);
        const res = checkStock(p, variantId, (existing?.quantity ?? 0) + 1, policy);
        if (!res.ok) return res;
        if (existing) {
          set({ lines: get().lines.map((l) => (l.key === key ? { ...l, quantity: l.quantity + 1 } : l)), activeKey: key });
        } else {
          set({
            lines: [
              ...get().lines,
              {
                key,
                productId: p.id,
                variantId,
                name: p.name,
                variantName: variant?.name ?? null,
                category: p.category,
                subCategory: p.subCategory,
                unitPrice: variant ? variant.price : p.price,
                quantity: 1,
              },
            ],
            activeKey: key,
          });
        }
        return res;
      },

      addCustom: (name, unitPrice, quantity) => {
        const key = `custom:${Date.now()}`;
        set({
          lines: [
            ...get().lines,
            { key, productId: null, variantId: null, name: name.trim(), variantName: null, category: "", subCategory: "", unitPrice, quantity: Math.max(1, Math.round(quantity)) },
          ],
          activeKey: key,
        });
      },

      setQty: (key, qty, product, policy = "warn") => {
        const q = Math.round(qty);
        if (q <= 0) {
          get().remove(key);
          return { ok: true };
        }
        const line = get().lines.find((l) => l.key === key);
        if (!line) return { ok: false, reason: "Item not in bill" };
        const res = product && q > line.quantity ? checkStock(product, line.variantId, q, policy) : { ok: true as const };
        if (!res.ok) return res;
        set({ lines: get().lines.map((l) => (l.key === key ? { ...l, quantity: q } : l)), activeKey: key });
        return res;
      },

      remove: (key) => {
        const lines = get().lines.filter((l) => l.key !== key);
        set({
          lines,
          activeKey: lines.length ? lines[lines.length - 1].key : null,
          discount: lines.length ? get().discount : empty.discount,
        });
      },

      setDiscount: (d) => set({ discount: { kind: d.kind, value: Math.max(0, d.value || 0) } }),
      setCustomer: (customerName, customerPhone) => {
        const hasCustomer = Boolean(customerName.trim() || customerPhone.trim());
        set((s) => ({
          customerName,
          customerPhone,
          paymentMethod: !hasCustomer && s.paymentMethod === "credit" ? "cash" : s.paymentMethod,
        }));
      },
      setPayment: (paymentMethod) => {
        set({ paymentMethod, paidNow: paymentMethod === "credit" ? get().paidNow : 0 });
      },
      setPaidNow: (paidNow) => set({ paidNow: Math.max(0, Number(paidNow) || 0) }),
      loadFromSale: (sale) => {
        const lines: CartLine[] = sale.items.map((it, idx) => ({
          key: it.productId ? lineKey(it.productId, it.variantId) : `custom:${Date.now()}-${idx}`,
          productId: it.productId,
          variantId: it.variantId,
          name: it.name,
          variantName: it.variantName,
          category: it.category,
          subCategory: it.subCategory,
          unitPrice: it.unitPrice,
          quantity: it.quantity,
        }));
        set({
          lines,
          customerName: sale.customerName,
          customerPhone: sale.customerPhone,
          paymentMethod: "cash",
          paidNow: 0,
          discount: { kind: "flat", value: 0 },
          activeKey: lines[lines.length - 1]?.key ?? null,
        });
      },
      clear: () =>
        set((s) => ({
          ...empty,
          paymentMethod: s.paymentMethod === "credit" ? "cash" : s.paymentMethod,
        })),

      checkout: async (allowOversell) => {
        const s = get();
        const sale = await api.createSale({
          items: s.lines.map((l) => ({
            productId: l.productId,
            variantId: l.variantId,
            name: l.name,
            variantName: l.variantName,
            category: l.category,
            subCategory: l.subCategory,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
          })),
          discount: s.discount,
          customerName: s.customerName,
          customerPhone: s.customerPhone,
          paymentMethod: s.paymentMethod,
          paidAmount: s.paymentMethod === "credit" ? s.paidNow : undefined,
          allowOversell,
        });
        set({ ...empty, paymentMethod: s.paymentMethod === "credit" ? "cash" : s.paymentMethod });
        void useCustomerStore.getState().load().catch(() => {});
        return sale;
      },
    }),
    {
      name: "rp.cart",
      partialize: (s) => ({
        lines: s.lines,
        discount: s.discount,
        customerName: s.customerName,
        customerPhone: s.customerPhone,
        paymentMethod: s.paymentMethod,
      }),
    },
  ),
);

export function cartTotals(lines: CartLine[], discount: Discount, taxRate: number, inclusive: boolean): Totals {
  return computeTotals(lines.map((l) => lineTotal(l.unitPrice, l.quantity)), discount, taxRate, inclusive);
}
