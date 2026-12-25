// Mirrors add_edit_product_screen.dart, desktop layout.
import { useEffect, useRef, useState } from "react";
import { ImagePlus, Plus, Search, Trash2, Upload, Wand2, X } from "lucide-react";
import { api } from "../../services/api";
import { fetchFromOpenFoodFacts } from "../../services/barcodeLookup";
import { notify } from "../../stores/useToastStore";
import type { Product, ProductInput, VariantInput } from "../../types";
import { Button, Field, IconButton, Input, Modal, NumberInput, Toggle, inputClass, cx } from "../ui";

const blank: ProductInput = {
  id: null,
  name: "",
  sku: "",
  barcode: "",
  price: 0,
  costPrice: 0,
  category: "General",
  subCategory: "",
  unit: "item",
  imagePath: "",
  imageBase64: "",
  trackInventory: false,
  stockQty: 0,
  lowStockThreshold: 0,
  isActive: true,
  variants: [],
};

export function toInput(p: Product): ProductInput {
  return {
    id: p.id,
    name: p.name,
    sku: p.sku,
    barcode: p.barcode,
    price: p.price,
    costPrice: p.costPrice,
    category: p.category,
    subCategory: p.subCategory,
    unit: p.unit,
    imagePath: p.imagePath,
    imageBase64: p.imageBase64 ?? "",
    trackInventory: p.trackInventory,
    stockQty: p.stockQty,
    lowStockThreshold: p.lowStockThreshold,
    isActive: p.isActive,
    variants: p.variants.map((v) => ({ id: v.id, name: v.name, sku: v.sku, barcode: v.barcode, price: v.price, costPrice: v.costPrice, stockQty: v.stockQty, lowStockThreshold: v.lowStockThreshold })),
  };
}

export function generateSku(category: string, taken: Set<string>): string {
  const prefix = (category.replace(/[^a-z]/gi, "").slice(0, 3) || "PRD").toUpperCase();
  for (let i = 0; i < 1000; i++) {
    const sku = `${prefix}-${String(Math.floor(1000 + Math.random() * 9000))}`;
    if (!taken.has(sku.toLowerCase())) return sku;
  }
  return `${prefix}-${Date.now() % 100000}`;
}

