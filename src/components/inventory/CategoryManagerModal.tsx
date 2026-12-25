import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api } from "../../services/api";
import { useProductStore } from "../../stores/useProductStore";
import { notify } from "../../stores/useToastStore";
import type { CategoryRecord } from "../../types";
import { Button, Input, Modal } from "../ui";

const COLORS = ["#1976d2", "#059669", "#4f46e5", "#0d9488", "#d97706", "#e11d48", "#7c3aed"];

export function CategoryManagerModal({
  open,
  onClose,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [items, setItems] = useState<CategoryRecord[]>([]);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState(COLORS[0]);
  const [subInputs, setSubInputs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      let records = await api.listCategoryRecords();
      const existingNames = new Set(records.map((r) => r.name.trim().toLowerCase()));
      const productCats = Array.from(
        new Set(
          useProductStore
            .getState()
            .products.map((p) => p.category.trim())
            .filter(Boolean),
        ),
      );
      let seeded = false;
      for (let i = 0; i < productCats.length; i++) {
        const name = productCats[i];
        if (!existingNames.has(name.toLowerCase())) {
          await api.upsertCategory({
            name,
            colorHex: COLORS[(records.length + i) % COLORS.length],
            sortOrder: records.length + i,
          });
          existingNames.add(name.toLowerCase());
          seeded = true;
        }
      }
      if (seeded) {
        records = await api.listCategoryRecords();
      }
      setItems(records);
    } catch (e) {
      notify.error(e);
    }
  };

  useEffect(() => {
    if (open) void load();
  }, [open]);

  const addCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || busy) return;
    setBusy(true);
    try {
      await api.upsertCategory({ name: newName.trim(), colorHex: newColor, sortOrder: items.length });
      setNewName("");
      await load();
      onChanged();
    } catch (err) {
      notify.error(err);
    } finally {
      setBusy(false);
    }
  };

  const removeCategory = async (id: string) => {
    try {
      await api.deleteCategory(id);
      await load();
      onChanged();
    } catch (err) {
      notify.error(err);
    }
  };

  const addSub = async (categoryId: string) => {
    const name = (subInputs[categoryId] || "").trim();
    if (!name) return;
    try {
      await api.upsertSubcategory({ categoryId, name });
      setSubInputs((s) => ({ ...s, [categoryId]: "" }));
      await load();
      onChanged();
    } catch (err) {
      notify.error(err);
    }
  };

  const removeSub = async (id: string) => {
    try {
      await api.deleteSubcategory(id);
      await load();
      onChanged();
    } catch (err) {
      notify.error(err);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Manage categories & subcategories" width="max-w-xl">
      <div className="space-y-4">
        <form onSubmit={addCategory} className="flex flex-wrap items-center gap-2">
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New category name (e.g. Beverages)"
            className="min-w-48 flex-1"
          />
          <div className="flex items-center gap-1">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setNewColor(c)}
                className="h-5 w-5 rounded-full border-2 transition-transform"
                style={{
                  backgroundColor: c,
                  borderColor: newColor === c ? "var(--ink)" : "transparent",
                  transform: newColor === c ? "scale(1.15)" : undefined,
                }}
              />
            ))}
          </div>
          <Button type="submit" variant="primary" size="sm" disabled={busy || !newName.trim()}>
            <Plus size={14} /> Add
          </Button>
        </form>

        {items.length === 0 ? (
          <p className="py-6 text-center text-xs text-ink-3">
            No custom categories yet. Add one above to organize products and subcategories.
          </p>
        ) : (
          <div className="max-h-80 space-y-2.5 overflow-y-auto pr-1">
            {items.map((cat) => (
              <div key={cat.id} className="rounded-lg border border-line bg-canvas/50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full" style={{ backgroundColor: cat.colorHex }} />
                    <span className="text-sm font-semibold text-ink">{cat.name}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void removeCategory(cat.id)}
                    className="rounded p-1 text-ink-3 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                    title="Delete category"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>

                {cat.subcategories.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {cat.subcategories.map((sub) => (
                      <span
                        key={sub.id}
                        className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs text-ink-2"
                      >
                        {sub.name}
                        <button
                          type="button"
                          onClick={() => void removeSub(sub.id)}
                          className="text-ink-3 hover:text-red-600"
                          title="Remove subcategory"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <div className="mt-2.5 flex items-center gap-2">
                  <Input
                    value={subInputs[cat.id] || ""}
                    onChange={(e) => setSubInputs((s) => ({ ...s, [cat.id]: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void addSub(cat.id);
                      }
                    }}
                    placeholder="Add subcategory..."
                    className="h-7 flex-1 text-xs"
                  />
                  <Button type="button" size="sm" onClick={() => void addSub(cat.id)}>
                    Add sub
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
