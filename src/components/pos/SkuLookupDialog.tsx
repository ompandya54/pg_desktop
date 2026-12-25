// Mirrors sku_lookup_dialog.dart: find by SKU / barcode / name, keyboard only.
import { useMemo, useState } from "react";
import { formatMoneyCompact } from "../../services/format";
import type { Product } from "../../types";
import { cx, Input, Kbd, Modal } from "../ui";

interface Hit {
  product: Product;
  variantId: string | null;
  label: string;
  code: string;
  price: number;
}

export function buildHits(products: Product[], q: string, limit = 50): Hit[] {
  const query = q.trim().toLowerCase();
  if (!query) return [];
  const hits: Hit[] = [];
  for (const p of products) {
    if (!p.isActive) continue;
    const nameMatch = p.name.toLowerCase().includes(query);
    if (p.variants.length) {
      for (const v of p.variants) {
        const codeMatch = v.sku.toLowerCase().includes(query) || v.barcode.includes(query);
        if (nameMatch || codeMatch || v.name.toLowerCase().includes(query) || p.sku.toLowerCase().includes(query)) {
          hits.push({ product: p, variantId: v.id, label: `${p.name} (${v.name})`, code: v.sku || v.barcode || p.sku, price: v.price });
        }
      }
    } else if (nameMatch || p.sku.toLowerCase().includes(query) || p.barcode.includes(query)) {
      hits.push({ product: p, variantId: null, label: p.name, code: p.sku || p.barcode, price: p.price });
    }
    if (hits.length >= limit) break;
  }
  // Exact code matches first.
  return hits.sort((a, b) => Number(b.code.toLowerCase() === query) - Number(a.code.toLowerCase() === query));
}

export function SkuLookupDialog({ open, products, currency, onPick, onClose }: { open: boolean; products: Product[]; currency: string; onPick: (p: Product, variantId: string | null) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const hits = useMemo(() => buildHits(products, q), [products, q]);

  const pick = (h: Hit | undefined) => {
    if (!h) return;
    onPick(h.product, h.variantId);
    setQ("");
    onClose();
  };

  return (
    <Modal open={open} onClose={() => { setQ(""); onClose(); }} title="SKU / barcode lookup" width="max-w-xl">
      <Input
        autoFocus
        value={q}
        placeholder="Type SKU, barcode or name…"
        onChange={(e) => {
          setQ(e.target.value);
          setSel(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, hits.length - 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
          if (e.key === "Enter") { e.preventDefault(); pick(hits[sel]); }
        }}
      />
      <div className="mt-3 max-h-80 overflow-y-auto">
        {q && hits.length === 0 && <p className="py-6 text-center text-sm text-ink-3">No matching product</p>}
        {hits.map((h, i) => (
          <button
            key={`${h.product.id}:${h.variantId}`}
            onMouseEnter={() => setSel(i)}
            onClick={() => pick(h)}
            className={cx("flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm", i === sel ? "bg-accent-soft" : "hover:bg-muted")}
          >
            <span className="w-28 shrink-0 truncate font-mono text-xs text-ink-2">{h.code || "—"}</span>
            <span className="flex-1 truncate">{h.label}</span>
            <span className="num font-medium">{formatMoneyCompact(h.price, currency)}</span>
          </button>
        ))}
      </div>
      <p className="mt-3 flex gap-3 text-xs text-ink-3">
        <span><Kbd>↑</Kbd> <Kbd>↓</Kbd> move</span>
        <span><Kbd>Enter</Kbd> add</span>
        <span><Kbd>Esc</Kbd> close</span>
      </p>
    </Modal>
  );
}
