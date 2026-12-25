export interface BarcodeProductSuggestion {
  name: string;
  brand: string;
  category: string;
  unit: string;
}

function extractCategory(raw: string): string {
  if (!raw.trim()) return "";
  const first = raw.split(",")[0].trim();
  const colonIdx = first.indexOf(":");
  return (colonIdx >= 0 ? first.slice(colonIdx + 1) : first).trim();
}

function inferUnit(quantity: string): string {
  const q = quantity.toLowerCase();
  if (q.includes("kg")) return "kg";
  if (q.includes("ml")) return "ml";
  if (q.includes("l")) return "L";
  if (q.includes("g")) return "g";
  if (q.includes("pack")) return "pack";
  return "item";
}

export function parseOpenFoodFactsResponse(json: unknown): BarcodeProductSuggestion | null {
  if (!json || typeof json !== "object") return null;
  const map = json as Record<string, unknown>;
  if (map.status !== 1) return null;
  const product = map.product;
  if (!product || typeof product !== "object") return null;
  const p = product as Record<string, unknown>;

  const rawName = String(p.product_name ?? p.product_name_en ?? p.generic_name ?? "").trim();
  if (!rawName) return null;

  const rawBrand = String(p.brands ?? "").split(",")[0].trim();
  const rawCategory = extractCategory(String(p.categories ?? ""));
  const unit = inferUnit(String(p.quantity ?? ""));

  return {
    name: rawName,
    brand: rawBrand,
    category: rawCategory,
    unit,
  };
}

/**
 * Queries Open Food Facts (free, no API key) for packaged product info.
 * Returns null when offline, timed out, or product is not found.
 */
export async function fetchFromOpenFoodFacts(
  rawBarcode: string,
  timeoutMs = 3000,
): Promise<BarcodeProductSuggestion | null> {
  const barcode = rawBarcode.trim();
  if (!barcode) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`https://world.openfoodfacts.org/api/v0/product/${encodeURIComponent(barcode)}.json`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    return parseOpenFoodFactsResponse(data);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