export function ProductFormModal({
  open,
  product,
  initialBarcode,
  categories,
  takenCodes,
  onSave,
  onClose,
}: {
  open: boolean;
  product: Product | null;
  initialBarcode?: string | null;
  categories: string[];
  takenCodes: Set<string>;
  onSave: (input: ProductInput) => Promise<void>;
  onClose: () => void;
}) {
  const [f, setF] = useState<ProductInput>(blank);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [lookingUpBarcode, setLookingUpBarcode] = useState(false);

  const lookupBarcode = async (rawCode: string, silent = false) => {
    const code = rawCode.trim();
    if (!code) return;
    setLookingUpBarcode(true);
    try {
      const suggestion = await fetchFromOpenFoodFacts(code);
      if (!suggestion) {
        if (!silent) notify.info("No match found online", "You can enter product details manually.");
        return;
      }
      setF((s) => ({
        ...s,
        name: s.name.trim() ? s.name : suggestion.name,
        category:
          !s.category.trim() || s.category === "General"
            ? suggestion.category || s.category
            : s.category,
        unit: !s.unit.trim() || s.unit === "item" ? suggestion.unit : s.unit,
      }));
      if (!silent) notify.success(`Found: ${suggestion.name}`);
    } finally {
      setLookingUpBarcode(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setF(product ? toInput(product) : { ...blank, barcode: initialBarcode ?? "" });
    setError(null);
    setImageUrl(null);
    if (!product && initialBarcode?.trim()) {
      void lookupBarcode(initialBarcode, true);
    }
    if (product?.imagePath) {
      api.readImage(product.imagePath).then(setImageUrl).catch(() => {
        if (product.imageBase64) setImageUrl(product.imageBase64);
      });
    } else if (product?.imageBase64) {
      setImageUrl(product.imageBase64);
    }
  }, [open, product, initialBarcode]);

  const set = <K extends keyof ProductInput>(k: K, v: ProductInput[K]) => setF((s) => ({ ...s, [k]: v }));
  const setVariant = (i: number, patch: Partial<VariantInput>) =>
    setF((s) => ({ ...s, variants: s.variants.map((v, j) => (j === i ? { ...v, ...patch } : v)) }));

  const compressImageFile = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Could not read image file"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Unsupported image format"));
        img.onload = () => {
          const maxDim = 400;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            reject(new Error("Canvas unavailable"));
            return;
          }
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL("image/jpeg", 0.8));
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });

  const handleImageFile = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      notify.error("Please choose an image file (PNG, JPG, WebP).");
      return;
    }
    try {
      const base64 = await compressImageFile(file);
      setF((s) => ({ ...s, imagePath: "", imageBase64: base64 }));
      setImageUrl(base64);
    } catch (e) {
      notify.error(e);
    }
  };

  const removeImage = () => {
    setF((s) => ({ ...s, imagePath: "", imageBase64: "" }));
    setImageUrl(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const submit = async () => {
    if (!f.name.trim()) return setError("Product name is required");
    if (f.variants.some((v) => !v.name.trim())) return setError("Every variant needs a name");
    setSaving(true);
    setError(null);
    try {
      await onSave(f);
      onClose();
    } catch (e) {
      setError((e as { message?: string }).message ?? "Could not save");
    } finally {
      setSaving(false);
    }
  };

  const hasVariants = f.variants.length > 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="max-w-3xl"
      title={product ? `Edit ${product.name}` : "Add product"}
      footer={
        <>
          {error && <p className="mr-auto text-sm text-red-600">{error}</p>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={saving} onClick={submit}>
            {product ? "Save changes" : "Add product"}
          </Button>
        </>
      }
    >
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          {/* Square POS Product Image Upload Card */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void handleImageFile(e.dataTransfer.files?.[0]);
            }}
            className={cx(
              "flex w-44 shrink-0 flex-col items-center rounded-xl border p-2.5 text-center transition-colors",
              dragging ? "border-accent bg-accent-soft/40" : "border-line bg-canvas/50",
            )}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void handleImageFile(e.target.files?.[0])}
            />
            <div className="relative aspect-square w-full overflow-hidden rounded-lg border border-dashed border-line bg-white dark:bg-surface">
              {imageUrl ? (
                <>
                  <img src={imageUrl} alt={f.name || "Product"} className="h-full w-full object-contain p-1" />
                  <button
                    type="button"
                    onClick={removeImage}
                    title="Remove image"
                    className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white hover:bg-red-600"
                  >
                    <X size={13} />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex h-full w-full flex-col items-center justify-center gap-1.5 p-2 text-ink-3 hover:text-accent"
                >
                  <ImagePlus size={24} />
                  <span className="text-[11px] font-medium">Drop or click</span>
                </button>
              )}
            </div>
            <Button
              type="button"
              size="sm"
              className="mt-2 w-full justify-center"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={12} /> {imageUrl ? "Change" : "Upload"}
            </Button>
          </div>

          <div className="grid flex-1 grid-cols-2 content-start gap-3">
            <Field label="Product name *" className="col-span-2">
              <Input autoFocus value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Masala Chai" />
            </Field>
            <Field label="Category">
              <Input list="rp-categories" value={f.category} onChange={(e) => set("category", e.target.value)} />
              <datalist id="rp-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
            </Field>
            <Field label="Sub-category">
              <Input value={f.subCategory} onChange={(e) => set("subCategory", e.target.value)} placeholder="Optional" />
            </Field>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-3">
          <Field label={hasVariants ? "Base price" : "Price *"} hint={hasVariants ? "Variants set their own price" : undefined}>
            <NumberInput value={f.price} min={0} onChange={(v) => set("price", v)} />
          </Field>
          <Field label="Cost price" hint="For profit reports">
            <NumberInput value={f.costPrice} min={0} onChange={(v) => set("costPrice", v)} />
          </Field>
          <Field label="Short Code / SKU">
            <div className="flex gap-1">
              <Input value={f.sku} onChange={(e) => set("sku", e.target.value)} className="font-mono text-xs" placeholder="e.g. 1, 12, MC" />
              <IconButton label="Generate SKU" className="h-9 w-9 shrink-0 border border-line" onClick={() => set("sku", generateSku(f.category, takenCodes))}>
                <Wand2 size={14} />
              </IconButton>
            </div>
          </Field>
          <Field label="Barcode">
            <div className="flex gap-1">
              <Input value={f.barcode} onChange={(e) => set("barcode", e.target.value)} className="font-mono text-xs" placeholder="Scan or type" />
              <IconButton
                label="Lookup barcode online"
                disabled={lookingUpBarcode || !f.barcode.trim()}
                className="h-9 w-9 shrink-0 border border-line"
                onClick={() => void lookupBarcode(f.barcode, false)}
              >
                <Search size={14} className={cx(lookingUpBarcode && "animate-pulse")} />
              </IconButton>
            </div>
          </Field>
          <Field label="Unit">
            <Input value={f.unit} onChange={(e) => set("unit", e.target.value)} placeholder="item, kg, pcs…" />
          </Field>
        </div>

        <div className="rounded-lg border border-line p-3">
          <Toggle checked={f.trackInventory} onChange={(v) => set("trackInventory", v)} label="Track stock" hint="Stock is reduced on every sale and shown on the POS." />
          {f.trackInventory && !hasVariants && (
            <div className="mt-3 grid grid-cols-4 gap-3">
              <Field label={product ? "Stock on hand" : "Opening stock"} hint={product ? "Changes are logged as an adjustment" : undefined}>
                <NumberInput value={f.stockQty} min={0} onChange={(v) => set("stockQty", v)} />
              </Field>
              <Field label="Low-stock alert at">
                <NumberInput value={f.lowStockThreshold} min={0} onChange={(v) => set("lowStockThreshold", v)} />
              </Field>
            </div>
          )}
          <div className="mt-2 border-t border-line pt-2">
            <Toggle checked={f.isActive} onChange={(v) => set("isActive", v)} label="Active" hint="Inactive products are hidden from the POS." />
          </div>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h4 className="text-sm font-semibold">Variants <span className="font-normal text-ink-3">— sizes, portions, colours</span></h4>
            <Button size="sm" onClick={() => setF((s) => ({ ...s, variants: [...s.variants, { name: "", sku: "", barcode: "", price: s.price, costPrice: s.costPrice, stockQty: 0, lowStockThreshold: 0 }] }))}>
              <Plus size={13} /> Add variant
            </Button>
          </div>
          {hasVariants && (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-2">
                  <th className="pb-1 font-medium">Name *</th>
                  <th className="pb-1 font-medium">Price</th>
                  <th className="pb-1 font-medium">Cost</th>
                  <th className="pb-1 font-medium">SKU</th>
                  <th className="pb-1 font-medium">Barcode</th>
                  {f.trackInventory && <th className="pb-1 font-medium">Stock</th>}
                  {f.trackInventory && <th className="pb-1 font-medium">Low at</th>}
                  <th />
                </tr>
              </thead>
              <tbody>
                {f.variants.map((v, i) => (
                  <tr key={v.id ?? `new-${i}`}>
                    <td className="py-0.5 pr-1"><input className={cx(inputClass, "h-8")} value={v.name} onChange={(e) => setVariant(i, { name: e.target.value })} placeholder="Large" /></td>
                    <td className="py-0.5 pr-1 w-24"><NumberInput className="h-8" value={v.price} min={0} onChange={(x) => setVariant(i, { price: x })} /></td>
                    <td className="py-0.5 pr-1 w-24"><NumberInput className="h-8" value={v.costPrice} min={0} onChange={(x) => setVariant(i, { costPrice: x })} /></td>
                    <td className="py-0.5 pr-1 w-28"><input className={cx(inputClass, "h-8 font-mono text-xs")} value={v.sku} onChange={(e) => setVariant(i, { sku: e.target.value })} /></td>
                    <td className="py-0.5 pr-1 w-32"><input className={cx(inputClass, "h-8 font-mono text-xs")} value={v.barcode} onChange={(e) => setVariant(i, { barcode: e.target.value })} /></td>
                    {f.trackInventory && <td className="py-0.5 pr-1 w-20"><NumberInput className="h-8" value={v.stockQty} min={0} onChange={(x) => setVariant(i, { stockQty: x })} /></td>}
                    {f.trackInventory && <td className="py-0.5 pr-1 w-20"><NumberInput className="h-8" value={v.lowStockThreshold} min={0} onChange={(x) => setVariant(i, { lowStockThreshold: x })} /></td>}
                    <td className="w-8">
                      <IconButton label="Remove variant" onClick={() => setF((s) => ({ ...s, variants: s.variants.filter((_, j) => j !== i) }))}>
                        <Trash2 size={14} />
                      </IconButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
