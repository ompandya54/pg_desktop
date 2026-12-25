// Mirrors product_provider.dart: catalogue cache + lookups.
import { create } from "zustand";
import { api } from "../services/api";
import type { Product, ProductInput } from "../types";
import { FREE_PRODUCT_LIMIT, useSubscriptionStore } from "./useSubscriptionStore";

interface ProductState {
  products: Product[];
  loaded: boolean;
  load: () => Promise<void>;
  upsert: (input: ProductInput) => Promise<Product>;
  remove: (ids: string[]) => Promise<{ deleted: number; archived: number }>;
  setActive: (ids: string[], active: boolean) => Promise<void>;
  byId: (id: string) => Product | undefined;
}

export const useProductStore = create<ProductState>((set, get) => ({
  products: [],
  loaded: false,
  load: async () => {
    const products = await api.listProducts(true);
    set({ products, loaded: true });
  },
  upsert: async (input) => {
    const isNew = !input.id;
    if (isNew && !useSubscriptionStore.getState().canAddProduct(get().products.length)) {
      throw {
        code: "FREE_LIMIT_REACHED",
        message: `Free plan supports up to ${FREE_PRODUCT_LIMIT} items. Upgrade to Desktop Pro for unlimited items & cloud sync.`,
      };
    }
    const saved = await api.upsertProduct(input);
    const rest = get().products.filter((p) => p.id !== saved.id);
    set({ products: [...rest, saved].sort((a, b) => a.name.localeCompare(b.name)) });
    return saved;
  },
  remove: async (ids) => {
    const out = await api.deleteProducts(ids);
    set({ products: get().products.filter((p) => !ids.includes(p.id)) });
    return out;
  },
  setActive: async (ids, active) => {
    await api.setProductsActive(ids, active);
    set({ products: get().products.map((p) => (ids.includes(p.id) ? { ...p, isActive: active } : p)) });
  },
  byId: (id) => get().products.find((p) => p.id === id),
}));

/** Unique, sorted categories of active products. */
export function categoriesOf(products: Product[]): string[] {
  return [...new Set(products.filter((p) => p.isActive).map((p) => p.category).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );
}

export type StockLevel = "untracked" | "ok" | "low" | "out";

export function stockOf(p: Product, variantId?: string | null): number {
  if (variantId) return p.variants.find((v) => v.id === variantId)?.stockQty ?? 0;
  return p.variants.length ? p.variants.reduce((s, v) => s + v.stockQty, 0) : p.stockQty;
}

export function stockLevel(p: Product, variantId?: string | null): StockLevel {
  if (!p.trackInventory) return "untracked";
  const variant = variantId ? p.variants.find((v) => v.id === variantId) : undefined;
  const qty = stockOf(p, variantId);
  if (qty <= 0) return "out";
  if (variant) return variant.lowStockThreshold > 0 && qty <= variant.lowStockThreshold ? "low" : "ok";
  if (p.variants.length) return p.variants.some((v) => v.stockQty <= 0 || (v.lowStockThreshold > 0 && v.stockQty <= v.lowStockThreshold)) ? "low" : "ok";
  return p.lowStockThreshold > 0 && qty <= p.lowStockThreshold ? "low" : "ok";
}
