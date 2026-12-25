import { describe, expect, it } from "vitest";
import { parseOpenFoodFactsResponse } from "./barcodeLookup";

describe("parseOpenFoodFactsResponse", () => {
  it("extracts name, brand, category, and inferred unit", () => {
    const res = parseOpenFoodFactsResponse({
      status: 1,
      product: {
        product_name: "Amul Butter",
        brands: "Amul, GCMMF",
        categories: "en:dairies, en:butters",
        quantity: "500 g",
      },
    });
    expect(res).toEqual({
      name: "Amul Butter",
      brand: "Amul",
      category: "dairies",
      unit: "g",
    });
  });

  it("returns null when status is not 1 or product_name is empty", () => {
    expect(parseOpenFoodFactsResponse({ status: 0 })).toBeNull();
    expect(parseOpenFoodFactsResponse({ status: 1, product: { product_name: "  " } })).toBeNull();
  });
});
