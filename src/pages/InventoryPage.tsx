// Mirrors inventory_screen.dart + manage_products_screen.dart.
import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, History, PackagePlus, PackageSearch, Pencil, Search, SlidersHorizontal, Tags } from "lucide-react";
import { CategoryManagerModal } from "../components/inventory/CategoryManagerModal";
import { ProductFormModal } from "../components/inventory/ProductFormModal";
import { StockAdjustModal, StockHistoryModal } from "../components/inventory/StockModals";
import { Badge, Button, cx, EmptyState, IconButton, Input, Select } from "../components/ui";
import { api } from "../services/api";
import { confirmAction } from "../services/confirm";
import { formatMoneyCompact, formatQty } from "../services/format";
import { useNavStore } from "../stores/useNavStore";
import { stockLevel, stockOf, useProductStore } from "../stores/useProductStore";
import { useShopStore } from "../stores/useShopStore";
import { FREE_PRODUCT_LIMIT, useSubscriptionStore } from "../stores/useSubscriptionStore";
import { notify } from "../stores/useToastStore";
import type { Product } from "../types";

type Filter = "all" | "low" | "out" | "inactive";
type SortKey = "name" | "sku" | "price" | "stock" | "updatedAt";

export function InventoryPage() {
  const { products, upsert, remove, setActive, load } = useProductStore();
  const isDesktopPro = useSubscriptionStore((s) => s.isDesktopPro);
  const canAddProduct = useSubscriptionStore((s) => s.canAddProduct);
  const go = useNavStore((s) => s.go);
  const currency = useShopStore((s) => s.profile?.currencySymbol ?? "");
  const consumeBarcode = useNavStore((s) => s.consumeNewProductBarcode);
  const pendingBarcode = useNavStore((s) => s.newProductBarcode);

  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Product | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [formBarcode, setFormBarcode] = useState<string | null>(null);
  const [adjusting, setAdjusting] = useState<Product | null>(null);
  const [history, setHistory] = useState<Product | null>(null);
  const [catManagerOpen, setCatManagerOpen] = useState(false);
  const [managedCategories, setManagedCategories] = useState<string[]>([]);

  const reloadManagedCategories = () => {
    void api.listCategoryRecords().then((list) => setManagedCategories(list.map((c) => c.name))).catch(() => {});
  };

  useEffect(() => {
    reloadManagedCategories();
  }, []);

  // Arrived from POS with an unknown barcode → open "Add product" prefilled.
  useEffect(() => {
    const code = consumeBarcode();
    if (code) {
      setEditing(null);
      setFormBarcode(code);
      setFormOpen(true);
    }
  }, [pendingBarcode, consumeBarcode]);

  const categories = useMemo(
    () => [...new Set([...products.map((p) => p.category), ...managedCategories])].filter(Boolean).sort(),
    [products, managedCategories],
  );
  const takenCodes = useMemo(() => {
    const s = new Set<string>();
    for (const p of products) {
      if (p.sku) s.add(p.sku.toLowerCase());
      for (const v of p.variants) if (v.sku) s.add(v.sku.toLowerCase());
    }
    return s;
  }, [products]);

  const counts = useMemo(
    () => ({
      all: products.length,
      low: products.filter((p) => stockLevel(p) === "low").length,
      out: products.filter((p) => stockLevel(p) === "out").length,
      inactive: products.filter((p) => !p.isActive).length,
    }),
    [products],
  );

  const rows = useMemo(() => {
    const query = q.trim().toLowerCase();
    const list = products.filter((p) => {
      if (filter === "low" && stockLevel(p) !== "low") return false;
      if (filter === "out" && stockLevel(p) !== "out") return false;
      if (filter === "inactive" && p.isActive) return false;
      if (category && p.category !== category) return false;
      if (!query) return true;
      return (
        p.name.toLowerCase().includes(query) ||
        p.sku.toLowerCase().includes(query) ||
        p.barcode.includes(query) ||
        p.variants.some((v) => v.sku.toLowerCase().includes(query) || v.barcode.includes(query) || v.name.toLowerCase().includes(query))
      );
    });
    const val = (p: Product): string | number =>
      sort.key === "name" ? p.name.toLowerCase() : sort.key === "sku" ? p.sku.toLowerCase() : sort.key === "price" ? p.price : sort.key === "stock" ? (p.trackInventory ? stockOf(p) : -Infinity) : p.updatedAt;
    return list.sort((a, b) => (val(a) < val(b) ? -sort.dir : val(a) > val(b) ? sort.dir : 0));
  }, [products, q, filter, category, sort]);

  const allChecked = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggleAll = () => setSelected(allChecked ? new Set() : new Set(rows.map((r) => r.id)));
  const toggle = (id: string) => {
    const s = new Set(selected);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    setSelected(s);
  };

  const bulk = async (action: "activate" | "deactivate" | "delete") => {
    const ids = [...selected];
    try {
      if (action === "delete") {
        const ok = await confirmAction(
          `Delete ${ids.length} product${ids.length > 1 ? "s" : ""}? Products that appear on past bills are archived instead, so old receipts stay intact.`,
          { title: "Delete products", okLabel: "Delete", danger: true },
        );
        if (!ok) return;
        const out = await remove(ids);
        notify.success(`${out.deleted} deleted${out.archived ? `, ${out.archived} archived (used in past bills)` : ""}`);
      } else {
        await setActive(ids, action === "activate");
        notify.success(`${ids.length} product${ids.length > 1 ? "s" : ""} ${action === "activate" ? "activated" : "deactivated"}`);
      }
      setSelected(new Set());
    } catch (e) {
      notify.error(e);
    }
  };

  const Th = ({ k, children, className }: { k: SortKey; children: string; className?: string }) => (
    <th className={cx("px-3 py-2 font-medium", className)}>
      <button className="inline-flex items-center gap-1 hover:text-ink" onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? (-s.dir as 1 | -1) : 1 }))}>
        {children}
        {sort.key === k && (sort.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
      </button>
    </th>
  );

  const FILTERS: { key: Filter; label: string }[] = [
    { key: "all", label: "All" },
    { key: "low", label: "Low stock" },
    { key: "out", label: "Out of stock" },
    { key: "inactive", label: "Inactive" },
  ];

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-5">
        <div className="flex items-center gap-2.5">
          <h1 className="text-base font-semibold">Inventory</h1>
          <Badge tone="neutral">{products.length} items</Badge>
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={() => setCatManagerOpen(true)} title="Manage categories & subcategories">
            <Tags size={14} /> Categories
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              if (!canAddProduct(products.length)) {
                notify.error(
                  `Free plan limit reached (${products.length}/${FREE_PRODUCT_LIMIT} items). Upgrade to Desktop Pro in Settings → Account & Plan.`,
                );
                go("settings", "account");
                return;
              }
              setEditing(null);
              setFormBarcode(null);
              setFormOpen(true);
            }}
          >
            <PackagePlus size={15} /> Add product
          </Button>
        </div>
      </header>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line bg-surface/60 px-5 py-2">
        <div className="flex shrink-0 items-center gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={cx("h-8 whitespace-nowrap rounded-md px-2.5 text-xs font-medium", filter === f.key ? "bg-accent-soft text-accent" : "text-ink-2 hover:bg-muted")}
            >
              {f.label} <span className="num ml-0.5 text-ink-3">{counts[f.key]}</span>
            </button>
          ))}
        </div>
        <div className="flex min-w-[320px] flex-1 items-center justify-end gap-2">
          <div className="relative min-w-[180px] flex-1 max-w-sm">
            <Search size={14} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, SKU, barcode…" className="pl-8" />
          </div>
          <div className="w-44 shrink-0">
            <Select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </div>
        </div>
      </div>
      {!isDesktopPro && (
        <div className="flex items-center justify-between border-b border-line bg-accent-soft/60 px-5 py-1.5 text-xs">
          <span className="text-ink-2">
            Free Plan: <b className="num text-ink">{products.length} / {FREE_PRODUCT_LIMIT}</b> products used
          </span>
          <button
            type="button"
            onClick={() => go("settings", "account")}
            className="font-medium text-accent hover:underline"
          >
            Upgrade to Desktop Pro for unlimited items &amp; cloud sync →
          </button>
        </div>
      )}

      {selected.size > 0 && (
        <div className="flex items-center gap-2 border-b border-line bg-accent-soft px-5 py-2 text-sm">
          <span className="font-medium">{selected.size} selected</span>
          <Button size="sm" onClick={() => bulk("activate")}>Activate</Button>
          <Button size="sm" onClick={() => bulk("deactivate")}>Deactivate</Button>
          <Button size="sm" variant="danger" onClick={() => bulk("delete")}>Delete</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear selection</Button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto">
        {products.length === 0 ? (
          <EmptyState icon={<PackageSearch size={32} />} title="No products yet">
            Add your first product, or load the demo catalogue from Settings → Data.
          </EmptyState>
        ) : (
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-canvas text-left text-xs text-ink-2 shadow-[0_1px_0_var(--line)]">
              <tr>
                <th className="w-10 px-3 py-2">
                  <input type="checkbox" checked={allChecked} onChange={toggleAll} aria-label="Select all" />
                </th>
                <Th k="name">Product</Th>
                <Th k="sku">SKU</Th>
                <th className="px-3 py-2 font-medium">Category</th>
                <Th k="price" className="text-right">Price</Th>
                <Th k="stock" className="text-right">Stock</Th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="w-28" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line bg-surface">
              {rows.map((p) => {
                const level = stockLevel(p);
                const prices = p.variants.length ? p.variants.map((v) => v.price) : [p.price];
                const lo = Math.min(...prices), hi = Math.max(...prices);
                return (
                  <tr key={p.id} className={cx("group hover:bg-muted/60", selected.has(p.id) && "bg-accent-soft/40", !p.isActive && "text-ink-3")}>
                    <td className="px-3 py-2">
                      <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggle(p.id)} aria-label={`Select ${p.name}`} />
                    </td>
                    <td className="max-w-80 px-3 py-2">
                      <div className="flex items-center gap-2.5">
                        {p.imageBase64 ? (
                          <img src={p.imageBase64} alt="" className="h-10 w-10 aspect-square shrink-0 rounded-lg border border-line object-cover" />
                        ) : (
                          <div className="flex h-10 w-10 aspect-square shrink-0 items-center justify-center rounded-lg border border-line bg-muted text-xs font-semibold text-ink-3">
                            {p.name.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <button className="block truncate text-left font-medium hover:text-accent" onClick={() => { setEditing(p); setFormOpen(true); }}>
                            {p.name}
                          </button>
                          {p.variants.length > 0 && <p className="truncate text-xs text-ink-3">{p.variants.map((v) => v.name).join(" · ")}</p>}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2 font-mono text-xs text-ink-2">{p.sku || "—"}</td>
                    <td className="px-3 py-2 text-ink-2">
                      {p.category}
                      {p.subCategory && <span className="text-ink-3"> / {p.subCategory}</span>}
                    </td>
                    <td className="num px-3 py-2 text-right">
                      {lo === hi ? formatMoneyCompact(lo, currency) : `${formatMoneyCompact(lo, currency)} – ${formatMoneyCompact(hi, currency)}`}
                    </td>
                    <td className="num px-3 py-2 text-right">
                      {p.trackInventory ? (
                        <span className={cx(level === "out" && "text-red-600", level === "low" && "text-amber-600")}>
                          {formatQty(stockOf(p))} <span className="text-xs text-ink-3">{p.unit}</span>
                        </span>
                      ) : (
                        <span className="text-ink-3">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {!p.isActive ? <Badge>Inactive</Badge> : level === "out" ? <Badge tone="red">Out of stock</Badge> : level === "low" ? <Badge tone="amber">Low stock</Badge> : <Badge tone="green">Active</Badge>}
                    </td>
                    <td className="px-2 py-1 text-right whitespace-nowrap opacity-60 group-hover:opacity-100">
                      {p.trackInventory && (
                        <IconButton label="Adjust stock" onClick={() => setAdjusting(p)}>
                          <SlidersHorizontal size={15} />
                        </IconButton>
                      )}
                      <IconButton label="Stock history" onClick={() => setHistory(p)}>
                        <History size={15} />
                      </IconButton>
                      <IconButton label="Edit" onClick={() => { setEditing(p); setFormOpen(true); }}>
                        <Pencil size={15} />
                      </IconButton>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <ProductFormModal
        open={formOpen}
        product={editing}
        initialBarcode={formBarcode}
        categories={categories}
        takenCodes={takenCodes}
        onClose={() => setFormOpen(false)}
        onSave={async (input) => {
          const saved = await upsert(input);
          notify.success(input.id ? "Product updated" : `${saved.name} added`);
        }}
      />
      <StockAdjustModal product={adjusting} onClose={() => setAdjusting(null)} onDone={() => { void load(); notify.success("Stock updated"); }} />
      <StockHistoryModal product={history} onClose={() => setHistory(null)} />
      <CategoryManagerModal
        open={catManagerOpen}
        onClose={() => setCatManagerOpen(false)}
        onChanged={reloadManagedCategories}
      />
    </div>
  );
}
