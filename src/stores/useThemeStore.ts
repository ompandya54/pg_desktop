// Mirrors theme_provider.dart & app_theme_presets.dart: light / dark / system + color presets.
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ThemeMode = "light" | "dark" | "system";
export type ThemePresetId = "cobalt" | "indigo" | "emerald" | "rose" | "amber" | "violet" | "teal";

export interface ThemePreset {
  id: ThemePresetId;
  label: string;
  accent: string;
  hover: string;
  softLight: string;
  softDark: string;
}

export const THEME_PRESETS: ThemePreset[] = [
  { id: "cobalt", label: "Classic Blue", accent: "#1976d2", hover: "#1565c0", softLight: "#e3f2fd", softDark: "#1e3a5f" },
  { id: "indigo", label: "Royal Indigo", accent: "#4f46e5", hover: "#4338ca", softLight: "#eef2ff", softDark: "#26235c" },
  { id: "emerald", label: "Fresh Emerald", accent: "#059669", hover: "#047857", softLight: "#d1fae5", softDark: "#113d2f" },
  { id: "teal", label: "Ocean Teal", accent: "#0d9488", hover: "#0f766e", softLight: "#ccfbf1", softDark: "#123e3a" },
  { id: "violet", label: "Deep Violet", accent: "#7c3aed", hover: "#6d28d9", softLight: "#ede9fe", softDark: "#311e59" },
  { id: "rose", label: "Crimson Rose", accent: "#e11d48", hover: "#be123c", softLight: "#ffe4e6", softDark: "#4c1626" },
  { id: "amber", label: "Warm Amber", accent: "#d97706", hover: "#b45309", softLight: "#fef3c7", softDark: "#472e11" },
];

interface ThemeState {
  mode: ThemeMode;
  preset: ThemePresetId;
  setMode: (m: ThemeMode) => void;
  setPreset: (p: ThemePresetId) => void;
}

const media = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)") : null;

export function applyTheme(mode: ThemeMode, presetId: ThemePresetId = "cobalt") {
  const dark = mode === "dark" || (mode === "system" && !!media?.matches);
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  const preset = THEME_PRESETS.find((p) => p.id === presetId) ?? THEME_PRESETS[0];
  const soft = dark ? preset.softDark : preset.softLight;
  root.style.setProperty("--accent", preset.accent);
  root.style.setProperty("--accent-hover", preset.hover);
  root.style.setProperty("--accent-soft", soft);
  root.style.setProperty("--color-accent", preset.accent);
  root.style.setProperty("--color-accent-hover", preset.hover);
  root.style.setProperty("--color-accent-soft", soft);
}

export const useThemeStore = create<ThemeState>()(
  persist(
    (set, get) => ({
      mode: "system",
      preset: "cobalt",
      setMode: (mode) => {
        applyTheme(mode, get().preset);
        set({ mode });
      },
      setPreset: (preset) => {
        applyTheme(get().mode, preset);
        set({ preset });
      },
    }),
    {
      name: "rp.theme",
      onRehydrateStorage: () => (state) => {
        if (state) applyTheme(state.mode, state.preset);
      },
    },
  ),
);

media?.addEventListener("change", () => {
  const s = useThemeStore.getState();
  applyTheme(s.mode, s.preset);
});
