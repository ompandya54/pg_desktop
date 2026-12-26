// UI primitives — the desktop counterpart of Printigo mobile's `lib/widgets/premium/`.
// Clean, minimal, premium: hairline borders, soft resting shadows, brand gradient
// reserved for the main action, 120/220/320 ms ease-out motion.
import {
  useEffect,
  useRef,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
  type RefObject,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2, X, XCircle, type LucideIcon } from "lucide-react";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export { cx };

/* ───────────────────────────── Buttons ───────────────────────────── */

type Variant = "primary" | "brand" | "secondary" | "soft" | "ghost" | "danger" | "destructive";
const variants: Record<Variant, string> = {
  // Brand gradient + soft glow (mobile PremiumButton). Use for the screen's main action.
  primary:
    "bg-brand-gradient text-white border border-transparent shadow-glow hover:brightness-[1.06] active:brightness-95",
  brand:
    "bg-brand-gradient text-white border border-transparent shadow-glow hover:brightness-[1.06] active:brightness-95",
  secondary: "bg-surface text-ink border border-line hover:bg-muted",
  soft: "bg-accent-soft text-accent-ink border border-accent-line/70 hover:border-accent-line",
  ghost: "text-ink-2 hover:bg-muted hover:text-ink border border-transparent",
  danger: "bg-surface text-red-600 border border-line hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40",
  destructive: "bg-red-600 text-white border border-transparent hover:bg-red-700 shadow-[0_8px_18px_-8px_rgb(220_38_38/0.6)]",
};

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  icon: Icon,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: "sm" | "md" | "lg" | "xl";
  loading?: boolean;
  icon?: LucideIcon;
}) {
  const iconSize = size === "sm" ? 13 : size === "xl" ? 18 : 15;
  return (
    <button
      type="button"
      disabled={disabled || loading}
      className={cx(
        "inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-semibold transition-[background-color,border-color,filter,transform,box-shadow] duration-[120ms] ease-premium active:scale-[0.985] disabled:pointer-events-none disabled:opacity-50 disabled:shadow-none",
        size === "sm" && "h-7 px-2.5 text-xs",
        size === "md" && "h-9 px-3.5 text-[13px]",
        size === "lg" && "h-11 rounded-lg px-5 text-sm",
        size === "xl" && "h-12 rounded-xl px-6 text-[15px] font-bold",
        variants[variant],
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 size={iconSize} className="animate-spin" /> : Icon ? <Icon size={iconSize} className="shrink-0" /> : null}
      {children}
    </button>
  );
}

/** Mobile `PremiumButton`: full-width gradient CTA with glow. */
export function PremiumButton(props: Parameters<typeof Button>[0]) {
  return <Button variant="brand" size="xl" {...props} className={cx("w-full", props.className)} />;
}

export function IconButton({ label, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-2 transition-colors duration-[120ms] hover:bg-muted hover:text-ink disabled:opacity-40",
        className,
      )}
      {...rest}
    />
  );
}

export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
  return <Loader2 size={size} className={cx("animate-spin text-ink-3", className)} />;
}

/* ───────────────────────────── Inputs ───────────────────────────── */

export const inputClass =
  "h-9 w-full rounded-md border border-line bg-surface px-3 text-[13px] text-ink placeholder:text-ink-3 transition-[border-color,box-shadow] duration-[120ms] focus:border-accent-ink focus:outline-none focus:ring-[3px] focus:ring-accent/15 disabled:opacity-60";

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx(inputClass, className)} {...rest} />;
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx(inputClass, "h-auto min-h-[72px] py-2 leading-relaxed", className)} {...rest} />;
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx(inputClass, "pr-8", className)} {...rest}>
      {children}
    </select>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-1 block text-xs font-semibold text-ink-2">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-xs text-red-600">{error}</span> : hint ? <span className="mt-1 block text-xs text-ink-3">{hint}</span> : null}
    </label>
  );
}

