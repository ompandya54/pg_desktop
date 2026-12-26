// The 6 Printigo theme presets — exact values from Printigo mobile
// (lib/core/theme/app_theme_presets.dart). Dark mode is a preset (Midnight Dark),
// same as mobile. The choice is saved in SQLite `app_settings` (source of truth,
// travels with backups) and mirrored to localStorage for a flash-free first paint.
import { create } from "zustand";
import { api } from "../services/api";

export type ThemePresetId =
  | "printigo_brand"
  | "artisan_coffee"
  | "emerald_mint"
  | "nordic_slate"
  | "midnight_dark"
  | "royal_burgundy";

export interface ThemePreset {
  id: ThemePresetId;
  name: string;
  shortName: string;
  tagline: string;
  isDark: boolean;
  primary: string;
  primaryDark: string;
  primaryLight: string;
  primaryBorder: string;
  gradient: [string, string];
  canvas: string;
  surface: string;
  muted: string;
  line: string;
  lineSoft: string;
  ink: string;
  ink2: string;
  ink3: string;
  accentHighlight: string;
  previewColors: [string, string, string];
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "printigo_brand", name: "Printigo Red", shortName: "Printigo", tagline: "Signature brand palette", isDark: false,
    primary: "#EA335D", primaryDark: "#BE123C", primaryLight: "#FFF1F2", primaryBorder: "#FECDD3",
    gradient: ["#FE583B", "#EA335D"],
    canvas: "#FFFBFB", surface: "#FFFFFF", muted: "#FFF5F5", line: "#FFE4E6", lineSoft: "#FFF1F2",
    ink: "#1F1215", ink2: "#4C2830", ink3: "#9E717B", accentHighlight: "#FE583B",
    previewColors: ["#FE583B", "#EA335D", "#BE123C"],
  },
  {
    id: "artisan_coffee", name: "Coffee Brown", shortName: "Coffee", tagline: "Mocha roast & latte cream", isDark: false,
    primary: "#542C17", primaryDark: "#2A1208", primaryLight: "#FBF6F0", primaryBorder: "#DECFC0",
    gradient: ["#6F3B1F", "#2A1208"],
    canvas: "#FBF8F4", surface: "#FFFFFF", muted: "#F4EDE4", line: "#E8DFD5", lineSoft: "#F4EDE4",
    ink: "#261912", ink2: "#5A493F", ink3: "#9E8D82", accentHighlight: "#6F3B1F",
    previewColors: ["#6F3B1F", "#2A1208", "#D97706"],
  },
  {
    id: "emerald_mint", name: "Emerald Green", shortName: "Emerald", tagline: "Modern fintech green", isDark: false,
    primary: "#059669", primaryDark: "#047857", primaryLight: "#ECFDF5", primaryBorder: "#A7F3D0",
    gradient: ["#10B981", "#047857"],
    canvas: "#FFFFFF", surface: "#FFFFFF", muted: "#F8FAFC", line: "#E2E8F0", lineSoft: "#F1F5F9",
    ink: "#0F172A", ink2: "#475569", ink3: "#94A3B8", accentHighlight: "#059669",
    previewColors: ["#10B981", "#047857", "#059669"],
  },
  {
    id: "nordic_slate", name: "Classic Light", shortName: "Light", tagline: "Clean monochrome", isDark: false,
    primary: "#1E293B", primaryDark: "#0F172A", primaryLight: "#F1F5F9", primaryBorder: "#CBD5E1",
    gradient: ["#334155", "#0F172A"],
    canvas: "#F8FAFC", surface: "#FFFFFF", muted: "#F1F5F9", line: "#E2E8F0", lineSoft: "#F1F5F9",
    ink: "#020617", ink2: "#475569", ink3: "#94A3B8", accentHighlight: "#1E293B",
    previewColors: ["#334155", "#0F172A", "#0284C7"],
  },
  {
    id: "midnight_dark", name: "Midnight Dark", shortName: "Dark", tagline: "Dark mode glass", isDark: true,
    primary: "#0F172A", primaryDark: "#020617", primaryLight: "#1E293B", primaryBorder: "#334155",
    gradient: ["#1E293B", "#0F172A"],
    canvas: "#0F172A", surface: "#1E293B", muted: "#334155", line: "#334155", lineSoft: "#475569",
    ink: "#F8FAFC", ink2: "#CBD5E1", ink3: "#94A3B8", accentHighlight: "#38BDF8",
    previewColors: ["#0F172A", "#1E293B", "#38BDF8"],
  },
  {
    id: "royal_burgundy", name: "Royal Burgundy", shortName: "Burgundy", tagline: "Burgundy, coffee & champagne gold", isDark: false,
    primary: "#6D1B2E", primaryDark: "#4A0E1C", primaryLight: "#FDF2F4", primaryBorder: "#D9B8BF",
    gradient: ["#7D2036", "#4A0E1C"],
    canvas: "#FAF6F0", surface: "#FFFFFF", muted: "#F2EAE1", line: "#E5D9CE", lineSoft: "#F2EAE1",
    ink: "#2B1B17", ink2: "#5C4338", ink3: "#968075", accentHighlight: "#C9A24D",
    previewColors: ["#6D1B2E", "#542C17", "#C9A24D"],
  },
];

