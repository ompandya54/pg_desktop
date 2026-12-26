// Desktop POS (mirrors home_screen.dart + bill_screen.dart).
// Left: search, category chips, product grid. Right: bill / receipt preview + checkout.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LayoutGrid, List, MessageSquare, Minus, Package, PackageOpen, PenLine, Plus, Printer, Search, Split, Trash2, UserRound, X } from "lucide-react";
import { BillPreview, type ReceiptData } from "../components/BillPreview";
import { PrintViewModal } from "../components/PrintViewModal";
import { CustomerModal } from "../components/pos/CustomerModal";
import { CustomItemModal } from "../components/pos/CustomItemModal";
import { OrderBar, SplitPaymentModal } from "../components/pos/FloorControls";
import { SkuLookupDialog } from "../components/pos/SkuLookupDialog";
import { VariantPicker } from "../components/pos/VariantPicker";
import { Badge, Button, cx, EmptyState, IconButton, Input, Kbd, Modal, NumberInput, Segmented } from "../components/ui";
import { isTypingTarget, useBarcodeScanner } from "../hooks/useBarcodeScanner";
import { api } from "../services/api";
import { confirmAction } from "../services/confirm";
import { lineTotal, parseQuickCodeInput } from "../services/billing";
import { displayItemName, formatMoney, formatMoneyCompact } from "../services/format";
import { cartTotals, useBillStore, type AddResult } from "../stores/useBillStore";
import { useNavStore, type PosViewMode } from "../stores/useNavStore";
import { usePrinterStore } from "../stores/usePrinterStore";
import { categoriesOf, stockLevel, stockOf, useProductStore } from "../stores/useProductStore";
import { useShopStore } from "../stores/useShopStore";
import { notify } from "../stores/useToastStore";
import type { PaymentMethod, Product, SaleRecord } from "../types";

function findByCode(products: Product[], code: string): { product: Product; variantId: string | null } | null {
  const c = code.trim().toLowerCase();
  if (!c) return null;
  for (const p of products) {
    if (!p.isActive) continue;
    const v = p.variants.find((v) => v.barcode.toLowerCase() === c || (v.sku && v.sku.toLowerCase() === c));
    if (v) return { product: p, variantId: v.id };
  }
  const p = products.find((p) => p.isActive && (p.barcode.toLowerCase() === c || (p.sku && p.sku.toLowerCase() === c)));
  return p ? { product: p, variantId: null } : null;
}