export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  return (
    <label className={cx("flex items-start justify-between gap-4 py-1", disabled ? "opacity-50" : "cursor-pointer")}>
      <span>
        <span className="block text-[13px] font-medium text-ink">{label}</span>
        {hint && <span className="block text-xs text-ink-3">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx("relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors duration-[220ms]", checked ? "bg-accent" : "bg-line")}
      >
        <span
          className={cx(
            "absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-[220ms] ease-premium",
            checked ? "translate-x-4" : "translate-x-0",
          )}
        />
      </button>
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = "md",
  className,
}: {
  value: T;
  options: { value: T; label: ReactNode; disabled?: boolean; title?: string }[];
  onChange: (v: T) => void;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <div className={cx("inline-flex rounded-lg border border-line bg-muted p-0.5", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          disabled={o.disabled}
          title={o.title}
          onClick={() => !o.disabled && onChange(o.value)}
          className={cx(
            "whitespace-nowrap rounded-md font-semibold transition-colors duration-[120ms] disabled:cursor-not-allowed disabled:opacity-45",
            size === "sm" ? "h-6 px-2 text-xs" : "h-7 px-3 text-[13px]",
            value === o.value ? "bg-surface text-ink shadow-soft" : "text-ink-2 hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Numeric input that keeps a string while typing and reports numbers. */
export function NumberInput({
  value,
  onChange,
  min,
  step = "any",
  className,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & { value: number; onChange: (v: number) => void }) {
  return (
    <input
      type="number"
      inputMode="decimal"
      min={min}
      step={step}
      value={Number.isFinite(value) ? value : ""}
      onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))}
      onFocus={(e) => e.target.select()}
      className={cx(inputClass, "num text-right", className)}
      {...rest}
    />
  );
}

/* ───────────────────────────── Chips & badges ───────────────────────────── */

export type Tone = "neutral" | "green" | "amber" | "red" | "blue" | "brand";
const toneText: Record<Tone, string> = {
  neutral: "bg-muted text-ink-2",
  green: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  amber: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
  red: "bg-red-500/12 text-red-700 dark:text-red-300",
  blue: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
  brand: "bg-accent-soft text-accent-ink",
};
const toneDot: Record<Tone, string> = {
  neutral: "bg-ink-3",
  green: "bg-emerald-500",
  amber: "bg-amber-500",
  red: "bg-red-500",
  blue: "bg-sky-500",
  brand: "bg-accent",
};

export function Badge({ tone = "neutral", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={cx("inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold num", toneText[tone], className)}>{children}</span>;
}

/** Mobile `StatusChip`: pill with a status dot. `onHero` = translucent white on gradients. */
export function StatusChip({ tone = "neutral", label, onHero = false, pulse = false, className }: { tone?: Tone; label: ReactNode; onHero?: boolean; pulse?: boolean; className?: string }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-bold",
        onHero ? "border border-white/25 bg-white/15 text-white" : toneText[tone],
        className,
      )}
    >
      <span className={cx("h-[7px] w-[7px] rounded-full", onHero ? "bg-white" : toneDot[tone], pulse && "animate-pulse")} />
      {label}
    </span>
  );
}

const badgeColors: Record<Tone, string> = {
  neutral: "#64748B",
  green: "#10B981",
  amber: "#D97706",
  red: "#DC2626",
  blue: "#0284C7",
  brand: "var(--accent)",
};

/** Mobile `IconBadge`: tinted rounded square holding an icon (or a vivid gradient block). */
export function IconBadge({ icon: Icon, tone = "brand", color, size = 36, gradient = false, className }: { icon: LucideIcon; tone?: Tone; color?: string; size?: number; gradient?: boolean; className?: string }) {
  const c = color ?? badgeColors[tone];
  const style: CSSProperties = gradient
    ? { width: size, height: size, backgroundImage: `linear-gradient(135deg, color-mix(in srgb, ${c} 82%, white), ${c})`, boxShadow: `0 6px 14px -6px color-mix(in srgb, ${c} 60%, transparent)`, color: "#fff" }
    : { width: size, height: size, backgroundColor: `color-mix(in srgb, ${c} 12%, transparent)`, color: c };
  return (
    <span className={cx("inline-flex shrink-0 items-center justify-center rounded-lg", size >= 44 && "rounded-xl", className)} style={style}>
      <Icon size={Math.round(size * 0.48)} />
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line bg-muted px-1 py-px font-sans text-[10px] font-semibold text-ink-3">{children}</kbd>;
}

/* ───────────────────────────── Surfaces ───────────────────────────── */

/** Mobile `PremiumCard`: hairline border, very soft shadow, 16px radius. */
export function PremiumCard({ children, className, flat = false, onClick, padded = true }: { children: ReactNode; className?: string; flat?: boolean; onClick?: () => void; padded?: boolean }) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={cx(
        "block rounded-xl border border-line bg-surface text-left",
        !flat && "shadow-soft",
        padded && "p-4",
        onClick && "transition-[transform,box-shadow,border-color] duration-[120ms] ease-premium hover:border-accent-line hover:shadow-raised active:scale-[0.99]",
        className,
      )}
    >
      {children}
    </Tag>
  );
}

