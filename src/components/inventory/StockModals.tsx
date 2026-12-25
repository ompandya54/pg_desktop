// Quick stock adjustment + per-product stock movement history (audit trail).
import { useEffect, useState } from "react";
import { api } from "../../services/api";
import { formatDateTime, formatQty } from "../../services/format";
import { stockOf } from "../../stores/useProductStore";
import type { Product, StockMovement } from "../../types";
import { Badge, Button, Field, Input, Modal, NumberInput, Segmented, Select } from "../ui";

const REASONS = [
  { value: "restock", label: "Restock (received)" },
  { value: "return", label: "Customer return" },
  { value: "adjustment", label: "Count correction" },
  { value: "damage", label: "Damaged / expired" },
];

export function StockAdjustModal({ product, onClose, onDone }: { product: Product | null; onClose: () => void; onDone: () => void }) {
  const [variantId, setVariantId] = useState<string | null>(null);
  const [direction, setDirection] = useState<"add" | "remove">("add");
  const [qty, setQty] = useState(1);
  const [reason, setReason] = useState("restock");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!product) return;
    setVariantId(product.variants[0]?.id ?? null);
    setDirection("add");
    setQty(1);
    setReason("restock");
    setNote("");
    setError(null);
  }, [product]);

  if (!product) return null;
  const current = stockOf(product, variantId);
  const delta = direction === "add" ? qty : -qty;

  const submit = async () => {
    setError(null);
    try {
      await api.adjustStock({ productId: product.id, variantId, changeQty: delta, reason, note });
      onDone();
      onClose();
    } catch (e) {
      setError((e as { message?: string }).message ?? "Could not adjust stock");
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Adjust stock — ${product.name}`}
      width="max-w-md"
      footer={
        <>
          {error && <p className="mr-auto text-sm text-red-600">{error}</p>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={qty <= 0} onClick={submit}>Save</Button>
        </>
      }
    >
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {product.variants.length > 0 && (
          <Field label="Variant">
            <Select value={variantId ?? ""} onChange={(e) => setVariantId(e.target.value)}>
              {product.variants.map((v) => <option key={v.id} value={v.id}>{v.name} — {formatQty(v.stockQty)} in stock</option>)}
            </Select>
          </Field>
        )}
        <div className="flex items-end gap-3">
          <Segmented
            value={direction}
            onChange={(d) => {
              setDirection(d);
              setReason(d === "add" ? "restock" : "damage");
            }}
            options={[{ value: "add", label: "Add" }, { value: "remove", label: "Remove" }]}
          />
          <Field label="Quantity" className="w-28">
            <NumberInput autoFocus value={qty} min={0} onChange={setQty} />
          </Field>
          <p className="num pb-2 text-sm text-ink-2">
            {formatQty(current)} → <span className="font-semibold text-ink">{formatQty(current + delta)}</span>
          </p>
        </div>
        <Field label="Reason">
          <Select value={reason} onChange={(e) => setReason(e.target.value)}>
            {REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </Select>
        </Field>
        <Field label="Note">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional, e.g. supplier invoice no." />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

const reasonTone: Record<string, "green" | "red" | "amber" | "blue" | "neutral"> = {
  sale: "blue",
  restock: "green",
  return: "green",
  import: "green",
  adjustment: "amber",
  damage: "red",
};

export function StockHistoryModal({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const [rows, setRows] = useState<StockMovement[] | null>(null);
  useEffect(() => {
    if (!product) return;
    setRows(null);
    api.listStockMovements(product.id).then(setRows).catch(() => setRows([]));
  }, [product]);
  if (!product) return null;
  const variantName = (id: string | null) => (id ? product.variants.find((v) => v.id === id)?.name ?? "removed variant" : null);
  return (
    <Modal open onClose={onClose} title={`Stock history — ${product.name}`} width="max-w-2xl">
      {rows === null ? (
        <p className="py-6 text-center text-sm text-ink-3">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-3">No stock movements yet. Turn on “Track stock” to start the audit trail.</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-ink-2">
            <tr className="border-b border-line">
              <th className="py-1.5 font-medium">When</th>
              <th className="py-1.5 font-medium">Reason</th>
              <th className="py-1.5 text-right font-medium">Change</th>
              <th className="py-1.5 text-right font-medium">Stock</th>
              <th className="py-1.5 pl-4 font-medium">Note</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((m) => (
              <tr key={m.id}>
                <td className="py-1.5 whitespace-nowrap text-ink-2">{formatDateTime(m.createdAt)}</td>
                <td className="py-1.5">
                  <Badge tone={reasonTone[m.reason] ?? "neutral"}>{m.reason}</Badge>
                  {variantName(m.variantId) && <span className="ml-1.5 text-xs text-ink-2">{variantName(m.variantId)}</span>}
                </td>
                <td className={`num py-1.5 text-right font-medium ${m.changeQty < 0 ? "text-red-600" : "text-emerald-600"}`}>
                  {m.changeQty > 0 ? "+" : ""}
                  {formatQty(m.changeQty)}
                </td>
                <td className="num py-1.5 text-right text-ink-2">{formatQty(m.newStock)}</td>
                <td className="max-w-48 truncate py-1.5 pl-4 text-ink-2" title={m.note}>{m.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
