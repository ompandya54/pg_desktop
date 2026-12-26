// Port of mobile lib/core/constants/region_presets.dart.
import type { ShopProfile } from "../types";

export interface RegionPreset {
  id: string;
  countryCode: string;
  label: string;
  currencyCode: string;
  currencySymbol: string;
  printerCurrencySymbol: string;
  dialCode: string;
  taxLabel: string;
  taxIdLabel: string;
  splitGstCgstSgst: boolean;
  supportsUpi: boolean;
  useLocalTimezone: boolean;
  /** Intl locale for number formatting (desktop addition). */
  locale: string;
}

type Row = [id: string, cc: string, label: string, cur: string, sym: string, printerSym: string, dial: string, tax: string, taxId: string, locale: string];

const mk = ([id, cc, label, cur, sym, printerSym, dial, tax, taxId, locale]: Row, extra: Partial<RegionPreset> = {}): RegionPreset => ({
  id, countryCode: cc, label, currencyCode: cur, currencySymbol: sym, printerCurrencySymbol: printerSym, dialCode: dial,
  taxLabel: tax, taxIdLabel: taxId, splitGstCgstSgst: false, supportsUpi: false, useLocalTimezone: true, locale, ...extra,
});

export const INDIA = mk(["india", "IN", "India (₹ • IST • GST)", "INR", "₹", "Rs.", "91", "GST", "GSTIN", "en-IN"], { splitGstCgstSgst: true, supportsUpi: true, useLocalTimezone: false });
export const UAE = mk(["uae", "AE", "UAE (AED • VAT)", "AED", "AED ", "AED ", "971", "VAT", "TRN", "en-AE"]);
export const USA = mk(["usa", "US", "USA ($ • Sales Tax)", "USD", "$", "$", "1", "Sales Tax", "Tax ID", "en-US"]);
export const UK = mk(["uk", "GB", "UK (£ • VAT)", "GBP", "£", "GBP ", "44", "VAT", "VAT No.", "en-GB"]);
export const EUROPE = mk(["europe", "EU", "Europe (€ • VAT)", "EUR", "€", "EUR ", "49", "VAT", "VAT ID", "en-IE"]);

/** The five shown first, like mobile. */
export const MAIN_PRESETS: RegionPreset[] = [INDIA, UAE, USA, UK, EUROPE];

