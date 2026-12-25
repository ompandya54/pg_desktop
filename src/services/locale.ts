export interface DetectedLocaleDefaults {
  countryCode: string;
  currencyCode: string;
  currencySymbol: string;
  locale: string;
  taxLabel: string;
}

const COUNTRY_DEFAULTS: Record<string, Omit<DetectedLocaleDefaults, "countryCode">> = {
  IN: { currencyCode: "INR", currencySymbol: "₹", locale: "en-IN", taxLabel: "GST" },
  US: { currencyCode: "USD", currencySymbol: "$", locale: "en-US", taxLabel: "Sales Tax" },
  GB: { currencyCode: "GBP", currencySymbol: "£", locale: "en-GB", taxLabel: "VAT" },
  AE: { currencyCode: "AED", currencySymbol: "د.إ", locale: "en-AE", taxLabel: "VAT" },
  SA: { currencyCode: "SAR", currencySymbol: "﷼", locale: "en-SA", taxLabel: "VAT" },
  SG: { currencyCode: "SGD", currencySymbol: "S$", locale: "en-SG", taxLabel: "GST" },
  AU: { currencyCode: "AUD", currencySymbol: "A$", locale: "en-AU", taxLabel: "GST" },
  CA: { currencyCode: "CAD", currencySymbol: "C$", locale: "en-CA", taxLabel: "GST/HST" },
  DE: { currencyCode: "EUR", currencySymbol: "€", locale: "de-DE", taxLabel: "VAT" },
  FR: { currencyCode: "EUR", currencySymbol: "€", locale: "fr-FR", taxLabel: "VAT" },
};

export function detectCountryCode(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    if (tz === "Asia/Kolkata" || tz === "Asia/Calcutta") return "IN";
    if (tz.startsWith("America/")) return "US";
    if (tz === "Europe/London") return "GB";
    if (tz === "Asia/Dubai") return "AE";
    if (tz === "Asia/Riyadh") return "SA";
    if (tz === "Asia/Singapore") return "SG";

    const lang = navigator.language || "en-US";
    const parts = lang.split(/[-_]/);
    if (parts.length >= 2 && parts[1].length === 2) {
      return parts[1].toUpperCase();
    }
  } catch {
    // ignore
  }
  return "US";
}

export function detectLocaleDefaults(): DetectedLocaleDefaults {
  const countryCode = detectCountryCode();
  const base = COUNTRY_DEFAULTS[countryCode] ?? {
    currencyCode: "USD",
    currencySymbol: "$",
    locale: navigator.language || "en-US",
    taxLabel: "Tax",
  };
  return { countryCode, ...base };
}

export function isIndiaRegion(): boolean {
  return detectCountryCode() === "IN";
}

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /mac/i.test(navigator.platform || navigator.userAgent);
}
