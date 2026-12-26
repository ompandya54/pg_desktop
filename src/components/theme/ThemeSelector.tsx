// Desktop version of mobile's theme_selector_sheet.dart: a live mini-preview of
// each preset (canvas, card, gradient CTA, accent chip) — click to apply instantly.
import { Check, Palette } from "lucide-react";
import type { CSSProperties } from "react";
import { cx, Modal } from "../ui";
import { presetVars, THEME_PRESETS, useThemeStore, type ThemePreset } from "../../stores/useThemeStore";

function PresetPreview({ preset, selected, onPick }: { preset: ThemePreset; selected: boolean; onPick: () => void }) {
  const vars = presetVars(preset) as CSSProperties;
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={selected}
      aria-label={`${preset.name} theme`}
      className={cx(
        "group rounded-2xl border p-2 text-left transition-[transform,box-shadow,border-color] duration-[220ms] ease-premium hover:-translate-y-0.5 hover:shadow-raised",
        selected ? "border-accent-ink ring-[3px] ring-accent/20" : "border-line",
      )}
    >
      <div style={vars} className="overflow-hidden rounded-xl border border-black/5">
        <div className="space-y-2 p-2.5" style={{ background: "var(--canvas)" }}>
          <div className="flex items-center gap-1.5">
            <span className="h-2 w-10 rounded-full" style={{ background: "var(--ink)", opacity: 0.85 }} />
            <span className="ml-auto h-2 w-5 rounded-full" style={{ background: "var(--accent-soft)" }} />
          </div>
          <div className="rounded-lg border p-2" style={{ background: "var(--surface)", borderColor: "var(--line)" }}>
            <span className="block h-1.5 w-14 rounded-full" style={{ background: "var(--ink-2)", opacity: 0.6 }} />
            <span className="mt-1 block h-1.5 w-9 rounded-full" style={{ background: "var(--ink-3)", opacity: 0.5 }} />
            <span className="mt-2 block h-3 w-12 rounded-md" style={{ background: "var(--accent-soft)", border: "1px solid var(--accent-line)" }} />
          </div>
          <div
            className="flex h-6 items-center justify-center rounded-md text-[9px] font-bold text-white"
            style={{ backgroundImage: "linear-gradient(135deg, var(--grad-from), var(--grad-to))" }}
          >
            Charge
          </div>
        </div>
      </div>
      <div className="mt-2 flex items-center gap-2 px-1">
        <div className="flex -space-x-1">
          {preset.previewColors.map((c) => (
            <span key={c} className="h-3.5 w-3.5 rounded-full border-2 border-surface" style={{ background: c }} />
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-bold text-ink">{preset.name}</p>
          <p className="truncate text-[11px] text-ink-3">{preset.tagline}</p>
        </div>
        {selected && (
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent text-white">
            <Check size={12} strokeWidth={3} />
          </span>
        )}
      </div>
    </button>
  );
}

/** Inline grid (Settings → Theme). */
export function ThemeGrid() {
  const preset = useThemeStore((s) => s.preset);
  const setPreset = useThemeStore((s) => s.setPreset);
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
      {THEME_PRESETS.map((p) => (
        <PresetPreview key={p.id} preset={p} selected={preset === p.id} onPick={() => setPreset(p.id)} />
      ))}
    </div>
  );
}

/** Modal (opened from the sidebar / command shortcuts). */
export function ThemeSelectorModal() {
  const open = useThemeStore((s) => s.selectorOpen);
  const close = useThemeStore((s) => s.openSelector);
  return (
    <Modal open={open} onClose={() => close(false)} title="Choose theme" subtitle="Same 6 palettes as Printigo mobile" icon={Palette} width="max-w-2xl">
      <ThemeGrid />
    </Modal>
  );
}