const COUNTRY_ROWS: Row[] = [
  ["sa", "SA", "Saudi Arabia (SAR • VAT)", "SAR", "SAR ", "SAR ", "966", "VAT", "VAT No.", "en-SA"],
  ["qa", "QA", "Qatar (QAR • Tax)", "QAR", "QAR ", "QAR ", "974", "Tax", "Tax ID", "en-QA"],
  ["kw", "KW", "Kuwait (KWD • Tax)", "KWD", "KWD ", "KWD ", "965", "Tax", "Tax ID", "en-KW"],
  ["om", "OM", "Oman (OMR • VAT)", "OMR", "OMR ", "OMR ", "968", "VAT", "VATIN", "en-OM"],
  ["bh", "BH", "Bahrain (BHD • VAT)", "BHD", "BHD ", "BHD ", "973", "VAT", "VAT No.", "en-BH"],
  ["za", "ZA", "South Africa (R • VAT)", "ZAR", "R ", "R ", "27", "VAT", "VAT No.", "en-ZA"],
  ["ng", "NG", "Nigeria (₦ • VAT)", "NGN", "₦", "NGN ", "234", "VAT", "TIN", "en-NG"],
  ["ke", "KE", "Kenya (KSh • VAT)", "KES", "KSh ", "KSh ", "254", "VAT", "KRA PIN", "en-KE"],
  ["eg", "EG", "Egypt (EGP • VAT)", "EGP", "EGP ", "EGP ", "20", "VAT", "Tax ID", "en-EG"],
  ["bd", "BD", "Bangladesh (৳ • VAT)", "BDT", "৳", "BDT ", "880", "VAT", "BIN", "en-BD"],
  ["pk", "PK", "Pakistan (Rs • GST)", "PKR", "Rs ", "PKR ", "92", "GST", "NTN", "en-PK"],
  ["lk", "LK", "Sri Lanka (Rs • VAT)", "LKR", "Rs ", "LKR ", "94", "VAT", "TIN", "en-LK"],
  ["np", "NP", "Nepal (Rs • VAT)", "NPR", "Rs ", "NPR ", "977", "VAT", "PAN", "en-NP"],
  ["my", "MY", "Malaysia (RM • SST)", "MYR", "RM ", "RM ", "60", "SST", "SST No.", "en-MY"],
  ["sg", "SG", "Singapore (S$ • GST)", "SGD", "S$", "SGD ", "65", "GST", "GST Reg No.", "en-SG"],
  ["id", "ID", "Indonesia (Rp • PPN)", "IDR", "Rp ", "Rp ", "62", "PPN", "NPWP", "id-ID"],
  ["ph", "PH", "Philippines (₱ • VAT)", "PHP", "₱", "PHP ", "63", "VAT", "TIN", "en-PH"],
  ["th", "TH", "Thailand (฿ • VAT)", "THB", "฿", "THB ", "66", "VAT", "Tax ID", "th-TH"],
  ["vn", "VN", "Vietnam (₫ • VAT)", "VND", "₫", "VND ", "84", "VAT", "Tax ID", "vi-VN"],
  ["cn", "CN", "China (¥ • VAT)", "CNY", "¥", "RMB ", "86", "VAT", "Tax ID", "zh-CN"],
  ["jp", "JP", "Japan (¥ • Tax)", "JPY", "¥", "JPY ", "81", "Tax", "Tax ID", "ja-JP"],
  ["kr", "KR", "South Korea (₩ • VAT)", "KRW", "₩", "KRW ", "82", "VAT", "BRN", "ko-KR"],
  ["ca", "CA", "Canada (CA$ • GST/HST)", "CAD", "CA$", "CAD ", "1", "GST/HST", "BN", "en-CA"],
  ["au", "AU", "Australia (A$ • GST)", "AUD", "A$", "AUD ", "61", "GST", "ABN", "en-AU"],
  ["nz", "NZ", "New Zealand (NZ$ • GST)", "NZD", "NZ$", "NZD ", "64", "GST", "IRD", "en-NZ"],
  ["br", "BR", "Brazil (R$ • Tax)", "BRL", "R$", "BRL ", "55", "Tax", "CNPJ", "pt-BR"],
  ["mx", "MX", "Mexico (MX$ • IVA)", "MXN", "MX$", "MXN ", "52", "IVA", "RFC", "es-MX"],
  ["ch", "CH", "Switzerland (CHF • VAT)", "CHF", "CHF ", "CHF ", "41", "VAT", "UID", "de-CH"],
  ["tr", "TR", "Turkey (₺ • KDV)", "TRY", "₺", "TRY ", "90", "KDV", "VKN", "tr-TR"],
];

const BY_COUNTRY: Record<string, RegionPreset> = {
  IN: INDIA, AE: UAE, US: USA, GB: UK, EU: EUROPE,
  ...Object.fromEntries(COUNTRY_ROWS.map((r) => [r[1], mk(r)])),
};

const EURO_ZONE = new Set(["EU", "DE", "FR", "IT", "ES", "NL", "BE", "AT", "PT", "IE", "FI", "GR", "SK", "SI", "EE", "LV", "LT", "LU", "MT", "CY", "HR"]);

export function presetForCountry(countryCode: string | null | undefined): RegionPreset {
  const cc = (countryCode || "").trim().toUpperCase();
  if (BY_COUNTRY[cc]) return BY_COUNTRY[cc];
  if (EURO_ZONE.has(cc)) return { ...EUROPE, countryCode: cc, label: `${cc} (€ • VAT)` };
  return mk(["global", cc || "US", `${cc || "Global"} ($ • Tax)`, "USD", "$", "$", "", "Tax", "Tax ID", "en-US"]);
}

export const ALL_PRESETS: RegionPreset[] = [...MAIN_PRESETS, ...COUNTRY_ROWS.map((r) => BY_COUNTRY[r[1]])];

export function presetById(id: string): RegionPreset | undefined {
  return ALL_PRESETS.find((p) => p.id === id);
}

/** The shop fields a preset controls. */
export function applyPreset(p: RegionPreset): Partial<ShopProfile> {
  return {
    countryCode: p.countryCode,
    currencyCode: p.currencyCode,
    currencySymbol: p.currencySymbol.trim() === p.currencySymbol ? p.currencySymbol : p.currencySymbol.trimEnd(),
    printerCurrencySymbol: p.printerCurrencySymbol,
    dialCode: p.dialCode,
    taxLabel: p.taxLabel,
    taxIdLabel: p.taxIdLabel,
    splitGstCgstSgst: p.splitGstCgstSgst,
    useLocalTimezone: p.useLocalTimezone,
    locale: p.locale,
  };
}