export function BillingPOS() {
  const products = useProductStore((s) => s.products);
  const loadProducts = useProductStore((s) => s.load);
  const shop = useShopStore((s) => s.profile)!;
  const logoUrl = useShopStore((s) => s.logoUrl);
  const bill = useBillStore();
  const addProductWithBarcode = useNavStore((s) => s.addProductWithBarcode);
  const go = useNavStore((s) => s.go);
  const posView = useNavStore((s) => s.posView);
  const setPosView = useNavStore((s) => s.setPosView);
  const defaultPaper = usePrinterStore((s) => (s.printers.find((p) => p.isDefault) ?? s.printers[0])?.paperWidth);

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [subCategory, setSubCategory] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const [variantFor, setVariantFor] = useState<Product | null>(null);
  const [modal, setModal] = useState<null | "customer" | "custom" | "lookup">(null);
  const [rightTab, setRightTab] = useState<"bill" | "receipt">("bill");
  const [busy, setBusy] = useState(false);
  /** Sale just saved with "Print & Save": shown in the print view. */
  const [printView, setPrintView] = useState<SaleRecord | null>(null);
  const [customOrder, setCustomOrder] = useState<string[]>([]);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [dragDelta, setDragDelta] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    id: string;
    overId: string | null;
    startX: number;
    startY: number;
  }>({ active: false, moved: false, id: "", overId: null, startX: 0, startY: 0 });
  const justDraggedRef = useRef(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api
      .getSetting("pos_product_order")
      .then((raw) => {
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setCustomOrder(parsed.filter((x): x is string => typeof x === "string"));
        }
      })
      .catch(() => {});
  }, []);

  const policy = shop?.stockPolicy ?? "warn";
  const currency = shop?.currencySymbol ?? "₹";
  const active = useMemo(() => products.filter((p) => p.isActive), [products]);
  const categories = useMemo(() => categoriesOf(products), [products]);
  const subCategories = useMemo(() => {
    if (!category) return [];
    const set = new Set<string>();
    for (const p of active) {
      if (p.category === category && p.subCategory.trim()) {
        set.add(p.subCategory.trim());
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [active, category]);

  const visible = useMemo(() => {
    const trimmed = query.trim();
    if (trimmed.startsWith("#")) {
      const q = parseQuickCodeInput(trimmed.slice(1)).code.toLowerCase();
      const matches = active.filter(
        (p) =>
          (!category || p.category === category) &&
          (!subCategory || p.subCategory === subCategory) &&
          (!q ||
            p.sku.toLowerCase().includes(q) ||
            p.variants.some((v) => v.sku.toLowerCase().includes(q))),
      );
      if (!q) return matches;
      const rank = (p: Product): number => {
        const sku = p.sku.trim().toLowerCase();
        if (sku === q || p.variants.some((v) => v.sku.trim().toLowerCase() === q)) return 0;
        if (sku.startsWith(q) || p.variants.some((v) => v.sku.trim().toLowerCase().startsWith(q))) return 1;
        return 2;
      };
      return [...matches].sort((a, b) => rank(a) - rank(b));
    }

    const q = parseQuickCodeInput(query).code.toLowerCase();
    const matches = active.filter(
      (p) =>
        (!category || p.category === category) &&
        (!subCategory || p.subCategory === subCategory) &&
        (!q ||
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.barcode.includes(q) ||
          p.subCategory.toLowerCase().includes(q) ||
          p.variants.some((v) => v.sku.toLowerCase().includes(q) || v.barcode.includes(q))),
    );
    if (!q) {
      if (customOrder.length === 0) return matches;
      const orderMap = new Map(customOrder.map((id, idx) => [id, idx]));
      return [...matches].sort((a, b) => {
        const ia = orderMap.get(a.id) ?? Number.MAX_SAFE_INTEGER;
        const ib = orderMap.get(b.id) ?? Number.MAX_SAFE_INTEGER;
        return ia - ib;
      });
    }
    const rank = (p: Product): number => {
      const sku = p.sku.trim().toLowerCase();
      if (sku === q || p.barcode === q || p.variants.some((v) => v.sku.trim().toLowerCase() === q || v.barcode === q)) return 0;
      if (sku.startsWith(q) || p.variants.some((v) => v.sku.trim().toLowerCase().startsWith(q))) return 1;
      return 2;
    };
    return [...matches].sort((a, b) => rank(a) - rank(b));
  }, [active, query, category, subCategory, customOrder]);

  const reorderProducts = useCallback(
    (fromId: string, toId: string) => {
      if (fromId === toId) return;
      const orderMap = new Map(customOrder.map((id, idx) => [id, idx]));
      const allIds = [...active]
        .sort((a, b) => (orderMap.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (orderMap.get(b.id) ?? Number.MAX_SAFE_INTEGER))
        .map((p) => p.id);
      const fromIdx = allIds.indexOf(fromId);
      const toIdx = allIds.indexOf(toId);
      if (fromIdx === -1 || toIdx === -1) return;
      const next = [...allIds];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      setCustomOrder(next);
      void api.setSetting("pos_product_order", JSON.stringify(next)).catch(() => {});
    },
    [active, customOrder],
  );

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d.active) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (!d.moved && Math.hypot(dx, dy) > 8) {
        d.moved = true;
        setDraggedId(d.id);
      }
      if (!d.moved) return;
      setDragDelta({ x: dx, y: dy });
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-product-id]");
      const over = el?.getAttribute("data-product-id") ?? null;
      if (over !== d.overId) {
        d.overId = over;
        setDragOverId(over);
      }
    };
    const onUp = () => {
      const d = dragRef.current;
      if (!d.active) return;
      d.active = false;
      if (d.moved) {
        justDraggedRef.current = true;
        setTimeout(() => {
          justDraggedRef.current = false;
        }, 60);
        if (d.overId && d.overId !== d.id) {
          reorderProducts(d.id, d.overId);
        }
      }
      d.moved = false;
      d.overId = null;
      setDraggedId(null);
      setDragOverId(null);
      setDragDelta({ x: 0, y: 0 });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [reorderProducts]);

  useEffect(() => setHighlight(0), [query, category, subCategory]);

  const report = useCallback((res: AddResult, label: string) => {
    if (!res.ok) notify.warning(`Can't add ${label}`, res.reason);
    else if (res.warning) notify.warning(`${label}: ${res.warning}`, "Added anyway — stock will go negative.");
  }, []);

  const add = useCallback(
    (p: Product, variantId: string | null, qty = 1) => {
      if (p.variants.length && !variantId) {
        setVariantFor(p);
        return;
      }
      const v = variantId ? p.variants.find((x) => x.id === variantId) : null;
      const label = v ? `${p.name} (${v.name})` : p.name;
      for (let i = 0; i < qty; i++) {
        const res = bill.addProduct(p, variantId, policy);
        if (!res.ok) {
          report(res, label);
          break;
        }
        if (i === qty - 1 || res.warning) {
          report(res, label);
        }
      }
    },
    [bill, policy, report],
  );

  const handleCode = useCallback(
    (code: string) => {
      const hit = findByCode(products, code);
      if (hit) {
        add(hit.product, hit.variantId);
        return true;
      }
      notify.info(`Barcode ${code} not found`, "Add it as a new product?", { label: "Add new product", run: () => addProductWithBarcode(code) });
      return false;
    },
    [products, add, addProductWithBarcode],
  );

  const [splitOpen, setSplitOpen] = useState(false);
  const [notesFor, setNotesFor] = useState<string | null>(null);
  const modalOpen = modal !== null || variantFor !== null || printView !== null || splitOpen;
  useBarcodeScanner(handleCode, !modalOpen);

  // ------------------------------------------------------------ checkout
  const totals = cartTotals(bill.lines, bill.discount, shop, bill.packagingCharge);

  const hasCustomer = Boolean(bill.customerName.trim() || bill.customerPhone.trim());

  // A new bill starts with the shop's default packaging charge (mobile parity).
  const firstLine = bill.lines.length > 0;
  useEffect(() => {
    if (firstLine && bill.packagingCharge === 0 && (shop.packagingCharge ?? 0) > 0 && useBillStore.getState().lines.length === 1) {
      bill.setPackaging(shop.packagingCharge);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstLine]);

  // A split that no longer adds up (items changed) falls back to choosing again.
  useEffect(() => {
    if (bill.paymentMethod !== "Split") return;
    const sum = bill.splitPayments.reduce((a, r) => a + r.amount, 0);
    if (Math.abs(sum - totals.total) >= 0.01) {
      bill.setSplitPayments([]);
      bill.setPayment("Cash");
    }
  }, [totals.total, bill]);

  useEffect(() => {
    if (!hasCustomer && bill.paymentMethod === "Credit / Due") {
      bill.setPayment("Cash");
    }
  }, [hasCustomer, bill]);

  const checkout = useCallback(
    async (print: boolean) => {
      const s = useBillStore.getState();
      if (busy || s.lines.length === 0) return;
      const needsCustomer = s.paymentMethod === "Credit / Due" || (s.paymentMethod === "Split" && s.splitPayments.some((x) => x.mode === "Credit / Due" && x.amount > 0));
      if (needsCustomer && !s.customerName.trim() && !s.customerPhone.trim()) {
        notify.warning("Customer required", "Select a customer before saving a Due bill.");
        setModal("customer");
        return;
      }
      setBusy(true);
      try {
        const sale = await s.checkout(false);
        await loadProducts(); // refresh stock counts
        const refreshed = useProductStore.getState().products;
        const seen = new Set<string>();
        const lowHits: { label: string; rem: number }[] = [];
        for (const line of sale.items) {
          if (!line.productId) continue;
          const key = `${line.productId}:${line.variantId ?? ""}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const prod = refreshed.find((p) => p.id === line.productId);
          if (!prod || !prod.trackInventory) continue;
          const level = stockLevel(prod, line.variantId);
          if (level === "low" || level === "out") {
            const rem = Math.max(0, stockOf(prod, line.variantId));
            const label = line.variantName ? `${prod.name} (${line.variantName})` : prod.name;
            lowHits.push({ label, rem });
          }
        }
        if (lowHits.length === 1) {
          const hit = lowHits[0];
          notify.warning(
            hit.rem <= 0 ? "Out of stock" : "Low stock",
            hit.rem <= 0 ? `${hit.label} is now out of stock` : `${hit.label} (${hit.rem} left)`,
          );
        } else if (lowHits.length > 1) {
          notify.warning(
            `${lowHits.length} items low on stock`,
            lowHits
              .slice(0, 2)
              .map((h) => (h.rem <= 0 ? `${h.label} (0 left)` : `${h.label} (${h.rem} left)`))
              .join(", "),
          );
        }
        if (!print) {
          notify.success(`Bill ${sale.billNumber} saved`, formatMoney(sale.totalAmount, currency, shop.locale));
          return;
        }
        // Saved first, so a printer problem never loses the sale.
        setPrintView(sale);
      } catch (e) {
        notify.error(e, "Could not save the bill");
      } finally {
        setBusy(false);
      }
    },
    [busy, loadProducts, currency, shop.locale],
  );

  // ------------------------------------------------------------ shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modalOpen) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === "F1" || (mod && e.key.toLowerCase() === "f")) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setModal("lookup");
      } else if (mod && e.key.toLowerCase() === "p") {
        e.preventDefault();
        void checkout(true);
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void checkout(false);
      } else if (e.key === "F2") {
        e.preventDefault();
        setModal("customer");
      } else if (e.key === "F3") {
        e.preventDefault();
        setModal("custom");
      } else if (!isTypingTarget(e.target) && bill.activeKey && (e.key === "+" || e.key === "-")) {
        // +/- adjust the last touched line when not typing.
        const line = bill.lines.find((l) => l.key === bill.activeKey);
        if (!line) return;
        e.preventDefault();
        const product = line.productId ? products.find((p) => p.id === line.productId) : undefined;
        report(bill.setQty(line.key, line.quantity + (e.key === "+" ? 1 : -1), product, policy), line.name);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modalOpen, checkout, bill, products, policy, report]);

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, visible.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const { code: q, qty } = parseQuickCodeInput(query.trim().replace(/^#/, ""));
      if (!q) return;
      // Exact Short Code / SKU / Barcode match wins; supports "12*3" for qty.
      const hit = findByCode(products, q);
      if (hit) {
        add(hit.product, hit.variantId, qty);
        setQuery("");
      } else if (visible[highlight]) {
        add(visible[highlight], null, qty);
        setQuery("");
      } else if (/^\d{6,}$/.test(q)) {
        handleCode(q);
        setQuery("");
      }
    } else if (e.key === "Escape") {
      setQuery("");
    }
  };

  const receipt: ReceiptData = {
    shop: { ...shop, footerMessage: shop.footerMessage },
    logoUrl,
    billNumber: null,
    dateIso: new Date().toISOString(),
    customerName: bill.customerName,
    customerPhone: bill.customerPhone,
    items: bill.lines.map((l) => ({ name: l.name, variantName: l.variantName, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: lineTotal(l.unitPrice, l.quantity) })),
    subtotal: totals.subtotal,
    discount: totals.discount,
    packaging: totals.packaging,
    splitPayments: bill.paymentMethod === "Split" ? bill.splitPayments : [],
    taxLabel: shop.taxLabel,
    taxRate: shop.taxRate,
    taxInclusive: shop.taxInclusive,
    tax: totals.tax,
    total: totals.total,
    paymentMethod: bill.paymentMethod,
    paper: defaultPaper ?? shop.paperWidth,
  };

  const totalQty = bill.lines.reduce((s, l) => s + l.quantity, 0);
  const inCartByProduct = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of bill.lines) {
      if (l.productId) m.set(l.productId, (m.get(l.productId) ?? 0) + l.quantity);
    }
    return m;
  }, [bill.lines]);

  return (
    <div className="flex h-full">
      {/* ---------------- Left: catalogue ---------------- */}
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="space-y-3 border-b border-line bg-surface px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3" />
              <input
                ref={searchRef}
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onSearchKey}
                placeholder="Search name, #code (12*3) or barcode…"
                className="h-10 w-full rounded-md border border-line bg-canvas pr-24 pl-9 text-sm focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/20 focus:outline-none"
              />
              <span className="absolute top-1/2 right-3 flex -translate-y-1/2 gap-1">
                {query ? (
                  <IconButton label="Clear search" className="h-6 w-6" onClick={() => setQuery("")}>
                    <X size={14} />
                  </IconButton>
                ) : (
                  <>
                    <Kbd>F1</Kbd>
                    <Kbd>Ctrl K</Kbd>
                  </>
                )}
              </span>
            </div>
            <Segmented<PosViewMode>
              value={posView}
              onChange={setPosView}
              options={[
                {
                  value: "box",
                  title: "Show as boxes",
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      <LayoutGrid size={14} />
                      <span>Box</span>
                    </span>
                  ),
                },
                {
                  value: "list",
                  title: "Show as list",
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      <List size={14} />
                      <span>List</span>
                    </span>
                  ),
                },
              ]}
            />
          </div>
          {categories.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              {[null, ...categories].map((c) => (
                <button
                  key={c ?? "__all"}
                  onClick={() => {
                    setCategory(c);
                    setSubCategory(null);
                  }}
                  className={cx(
                    "h-7 shrink-0 whitespace-nowrap rounded-full border px-3 text-xs font-medium transition-colors",
                    category === c ? "border-accent bg-accent text-white" : "border-line bg-surface text-ink-2 hover:border-ink-3 hover:text-ink",
                  )}
                >
                  {c ?? "All"}
                </button>
              ))}
            </div>
          )}
          {category && subCategories.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {[null, ...subCategories].map((sc) => (
                <button
                  key={sc ?? "__all_sub"}
                  onClick={() => setSubCategory(sc)}
                  className={cx(
                    "h-6 shrink-0 whitespace-nowrap rounded-full border px-2.5 text-[11px] font-medium transition-colors",
                    subCategory === sc
                      ? "border-accent/50 bg-accent-soft text-accent"
                      : "border-line bg-canvas text-ink-2 hover:border-ink-3 hover:text-ink",
                  )}
                >
                  {sc ?? `All ${category}`}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {products.length === 0 ? (
            <EmptyState icon={<PackageOpen size={32} />} title="Your catalogue is empty">
              <p>Add products in Inventory, or load the demo catalogue to try things out.</p>
              <div className="mt-4 flex justify-center gap-2">
                <Button onClick={() => go("inventory")}>Add products</Button>
                <Button
                  variant="primary"
                  onClick={async () => {
                    try {
                      const n = await api.seedDemoData(false);
                      await loadProducts();
                      notify.success(`Loaded ${n} demo products`);
                    } catch (e) {
                      notify.error(e);
                    }
                  }}
                >
                  Load demo catalogue
                </Button>
              </div>
            </EmptyState>
          ) : visible.length === 0 ? (
            <EmptyState icon={<Search size={28} />} title="No products match">
              {/^\S+$/.test(query) && (
                <Button className="mt-3" onClick={() => addProductWithBarcode(query.trim())}>
                  Add “{query.trim()}” as a new product
                </Button>
              )}
            </EmptyState>
          ) : posView === "box" ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-2.5">
              {visible.map((p, i) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  currency={currency}
                  highlighted={!!query && i === highlight}
                  inCart={inCartByProduct.get(p.id) ?? 0}
                  isDragging={draggedId === p.id}
                  dragDelta={draggedId === p.id ? dragDelta : undefined}
                  isDragOver={dragOverId === p.id && draggedId !== p.id}
                  canClick={() => !justDraggedRef.current}
                  onPointerDown={(e) => {
                    if (query.trim() || e.button !== 0) return;
                    if ((e.target as HTMLElement).closest("button")) return;
                    dragRef.current = {
                      active: true,
                      moved: false,
                      id: p.id,
                      overId: null,
                      startX: e.clientX,
                      startY: e.clientY,
                    };
                  }}
                  onAdd={() => {
                    if (justDraggedRef.current) return;
                    add(p, null);
                  }}
                  onDecrement={() => {
                    if (p.variants.length === 0) {
                      const key = `${p.id}:`;
                      const cur = inCartByProduct.get(p.id) ?? 0;
                      if (cur > 0) bill.setQty(key, cur - 1);
                    } else {
                      const match = [...bill.lines].reverse().find((l) => l.productId === p.id);
                      if (match) bill.setQty(match.key, match.quantity - 1);
                    }
                  }}
                />
              ))}
            </div>
          ) : (
            <div className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
              {visible.map((p, i) => (
                <ProductRow
                  key={p.id}
                  product={p}
                  currency={currency}
                  highlighted={!!query && i === highlight}
                  inCart={inCartByProduct.get(p.id) ?? 0}
                  onAdd={() => add(p, null)}
                />
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ---------------- Right: bill ---------------- */}
      <section className="flex w-[400px] shrink-0 flex-col border-l border-line bg-surface xl:w-[440px]">
        <div className="flex h-14 items-center justify-between gap-2 border-b border-line px-4">
          <Segmented
            value={rightTab}
            onChange={setRightTab}
            options={[
              { value: "bill", label: `Bill${bill.lines.length ? ` · ${totalQty}` : ""}` },
              { value: "receipt", label: "Receipt preview" },
            ]}
          />
          <div className="flex items-center gap-1">
            <IconButton label="Custom item (F3)" onClick={() => setModal("custom")}>
              <PenLine size={16} />
            </IconButton>
            <IconButton
              label="Clear bill"
              disabled={!bill.lines.length}
              onClick={async () => {
                if (await confirmAction("Remove all items from this bill?", { title: "Clear bill", okLabel: "Clear", danger: true })) bill.clear();
              }}
            >
              <Trash2 size={16} />
            </IconButton>
          </div>
        </div>

        <button
          onClick={() => setModal("customer")}
          className="flex items-center gap-2 border-b border-line px-4 py-2 text-left text-sm hover:bg-muted"
          title="Customer (F2)"
        >
          <UserRound size={15} className="text-ink-3" />
          {bill.customerName || bill.customerPhone ? (
            <span className="flex-1 truncate">
              <span className="font-medium">{bill.customerName || "Customer"}</span>
              {bill.customerPhone && <span className="ml-2 text-ink-2">{bill.customerPhone}</span>}
            </span>
          ) : (
            <span className="flex-1 text-ink-3">Walk-in customer</span>
          )}
          <Kbd>F2</Kbd>
        </button>
        <OrderBar />

        <div className="min-h-0 flex-1 overflow-y-auto">
          {rightTab === "receipt" ? (
            <div className="bg-muted p-4">
              <BillPreview data={receipt} />
            </div>
          ) : bill.lines.length === 0 ? (
            <EmptyState title="No items yet">Click a product, scan a barcode or press F1 to search.</EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {bill.lines.map((l) => {
                const product = l.productId ? products.find((p) => p.id === l.productId) : undefined;
                const level = product ? stockLevel(product, l.variantId) : "untracked";
                const left = product ? stockOf(product, l.variantId) - l.quantity : 0;
                return (
                  <li key={l.key} className={cx("flex items-center gap-2 px-4 py-2", l.key === bill.activeKey && "bg-accent-soft/50")}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium" title={displayItemName(l.name, l.variantName)}>
                        {displayItemName(l.name, l.variantName)}
                      </p>
                      {l.notes && <p className="truncate text-[11px] text-accent italic">“{l.notes}”</p>}
                      <p className="num text-xs text-ink-2">
                        {formatMoneyCompact(l.unitPrice, currency)} each
                        {level !== "untracked" && left < 0 && <span className="ml-2 text-amber-600">exceeds stock by {-left}</span>}
                      </p>
                    </div>
                    <div className="flex items-center rounded-md border border-line">
                      <IconButton label="Decrease" className="h-7 w-7" onClick={() => bill.setQty(l.key, l.quantity - 1)}>
                        <Minus size={13} />
                      </IconButton>
                      <input
                        aria-label="Quantity"
                        value={l.quantity}
                        inputMode="numeric"
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => {
                          const n = parseInt(e.target.value.replace(/\D/g, "") || "0", 10);
                          if (n > 0) report(bill.setQty(l.key, n, product, policy), l.name);
                        }}
                        className="num h-7 w-9 border-x border-line bg-transparent text-center text-sm focus:outline-none"
                      />
                      <IconButton label="Increase" className="h-7 w-7" onClick={() => report(bill.setQty(l.key, l.quantity + 1, product, policy), l.name)}>
                        <Plus size={13} />
                      </IconButton>
                    </div>
                    <span className="num w-20 text-right text-sm font-semibold">{formatMoneyCompact(lineTotal(l.unitPrice, l.quantity), currency)}</span>
                    <IconButton label="Kitchen note" className="h-7 w-7" onClick={() => setNotesFor(l.key)}>
                      <MessageSquare size={13} />
                    </IconButton>
                    <IconButton label="Remove" className="h-7 w-7" onClick={() => bill.remove(l.key)}>
                      <X size={14} />
                    </IconButton>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Totals & checkout */}
        <div className="space-y-2 border-t border-line px-3.5 py-2">
          <div className="space-y-1 text-xs">
            <Line label="Subtotal" value={formatMoney(totals.subtotal, currency, shop.locale)} />
            <div className="flex items-center justify-between gap-2">
              <span className="text-ink-2">Discount</span>
              <div className="flex items-center gap-1.5">
                <Segmented
                  size="sm"
                  value={bill.discount.kind}
                  onChange={(kind) => bill.setDiscount({ ...bill.discount, kind })}
                  options={[
                    { value: "flat", label: currency || "Flat" },
                    { value: "percent", label: "%" },
                  ]}
                />
                <NumberInput
                  aria-label="Discount"
                  value={bill.discount.value}
                  min={0}
                  onChange={(v) => bill.setDiscount({ ...bill.discount, value: v })}
                  className="h-6 w-16 text-xs"
                />
              </div>
            </div>
            {totals.discount > 0 && <Line label="" value={`−${formatMoney(totals.discount, currency, shop.locale)}`} muted />}
            <div className="flex items-center justify-between gap-2">
              <span className="text-ink-2">Packaging</span>
              <NumberInput aria-label="Packaging charge" value={bill.packagingCharge} min={0} onChange={(v) => bill.setPackaging(v)} className="h-6 w-16 text-xs" />
            </div>
            {totals.tax > 0 && (
              <Line
                label={`${shop.taxLabel} ${shop.taxRate}%${shop.taxInclusive ? " (incl.)" : ""}`}
                value={formatMoney(totals.tax, currency, shop.locale)}
              />
            )}
          </div>
          <div className="flex items-baseline justify-between border-t border-line pt-2">
            <span className="text-xs font-medium text-ink-2">Total</span>
            <span className="num text-xl leading-none font-semibold tracking-tight">{formatMoney(totals.total, currency, shop.locale)}</span>
          </div>
          <Segmented<PaymentMethod>
            size="sm"
            value={bill.paymentMethod}
            onChange={(m) => {
              if (m === "Split") {
                setSplitOpen(true);
                return;
              }
              bill.setPayment(m);
              if (m === "Credit / Due" && !hasCustomer) {
                notify.info("Customer needed for Due", "Enter or select a customer.");
                setModal("customer");
              }
            }}
            options={[
              { value: "Cash", label: "Cash" },
              { value: "Card", label: "Card" },
              { value: "UPI / QR", label: "UPI / QR" },
              { value: "Credit / Due", label: "Due" },
              { value: "Split", label: "Split" },
            ]}
          />
          {bill.paymentMethod === "Split" && bill.splitPayments.length > 0 && (
            <button type="button" onClick={() => setSplitOpen(true)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-0.5 rounded-md border border-line px-2.5 py-1.5 text-left text-xs hover:bg-muted">
              <Split size={12} className="text-accent" />
              {bill.splitPayments.map((x) => (
                <span key={x.mode} className="num">
                  {x.mode === "Credit / Due" ? "Due" : x.mode} <b>{formatMoney(x.amount, currency, shop.locale)}</b>
                </span>
              ))}
            </button>
          )}
          {bill.paymentMethod === "Credit / Due" && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-amber-300/60 bg-amber-50/70 px-2.5 py-1.5 text-xs dark:border-amber-700/50 dark:bg-amber-950/30">
              <span className="font-medium text-amber-800 dark:text-amber-300">Paid Now</span>
              <input
                type="number"
                min={0}
                max={totals.total}
                step="any"
                value={bill.paidNow || ""}
                onChange={(e) => bill.setPaidNow(Math.min(totals.total, Math.max(0, Number(e.target.value) || 0)))}
                placeholder="0"
                className="num w-24 rounded border border-line bg-surface px-2 py-1 text-right text-xs text-ink focus:border-accent focus:outline-none"
              />
              <span className="num text-[11px] text-ink-2">
                Due: {formatMoney(Math.max(0, totals.total - (bill.paidNow || 0)), currency, shop.locale)}
              </span>
            </div>
          )}
          <div className="flex gap-2">
            <Button size="md" className="flex-1" disabled={busy || !bill.lines.length} onClick={() => checkout(false)} title="Save without printing (Ctrl+S)">
              Save only
            </Button>
            <Button
              size="md"
              variant="primary"
              className="flex-[1.6]"
              disabled={busy || !bill.lines.length}
              onClick={() => checkout(true)}
              title="Print & save (Ctrl+P)"
            >
              <Printer size={15} />
              Print & Save
              <span className="ml-1 text-xs font-normal opacity-75">Ctrl P</span>
            </Button>
          </div>
        </div>
      </section>

      <VariantPicker
        product={variantFor}
        currency={currency}
        onClose={() => setVariantFor(null)}
        onPick={(vid) => {
          const p = variantFor!;
          setVariantFor(null);
          add(p, vid);
        }}
      />
      <CustomerModal open={modal === "customer"} name={bill.customerName} phone={bill.customerPhone} onSave={bill.setCustomer} onClose={() => setModal(null)} />
      <CustomItemModal open={modal === "custom"} onAdd={bill.addCustom} onClose={() => setModal(null)} />
      {splitOpen && <SplitPaymentModal total={totals.total} hasCustomer={hasCustomer} onClose={() => setSplitOpen(false)} />}
      {notesFor && <NotesModal lineKey={notesFor} onClose={() => setNotesFor(null)} />}
      <PrintViewModal
        sale={printView}
        logoUrl={logoUrl}
        locale={shop.locale}
        fallbackPaper={shop.paperWidth}
        onClose={() => {
          setPrintView(null);
          searchRef.current?.focus();
        }}
      />
      <SkuLookupDialog open={modal === "lookup"} products={active} currency={currency} onPick={add} onClose={() => setModal(null)} />
    </div>
  );
}

function Line({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-ink-2">{label}</span>
      <span className={cx("num", muted ? "text-ink-2" : "text-ink")}>{value}</span>
    </div>
  );
}

type ProductItemProps = {
  product: Product;
  currency: string;
  inCart: number;
  highlighted: boolean;
  onAdd: () => void;
  onDecrement?: () => void;
  isDragging?: boolean;
  dragDelta?: { x: number; y: number };
  isDragOver?: boolean;
  canClick?: () => boolean;
  onPointerDown?: (e: React.PointerEvent<HTMLDivElement>) => void;
};

const CAT_COLORS = ["#1976d2", "#059669", "#7c3aed", "#d97706", "#e11d48", "#0d9488", "#4f46e5"];
function categoryAccent(cat: string): string {
  let h = 0;
  for (let i = 0; i < cat.length; i++) h = (h * 31 + cat.charCodeAt(i)) | 0;
  return CAT_COLORS[Math.abs(h) % CAT_COLORS.length];
}

function formatProductPrice(p: Product, currency: string): string {
  if (!p.variants.length) return formatMoneyCompact(p.price, currency);
  const prices = p.variants.map((v) => v.price);
  const lo = Math.min(...prices), hi = Math.max(...prices);
  return lo === hi ? formatMoneyCompact(lo, currency) : `${formatMoneyCompact(lo, currency)} – ${formatMoneyCompact(hi, currency)}`;
}

function ProductStockBadge({ product: p, level }: { product: Product; level: ReturnType<typeof stockLevel> }) {
  if (level === "out") return <Badge tone="red">Out</Badge>;
  if (level === "low") return <Badge tone="amber">Low {p.variants.length ? "" : stockOf(p)}</Badge>;
  if (level === "ok") return <Badge tone="green">{stockOf(p)}</Badge>;
  if (p.variants.length) return <Badge>{p.variants.length} options</Badge>;
  return null;
}

function ProductCard({
  product: p,
  currency,
  inCart,
  highlighted,
  onAdd,
  onDecrement,
  isDragging,
  dragDelta,
  isDragOver,
  canClick,
  onPointerDown,
}: ProductItemProps) {
  const level = stockLevel(p);
  const priceText = formatProductPrice(p, currency);
  const isAdded = inCart > 0;
  const isOutOfStock = level === "out";
  const hasVariants = p.variants.length > 0;
  const catColor = categoryAccent(p.category || "Item");

  const handleCardClick = () => {
    if (canClick && !canClick()) return;
    if (isOutOfStock) {
      notify.warning("Out of Stock", `"${p.name}" is Out of Stock. Restock in Inventory to sell.`);
      return;
    }
    onAdd();
  };

  return (
    <div
      role="button"
      tabIndex={0}
      data-product-id={p.id}
      onPointerDown={onPointerDown}
      onClick={handleCardClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleCardClick();
        }
      }}
      style={
        isDragging && dragDelta
          ? { transform: `translate3d(${dragDelta.x}px, ${dragDelta.y}px, 0) scale(1.04)` }
          : undefined
      }
      className={cx(
        "group relative flex flex-col rounded-[14px] bg-surface p-2.5 text-left select-none",
        isDragging
          ? "pointer-events-none z-50 cursor-grabbing border-2 border-accent opacity-95 shadow-2xl will-change-transform"
          : "cursor-pointer transition-all duration-180 active:scale-[0.98]",
        isDragOver && "border-2 border-dashed border-accent bg-accent-soft/30 ring-2 ring-accent/25",
        !isDragging &&
          !isDragOver &&
          (isAdded
            ? "border-[1.8px] border-accent shadow-[0_3px_10px_color-mix(in_srgb,var(--accent)_18%,transparent)]"
            : highlighted
              ? "border border-accent ring-2 ring-accent/25"
              : "border border-line hover:border-accent/60 hover:shadow-xs"),
      )}
    >
      <div className={cx("flex flex-1 flex-col", isOutOfStock && "pointer-events-none opacity-45")}>
      {/* POS 4:3 rounded image tile or category gradient avatar */}
      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-[10px] bg-canvas">
        {p.imageBase64 ? (
          <img
            src={p.imageBase64}
            alt={p.name}
            draggable={false}
            className="h-full w-full object-cover object-center transition-transform duration-200 group-hover:scale-[1.03]"
          />
        ) : (
          <div
            className="flex h-full w-full items-center justify-center"
            style={{
              background: `linear-gradient(135deg, ${catColor}24 0%, ${catColor}0d 100%)`,
            }}
          >
            <div
              className="flex h-11 w-11 items-center justify-center rounded-full"
              style={{ backgroundColor: `${catColor}22`, color: catColor }}
            >
              <Package size={20} />
            </div>
          </div>
        )}
        {hasVariants && (
          <span className="absolute bottom-1.5 left-1.5 z-10 rounded-md bg-surface/90 px-1.5 py-0.5 text-[10px] font-semibold text-ink shadow-xs backdrop-blur-xs">
            {p.variants.length} options
          </span>
        )}
        {isAdded && hasVariants && (
          <span className="num absolute top-1.5 right-1.5 z-10 rounded-full bg-accent px-2 py-0.5 text-[11px] leading-none font-bold text-white shadow">
            {inCart}
          </span>
        )}
      </div>

      {/* Product title (single line) */}
      <div className="mt-2">
        <span title={p.name} className="block truncate text-[13px] leading-tight font-semibold text-ink">
          {p.name}
        </span>
      </div>

      {/* Bottom row: accent price + inline stepper (single-item only) */}
      <div className="mt-auto flex items-center justify-between gap-1.5 pt-1.5">
        <div className="min-w-0 flex-1">
          <span className="num block text-[13px] font-bold whitespace-nowrap text-accent">{priceText}</span>
          {(level === "low" || level === "out") && (
            <span className="mt-0.5 inline-block">
              <ProductStockBadge product={p} level={level} />
            </span>
          )}
        </div>

        {hasVariants ? null : isAdded ? (
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex shrink-0 items-center gap-1 rounded-lg border border-accent/30 bg-accent-soft px-1 py-0.5"
          >
            <button
              type="button"
              aria-label={`Remove one ${p.name}`}
              onClick={() => onDecrement?.()}
              className="flex h-6 w-6 items-center justify-center rounded-md text-accent transition-colors hover:bg-accent hover:text-white"
            >
              <Minus size={12} />
            </button>
            <span className="num min-w-[18px] text-center text-xs font-bold text-accent">
              {inCart}
            </span>
            <button
              type="button"
              aria-label={`Add one ${p.name}`}
              onClick={onAdd}
              className="flex h-6 w-6 items-center justify-center rounded-md bg-accent text-white transition-colors hover:bg-accent-hover"
            >
              <Plus size={12} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            aria-label={`Add ${p.name}`}
            onClick={(e) => {
              e.stopPropagation();
              onAdd();
            }}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent transition-colors group-hover:bg-accent group-hover:text-white"
          >
            <Plus size={14} />
          </button>
        )}
      </div>
      </div>
      {isOutOfStock && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="rounded-full bg-rose-600/92 px-3 py-1.5 text-[10.5px] font-bold tracking-[0.6px] text-white uppercase shadow-md">
            OUT OF STOCK
          </span>
        </div>
      )}
    </div>
  );
}

function ProductRow({ product: p, currency, inCart, highlighted, onAdd }: ProductItemProps) {
  const level = stockLevel(p);
  const priceText = formatProductPrice(p, currency);
  const meta = [p.category, p.sku].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      onClick={onAdd}
      className={cx(
        "flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/70",
        highlighted && "bg-accent-soft/60 ring-1 ring-inset ring-accent",
        level === "out" && "opacity-60",
      )}
    >
      {p.imageBase64 && (
        <img src={p.imageBase64} alt="" className="h-10 w-10 aspect-square shrink-0 rounded-lg border border-line object-cover" />
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-ink">{p.name}</p>
        {meta && <p className="truncate text-xs text-ink-3">{meta}</p>}
      </div>
      {inCart > 0 && <span className="num shrink-0 rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-white">{inCart}</span>}
      <div className="flex w-20 shrink-0 justify-end">
        <ProductStockBadge product={p} level={level} />
      </div>
      <span className="num w-24 shrink-0 text-right text-sm font-semibold text-ink">{priceText}</span>
    </button>
  );
}

function NotesModal({ lineKey, onClose }: { lineKey: string; onClose: () => void }) {
  const line = useBillStore((s) => s.lines.find((l) => l.key === lineKey));
  const setLineNotes = useBillStore((s) => s.setLineNotes);
  const [text, setText] = useState(line?.notes ?? "");
  if (!line) return null;
  const quick = ["Less spicy", "Extra spicy", "No onion", "No garlic", "Jain", "Parcel"];
  return (
    <Modal open title="Kitchen note" subtitle={displayItemName(line.name, line.variantName)} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setLineNotes(lineKey, text);
          onClose();
        }}
      >
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Less spicy" autoFocus />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {quick.map((q) => (
            <button key={q} type="button" className="rounded-full border border-line px-2.5 py-0.5 text-xs text-ink-2 hover:bg-muted" onClick={() => setText((t) => (t ? `${t}, ${q}` : q))}>
              {q}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-ink-3">Printed on the KOT and the bill.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">Save note</Button>
        </div>
      </form>
    </Modal>
  );
}