export function Card({ title, subtitle, actions, children, className, bodyClassName }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string }) {
  return (
    <section className={cx("rounded-xl border border-line bg-surface shadow-soft", className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 border-b border-line-soft px-4 py-3">
          <div className="min-w-0">
            <h3 className="text-[13.5px] font-bold text-ink">{title}</h3>
            {subtitle && <p className="text-xs text-ink-3">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      <div className={cx("p-4", bodyClassName)}>{children}</div>
    </section>
  );
}

/** Mobile `SectionHeader`: small bold caps title with an optional trailing action. */
export function SectionHeader({ title, action, className }: { title: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cx("flex items-center justify-between px-1 pb-2", className)}>
      <h4 className="text-[12.5px] font-bold uppercase tracking-[0.04em] text-ink-3">{title}</h4>
      {action && <div className="text-[12.5px] font-bold text-accent-ink">{action}</div>}
    </div>
  );
}

const bannerTone = {
  info: { icon: Info, color: "#0284C7" },
  success: { icon: CheckCircle2, color: "#10B981" },
  warning: { icon: AlertTriangle, color: "#D97706" },
  danger: { icon: XCircle, color: "#DC2626" },
  brand: { icon: Info, color: "var(--accent)" },
} as const;

/** Mobile `PremiumBanner`: tinted strip with icon, eyebrow, title, message and action. */
export function PremiumBanner({
  tone = "info",
  icon,
  eyebrow,
  title,
  children,
  action,
  onDismiss,
  className,
}: {
  tone?: keyof typeof bannerTone;
  icon?: LucideIcon;
  eyebrow?: ReactNode;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  onDismiss?: () => void;
  className?: string;
}) {
  const t = bannerTone[tone];
  const Icon = icon ?? t.icon;
  return (
    <div
      role={tone === "danger" || tone === "warning" ? "alert" : "status"}
      className={cx("flex items-center gap-3 rounded-xl border px-3.5 py-2.5 animate-pg-fade-up", className)}
      style={{ backgroundColor: `color-mix(in srgb, ${t.color} 9%, var(--surface))`, borderColor: `color-mix(in srgb, ${t.color} 24%, transparent)` }}
    >
      <IconBadge icon={Icon} color={t.color} size={32} />
      <div className="min-w-0 flex-1">
        {eyebrow && <p className="text-[10px] font-extrabold uppercase tracking-[0.06em]" style={{ color: t.color }}>{eyebrow}</p>}
        {title && <p className="text-[13.5px] font-bold text-ink">{title}</p>}
        {children && <div className="text-xs font-medium leading-snug text-ink-2">{children}</div>}
      </div>
      {action}
      {onDismiss && (
        <IconButton label="Dismiss" onClick={onDismiss} className="h-7 w-7">
          <X size={14} />
        </IconButton>
      )}
    </div>
  );
}

/** Mobile `ModernEmptyState`. */
export function EmptyState({ icon, title, children, action }: { icon?: ReactNode | LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  const isComponent = typeof icon === "function" || (typeof icon === "object" && icon !== null && "render" in (icon as object));
  const Icon = icon as LucideIcon;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center animate-pg-fade-up">
      {icon && (isComponent ? <IconBadge icon={Icon} size={56} /> : <div className="text-ink-3">{icon as ReactNode}</div>)}
      <div>
        <p className="text-[15px] font-bold text-ink">{title}</p>
        {children && <div className="mx-auto mt-1 max-w-sm text-[13px] text-ink-2">{children}</div>}
      </div>
      {action}
    </div>
  );
}
export const ModernEmptyState = EmptyState;

/** Mobile `SheetHeader`: title + subtitle + close, used by modals and drawers. */
export function SheetHeader({ title, subtitle, icon, onClose }: { title: ReactNode; subtitle?: ReactNode; icon?: LucideIcon; onClose?: () => void }) {
  return (
    <div className="flex items-center gap-3 border-b border-line-soft px-5 py-3.5">
      {icon && <IconBadge icon={icon} size={36} />}
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-[16px] font-bold text-ink">{title}</h2>
        {subtitle && <p className="truncate text-[12.5px] text-ink-3">{subtitle}</p>}
      </div>
      {onClose && (
        <IconButton label="Close (Esc)" onClick={onClose}>
          <X size={16} />
        </IconButton>
      )}
    </div>
  );
}

function useDialog(open: boolean, onClose: () => void, panel: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => {
      const first = panel.current?.querySelector<HTMLElement>("[autofocus], input:not([type=hidden]), select, textarea");
      (first ?? panel.current)?.focus();
    }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", onKey, true);
      prev?.focus?.();
    };
  }, [open, onClose, panel]);
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  icon,
  children,
  footer,
  width = "max-w-lg",
  bodyClassName,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: LucideIcon;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
  bodyClassName?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useDialog(open, onClose, panel);
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/45 p-6 backdrop-blur-[2px]"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        className={cx("flex max-h-full w-full flex-col rounded-2xl border border-line bg-surface shadow-raised outline-none animate-pg-scale-in", width)}
      >
        <SheetHeader title={title} subtitle={subtitle} icon={icon} onClose={onClose} />
        <div className={cx("min-h-0 flex-1 overflow-y-auto px-5 py-4", bodyClassName)}>{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line-soft px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/** Right-side sheet (held orders, sale detail, filters). */
export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  icon,
  children,
  footer,
  width = "w-[420px]",
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: LucideIcon;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useDialog(open, onClose, panel);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/35" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        className={cx("flex h-full max-w-full flex-col border-l border-line bg-surface shadow-raised outline-none animate-pg-slide-in", width)}
      >
        <SheetHeader title={title} subtitle={subtitle} icon={icon} onClose={onClose} />
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line-soft px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/** KPI tile (sales summary, khata totals). */
export function StatTile({ label, value, hint, icon, tone = "brand", className }: { label: ReactNode; value: ReactNode; hint?: ReactNode; icon?: LucideIcon; tone?: Tone; className?: string }) {
  return (
    <div className={cx("rounded-xl border border-line bg-surface p-3.5 shadow-soft", className)}>
      <div className="flex items-center gap-2">
        {icon && <IconBadge icon={icon} tone={tone} size={28} />}
        <p className="truncate text-xs font-semibold text-ink-3">{label}</p>
      </div>
      <p className="mt-2 truncate text-[20px] font-extrabold tracking-tight text-ink num">{value}</p>
      {hint && <p className="mt-0.5 truncate text-xs text-ink-3">{hint}</p>}
    </div>
  );
}
