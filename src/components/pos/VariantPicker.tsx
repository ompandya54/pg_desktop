// Mirrors product_variant_picker_sheet.dart. Number keys 1–9 pick directly.
import { useEffect } from "react";
import { formatMoneyCompact } from "../../services/format";
import { stockLevel } from "../../stores/useProductStore";
import type { Product } from "../../types";
import { Badge, Kbd, Modal } from "../ui";

export function VariantPicker({ product, currency, onPick, onClose }: { product: Product | null; currency: string; onPick: (variantId: string) => void; onClose: () => void }) {
  useEffect(() => {
    if (!product) return;
    const onKey = (e: KeyboardEvent) => {
      const n = Number(e.key);
      if (n >= 1 && n <= 9 && product.variants[n - 1]) {
        e.preventDefault();
        onPick(product.variants[n - 1].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [product, onPick]);

  return (
    <Modal open={!!product} onClose={onClose} title={product ? `Choose ${product.name}` : ""} width="max-w-md">
      <div className="space-y-1.5">
        {product?.variants.map((v, i) => {
          const level = stockLevel(product, v.id);
          return (
            <button
              key={v.id}
              autoFocus={i === 0}
              onClick={() => onPick(v.id)}
              className="flex w-full items-center gap-3 rounded-md border border-line px-3 py-2.5 text-left hover:border-accent hover:bg-accent-soft focus:border-accent focus:bg-accent-soft focus:outline-none"
            >
              {i < 9 && <Kbd>{i + 1}</Kbd>}
              <span className="flex-1 text-sm font-medium">{v.name}</span>
              {level === "out" && <Badge tone="red">Out</Badge>}
              {level === "low" && <Badge tone="amber">{v.stockQty} left</Badge>}
              {level === "ok" && <Badge tone="green">{v.stockQty}</Badge>}
              <span className="num w-20 text-right text-sm font-semibold">{formatMoneyCompact(v.price, currency)}</span>
            </button>
          );
        })}
      </div>
    </Modal>
  );
}
