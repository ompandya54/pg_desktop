// Mirrors bill_provider.dart: the active cart. Persisted to localStorage so
// an accidental close never loses an in-progress bill.
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { api } from "../services/api";
import { billTotals, type TaxSettings, type Totals } from "../services/billing";
import { isCreditMode } from "../services/billMath";
import type { CartSnapshot } from "../services/mobileBill";
import type { Discount, OrderChannel, PaymentMethod, Product, SaleRecord, SplitPayment } from "../types";
import { useCustomerStore } from "./useCustomerStore";
import { stockOf } from "./useProductStore";
import { useSyncStore } from "./useSyncStore";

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
  /** PERCENT from the product; null → shop rate. */
  taxRate?: number | null;
  notes?: string | null;
}

export type AddResult = { ok: true; warning?: string } | { ok: false; reason: string };

interface BillState {
  lines: CartLine[];
  discount: Discount;
  customerName: string;
  customerPhone: string;
  paymentMethod: PaymentMethod;
  /** Credit / Due only: part paid now (becomes a Cash + Credit split). */
  paidNow: number;
  splitPayments: SplitPayment[];
  packagingCharge: number;
  orderChannel: OrderChannel;
  tableOrToken: string;
  /** Bill number reserved by a held order / table bill (kept on checkout). */
  billNumber: string | null;
  /** Table this cart belongs to; the table is freed on checkout. */
  tableId: string | null;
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
  setSplitPayments: (s: SplitPayment[]) => void;
  setPackaging: (amount: number) => void;
  setOrderChannel: (c: OrderChannel) => void;
  setTableOrToken: (t: string) => void;
  loadFromSale: (sale: SaleRecord) => void;
  /** Replace the cart (resume a held order / open a table bill). */
  loadSnapshot: (c: CartSnapshot, tableId?: string | null) => void;
  snapshot: () => CartSnapshot;
  setLineNotes: (key: string, notes: string) => void;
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
  paymentMethod: "Cash" as PaymentMethod,
  paidNow: 0,
  splitPayments: [] as SplitPayment[],
  packagingCharge: 0,
  orderChannel: "direct" as OrderChannel,
  tableOrToken: "",
  billNumber: null as string | null,
  tableId: null as string | null,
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
                taxRate: p.taxRate ?? null,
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
          paymentMethod: !hasCustomer && isCreditMode(s.paymentMethod) ? "Cash" : s.paymentMethod,
        }));
      },
      setPayment: (paymentMethod) => {
        set({
          paymentMethod,
          paidNow: isCreditMode(paymentMethod) ? get().paidNow : 0,
          splitPayments: paymentMethod === "Split" ? get().splitPayments : [],
        });
      },
      setPaidNow: (paidNow) => set({ paidNow: Math.max(0, Number(paidNow) || 0) }),
      setSplitPayments: (splitPayments) => set({ splitPayments, paymentMethod: splitPayments.length ? "Split" : get().paymentMethod }),
      setPackaging: (amount) => set({ packagingCharge: Math.max(0, Number(amount) || 0) }),
      setOrderChannel: (orderChannel) => set({ orderChannel }),
      setTableOrToken: (tableOrToken) => set({ tableOrToken }),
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
          taxRate: it.taxRate ?? null,
          notes: it.notes ?? null,
        }));
        set({
          lines,
          customerName: sale.customerName,
          customerPhone: sale.customerPhone,
          paymentMethod: "Cash",
          paidNow: 0,
          splitPayments: [],
          packagingCharge: sale.packagingCharge ?? 0,
          orderChannel: (sale.orderChannel as OrderChannel) || "direct",
          tableOrToken: sale.tableOrToken ?? "",
          discount: { kind: "flat", value: 0 },
          activeKey: lines[lines.length - 1]?.key ?? null,
        });
      },
      loadSnapshot: (c, tableId = null) =>
        set({
          ...empty,
          ...c,
          paidNow: 0,
          tableId,
          activeKey: c.lines[c.lines.length - 1]?.key ?? null,
        }),
      snapshot: () => {
        const s = get();
        return {
          lines: s.lines,
          discount: s.discount,
          customerName: s.customerName,
          customerPhone: s.customerPhone,
          paymentMethod: s.paymentMethod,
          splitPayments: s.splitPayments,
          packagingCharge: s.packagingCharge,
          orderChannel: s.orderChannel,
          tableOrToken: s.tableOrToken,
          billNumber: s.billNumber,
        };
      },
      setLineNotes: (key, notes) => set((s) => ({ lines: s.lines.map((l) => (l.key === key ? { ...l, notes: notes.trim() || null } : l)) })),
      clear: () =>
        set((s) => ({
          ...empty,
          paymentMethod: isCreditMode(s.paymentMethod) || s.paymentMethod === "Split" ? "Cash" : s.paymentMethod,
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
            taxRate: l.taxRate ?? null,
            notes: l.notes ?? null,
          })),
          discount: s.discount,
          customerName: s.customerName,
          customerPhone: s.customerPhone,
          paymentMethod: s.paymentMethod,
          paidAmount: isCreditMode(s.paymentMethod) && s.paidNow > 0 ? s.paidNow : undefined,
          splitPayments: s.paymentMethod === "Split" ? s.splitPayments : [],
          packagingCharge: s.packagingCharge,
          orderChannel: s.orderChannel,
          tableOrToken: s.tableOrToken || null,
          billNumber: s.billNumber,
          allowOversell,
        });
        if (s.tableId) {
          // Bill settled: free the table (also clears its KOT counts).
          const t = (await api.listTables().catch(() => [])).find((x) => x.id === s.tableId);
          if (t) await api.saveTable({ ...t, activeBill: null, status: "available", occupiedAt: null }).catch(() => {});
        }
        set({
          ...empty,
          paymentMethod: isCreditMode(s.paymentMethod) || s.paymentMethod === "Split" ? "Cash" : s.paymentMethod,
          orderChannel: s.orderChannel,
        });
        void useCustomerStore.getState().load().catch(() => {});
        useSyncStore.getState().scheduleSync();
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
        paidNow: s.paidNow,
        splitPayments: s.splitPayments,
        packagingCharge: s.packagingCharge,
        orderChannel: s.orderChannel,
        tableOrToken: s.tableOrToken,
        billNumber: s.billNumber,
        tableId: s.tableId,
      }),
      // v1 stored lowercase payment methods.
      version: 1,
      migrate: (state) => {
        const s = (state ?? {}) as Record<string, unknown>;
        const legacy: Record<string, PaymentMethod> = { cash: "Cash", card: "Card", upi: "UPI / QR", credit: "Credit / Due" };
        if (typeof s.paymentMethod === "string" && legacy[s.paymentMethod]) s.paymentMethod = legacy[s.paymentMethod];
        return s as unknown as BillState;
      },
    },
  ),
);

export function cartTotals(lines: CartLine[], discount: Discount, shop: TaxSettings, packagingCharge = 0): Totals {
  return billTotals(lines, discount, shop, packagingCharge);
}