export const DEFAULT_PRESET: ThemePresetId = "printigo_brand";
const STORAGE_KEY = "pg.theme";
export const THEME_SETTING_KEY = "ui.theme_preset";

/** Mobile `AppThemePreset.fromId` (falls back to Printigo Red). */
export function presetById(id: string | null | undefined): ThemePreset {
  return THEME_PRESETS.find((p) => p.id === id) ?? THEME_PRESETS[0];
}

/** Mobile `AppTokens.ctaGradient` in dark mode: vivid sky so CTAs stay visible on dark surfaces. */
const DARK_ACCENT = { fill: "#0284C7", hover: "#0369A1", ink: "#38BDF8", gradTo: "#026BA3" };

/** CSS variables for a preset (also used by the theme preview cards). */
export function presetVars(p: ThemePreset): Record<string, string> {
  const dark = p.isDark;
  return {
    "--brand": p.primary,
    "--accent": dark ? DARK_ACCENT.fill : p.primary,
    "--accent-hover": dark ? DARK_ACCENT.hover : p.primaryDark,
    "--accent-soft": p.primaryLight,
    "--accent-line": p.primaryBorder,
    "--accent-ink": dark ? DARK_ACCENT.ink : p.primary,
    "--highlight": p.accentHighlight,
    "--grad-from": dark ? DARK_ACCENT.fill : p.gradient[0],
    "--grad-to": dark ? DARK_ACCENT.gradTo : p.gradient[1],
    "--hero-from": p.gradient[0],
    "--hero-to": p.gradient[1],
    "--canvas": p.canvas,
    "--surface": p.surface,
    "--muted": p.muted,
    "--line": p.line,
    "--line-soft": p.lineSoft,
    "--ink": p.ink,
    "--ink-2": p.ink2,
    "--ink-3": p.ink3,
  };
}

export function applyTheme(presetId: string | null | undefined) {
  const preset = presetById(presetId);
  const root = document.documentElement;
  root.classList.toggle("dark", preset.isDark);
  for (const [k, v] of Object.entries(presetVars(preset))) root.style.setProperty(k, v);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", preset.isDark ? preset.canvas : preset.primary);
}

function readCached(): ThemePresetId {
  try {
    return presetById(localStorage.getItem(STORAGE_KEY)).id;
  } catch {
    return DEFAULT_PRESET;
  }
}

interface ThemeState {
  preset: ThemePresetId;
  selectorOpen: boolean;
  setPreset: (p: ThemePresetId) => void;
  /** Re-reads the saved preset from SQLite (after login, restore or sync). */
  hydrate: () => Promise<void>;
  openSelector: (open: boolean) => void;
}

export const useThemeStore = create<ThemeState>((set) => ({
  preset: readCached(),
  selectorOpen: false,
  setPreset: (preset) => {
    applyTheme(preset);
    set({ preset });
    try {
      localStorage.setItem(STORAGE_KEY, preset);
    } catch {
      /* storage unavailable: SQLite still keeps it */
    }
    void api.setSetting(THEME_SETTING_KEY, preset).catch(() => {});
  },
  hydrate: async () => {
    const saved = await api.getSetting(THEME_SETTING_KEY).catch(() => null);
    if (!saved) return;
    const id = presetById(saved).id;
    applyTheme(id);
    set({ preset: id });
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      /* ignore */
    }
  },
  openSelector: (selectorOpen) => set({ selectorOpen }),
}));
