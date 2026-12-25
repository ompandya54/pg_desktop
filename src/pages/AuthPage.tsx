import { useEffect, useRef, useState } from "react";
import { Check, Cloud, Crown, Printer, ShieldCheck, Sparkles, X, Zap } from "lucide-react";
import rpLogo from "../assets/RPlogo.png";
import { cx } from "../components/ui";
import { useAuthStore } from "../stores/useAuthStore";
import { FREE_PRODUCT_LIMIT, getDesktopPlan, getPlanDisplayPrice } from "../stores/useSubscriptionStore";

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

function AppleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 fill-current" aria-hidden="true">
      <path d="M16.365 1.43c0 1.14-.493 2.27-1.177 3.08-.744.9-1.99 1.57-2.987 1.57-.12 0-.23-.02-.3-.03-.01-.06-.04-.22-.04-.39 0-1.15.572-2.27 1.206-2.98.804-.94 2.142-1.64 3.248-1.68.03.13.05.28.05.43Zm4.565 15.71c-.03.07-.463 1.58-1.518 3.12-.945 1.34-1.94 2.71-3.43 2.71-1.517 0-1.9-.88-3.63-.88-1.698 0-2.302.91-3.67.91-1.377 0-2.332-1.26-3.428-2.8-1.287-1.82-2.323-4.63-2.323-7.28 0-4.28 2.797-6.55 5.552-6.55 1.448 0 2.675.95 3.6.95.865 0 2.222-1.01 3.902-1.01.613 0 2.886.06 4.374 2.19-.13.09-2.383 1.37-2.383 4.19 0 3.26 2.854 4.42 2.955 4.45Z" />
    </svg>
  );
}

const ROBOT_FEATURES = [
  {
    title: "⚡ Quick Code Fast Billing",
    desc: "Type short codes like 1 or 12*3 and press Enter to add items to the bill in 1 second.",
  },
  {
    title: "🖨️ 58mm & 80mm Thermal Printing",
    desc: "Print receipts to USB, LAN/Wi-Fi, Bluetooth thermal printers or save clean PDF bills.",
  },
  {
    title: "📒 Customer Due & Credit Ledger",
    desc: "Track pending customer dues, receive partial payments (FIFO), and send WhatsApp reminders.",
  },
  {
    title: "📊 Sales Analytics & Reports",
    desc: "View daily & monthly revenue charts, payment breakdowns, and export CSV/Excel reports.",
  },
  {
    title: "📦 Smart Inventory & Variants",
    desc: "Manage product options/sizes, barcode lookup, stock adjustments, and low-stock alerts.",
  },
  {
    title: "☁️ Cloud Backup & Auto-Sync",
    desc: "Keep your store backed up securely with scheduled daily/weekly backup and instant restore.",
  },
];

function PeekingRobot() {
  const [featureIdx, setFeatureIdx] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [flightMode, setFlightMode] = useState<"idle" | "parachute" | "rocket">("idle");
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const wrapRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    curX: number;
    curY: number;
  }>({ active: false, moved: false, startX: 0, startY: 0, origX: 0, origY: 0, curX: 0, curY: 0 });
  const landTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d.active) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (Math.hypot(dx, dy) > 5) d.moved = true;
      d.curX = d.origX + dx;
      d.curY = d.origY + dy;
      setOffset({ x: d.curX, y: d.curY });
    };

    const onUp = () => {
      const d = dragRef.current;
      if (!d.active) return;
      d.active = false;
      setDragging(false);

      if (!d.moved) {
        setFeatureIdx((i) => (i === null ? 0 : (i + 1) % ROBOT_FEATURES.length));
        return;
      }

      if (landTimerRef.current) clearTimeout(landTimerRef.current);
      const mode: "idle" | "parachute" | "rocket" =
        d.curY < -20 ? "parachute" : d.curY > 20 ? "rocket" : "idle";
      setFlightMode(mode);
      requestAnimationFrame(() => setOffset({ x: 0, y: 0 }));
      landTimerRef.current = setTimeout(
        () => setFlightMode("idle"),
        mode === "parachute" ? 2200 : mode === "rocket" ? 1100 : 450,
      );
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  useEffect(() => {
    if (featureIdx === null) return;
    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setFeatureIdx(null);
      }
    };
    window.addEventListener("mousedown", onOutside);
    return () => window.removeEventListener("mousedown", onOutside);
  }, [featureIdx]);

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("[data-bubble]")) return;
    e.preventDefault();
    e.stopPropagation();
    if (landTimerRef.current) clearTimeout(landTimerRef.current);
    setFlightMode("idle");
    setDragging(true);
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y,
      curX: offset.x,
      curY: offset.y,
    };
  };

  const activeFeature = featureIdx !== null ? ROBOT_FEATURES[featureIdx] : null;
  const parachuting = flightMode === "parachute";
  const rocketing = flightMode === "rocket";

  return (
    <div
      ref={wrapRef}
      onClick={(e) => e.stopPropagation()}
      style={{
        transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
        transition: dragging
          ? "none"
          : parachuting
            ? "transform 2.2s cubic-bezier(0.22, 0.61, 0.36, 1)"
            : rocketing
              ? "transform 1.1s cubic-bezier(0.22, 1, 0.36, 1)"
              : "transform 0.45s cubic-bezier(0.34, 1.56, 0.64, 1)",
      }}
      className="pointer-events-auto absolute -top-12 left-8 z-30 touch-none select-none will-change-transform"
    >
      {activeFeature && !dragging && (
        <div
          data-bubble
          className="animate-rp-fade-up absolute bottom-full left-0 mb-2 w-72 rounded-2xl border border-accent/30 bg-surface p-3.5 text-xs text-ink shadow-xl"
        >
          <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
            <span className="font-bold text-accent">{activeFeature.title}</span>
            <button
              type="button"
              onClick={() => setFeatureIdx(null)}
              className="rounded p-0.5 text-ink-3 hover:bg-muted hover:text-ink"
              aria-label="Close feature"
            >
              <X size={13} />
            </button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-ink-2">{activeFeature.desc}</p>
          <div className="mt-2.5 flex items-center justify-between text-[10px] text-ink-3">
            <span>Feature {(featureIdx ?? 0) + 1} of {ROBOT_FEATURES.length}</span>
            <span>Click for next · Up 🪂 · Down 🚀</span>
          </div>
        </div>
      )}

      <div
        onPointerDown={onPointerDown}
        title="Click for app features · Throw up 🪂 or down 🚀!"
        className={cx(
          "group relative flex flex-col items-center focus:outline-none",
          dragging ? "cursor-grabbing scale-105" : "cursor-grab",
        )}
      >
        {/* Parachute opens above the robot without shifting its layout position */}
        {parachuting && (
          <svg
            viewBox="0 0 96 58"
            className="pointer-events-none absolute bottom-[calc(100%-8px)] left-1/2 h-14 w-24 -translate-x-1/2 drop-shadow-sm"
            aria-hidden="true"
          >
            <path d="M10 30 C10 6, 86 6, 86 30 Z" fill="#1976d2" />
            <path d="M26 30 C26 9, 70 9, 70 30 Z" fill="#38bdf8" />
            <path d="M39 30 C39 11, 57 11, 57 30 Z" fill="#fbbf24" />
            <line x1="14" y1="30" x2="34" y2="56" stroke="#64748b" strokeWidth="1.3" />
            <line x1="36" y1="30" x2="42" y2="56" stroke="#64748b" strokeWidth="1.3" />
            <line x1="60" y1="30" x2="54" y2="56" stroke="#64748b" strokeWidth="1.3" />
            <line x1="82" y1="30" x2="62" y2="56" stroke="#64748b" strokeWidth="1.3" />
          </svg>
        )}

        <svg viewBox="0 0 84 62" className="h-14 w-[78px] drop-shadow-md" aria-hidden="true">
          <line x1="42" y1="14" x2="42" y2="5" stroke="#1976d2" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="42" cy="5" r="3.5" fill={activeFeature || parachuting || rocketing ? "#10b981" : "#fbbf24"} className="transition-colors group-hover:fill-emerald-400" />
          <circle cx="15" cy="31" r="5" fill="#93c5fd" />
          <circle cx="69" cy="31" r="5" fill="#93c5fd" />
          <rect x="17" y="13" width="50" height="36" rx="17" fill="#ffffff" stroke="#1976d2" strokeWidth="2.2" />
          <rect x="23" y="19" width="38" height="23" rx="11" fill="#e0f2fe" />
          <g className="animate-rp-blink">
            <circle cx="34" cy="29" r="3.6" fill="#0f172a" />
            <circle cx="35.2" cy="27.8" r="1.2" fill="#ffffff" />
            <circle cx="50" cy="29" r="3.6" fill="#0f172a" />
            <circle cx="51.2" cy="27.8" r="1.2" fill="#ffffff" />
          </g>
          <ellipse cx="28" cy="34" rx="3" ry="1.8" fill="#fda4af" opacity="0.8" />
          <ellipse cx="56" cy="34" rx="3" ry="1.8" fill="#fda4af" opacity="0.8" />
          <path d="M38 34 Q42 38 46 34" stroke="#0f172a" strokeWidth="2" strokeLinecap="round" fill="none" />
          <ellipse cx="30" cy="53" rx="6.5" ry="3.8" fill="#bfdbfe" stroke="#1976d2" strokeWidth="1.6" />
          <ellipse cx="54" cy="53" rx="6.5" ry="3.8" fill="#bfdbfe" stroke="#1976d2" strokeWidth="1.6" />
        </svg>

        {/* Rocket boosters fire below the robot when thrown down */}
        {rocketing && (
          <svg
            viewBox="0 0 84 44"
            className="animate-rp-flame pointer-events-none absolute top-[calc(100%-6px)] left-1/2 h-11 w-[78px] -translate-x-1/2 drop-shadow-sm"
            aria-hidden="true"
          >
            {/* Left booster nozzle + flame */}
            <rect x="25" y="0" width="10" height="5" rx="2" fill="#334155" />
            <path d="M24 5 Q30 40 36 5 Z" fill="#f97316" />
            <path d="M26.5 5 Q30 30 33.5 5 Z" fill="#fbbf24" />
            <path d="M28.5 5 Q30 19 31.5 5 Z" fill="#fef08a" />
            {/* Right booster nozzle + flame */}
            <rect x="49" y="0" width="10" height="5" rx="2" fill="#334155" />
            <path d="M48 5 Q54 40 60 5 Z" fill="#f97316" />
            <path d="M50.5 5 Q54 30 57.5 5 Z" fill="#fbbf24" />
            <path d="M52.5 5 Q54 19 55.5 5 Z" fill="#fef08a" />
            {/* Exhaust puffs */}
            <circle cx="22" cy="30" r="3" fill="#cbd5e1" opacity="0.7" />
            <circle cx="62" cy="32" r="2.8" fill="#cbd5e1" opacity="0.7" />
            <circle cx="42" cy="36" r="3.5" fill="#e2e8f0" opacity="0.65" />
          </svg>
        )}
      </div>
    </div>
  );
}

export function AuthPage() {
  const { signInGoogle, signInApple, busy, error, clearError } = useAuthStore();
  const [activeProvider, setActiveProvider] = useState<"google" | "apple" | null>(null);
  const proPlan = getDesktopPlan();
  const { formatted: proPrice } = getPlanDisplayPrice(proPlan);

  return (
    <div className="relative flex min-h-full flex-col overflow-y-auto bg-canvas">
      {/* Ambient background pattern & glow */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.35] dark:opacity-[0.15]"
        style={{
          backgroundImage: "radial-gradient(var(--line) 1px, transparent 1px)",
          backgroundSize: "22px 22px",
        }}
      />
      <div className="pointer-events-none absolute -top-28 left-1/4 h-96 w-96 rounded-full bg-accent/12 blur-3xl" />
      <div className="pointer-events-none absolute right-1/4 -bottom-28 h-96 w-96 rounded-full bg-emerald-500/10 blur-3xl" />

      {/* Top Full-Width Header */}
      <header className="relative z-10 border-b border-line bg-surface/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-8 py-4">
          <div className="flex items-center gap-3">
            <img
              src={rpLogo}
              alt="ReceiptPrint - POS"
              className="h-11 w-11 rounded-xl object-cover shadow-sm"
            />
            <div>
              <h1 className="text-lg font-bold leading-tight text-ink">ReceiptPrint - POS</h1>
              <p className="text-xs text-ink-3">Desktop Point of Sale</p>
            </div>
          </div>

          <p className="text-sm font-medium text-ink-2">
            Fast billing &amp; thermal receipt printing for your store.
          </p>

          <div className="hidden items-center gap-2 rounded-full border border-line bg-canvas px-3 py-1 text-xs font-medium text-ink-2 lg:inline-flex">
            <ShieldCheck size={14} className="text-emerald-600" />
            Offline-First · macOS &amp; Windows
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 mx-auto my-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-6 lg:px-8">
        <div className="grid items-stretch gap-4 md:grid-cols-3 lg:gap-5">
          {/* Free Plan Card */}
          <div className="relative flex flex-col justify-between rounded-2xl border-2 border-accent bg-surface p-5 text-left shadow-md ring-4 ring-accent/10 lg:p-6">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-base font-bold text-ink">Free Plan</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-semibold text-ink-2">
                  Starter
                </span>
              </div>
              <p className="mt-1 text-xs text-ink-3">Great for trying local billing on 1 PC</p>
              <p className="num mt-4 border-b border-line pb-4 text-3xl font-bold text-ink">
                ₹0 <span className="text-xs font-normal text-ink-3">/ forever</span>
              </p>
              <ul className="mt-4 space-y-3 text-xs text-ink-2">
                <li className="flex items-center gap-2.5">
                  <Check size={15} className="shrink-0 text-emerald-600" />
                  <span>Up to {FREE_PRODUCT_LIMIT} products in catalog</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Check size={15} className="shrink-0 text-emerald-600" />
                  <span>Quick Codes &amp; barcode fast billing</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Check size={15} className="shrink-0 text-emerald-600" />
                  <span>Offline SQLite billing &amp; thermal/PDF printing</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Check size={15} className="shrink-0 text-emerald-600" />
                  <span>Customer due ledger &amp; daily sales summary</span>
                </li>
                <li className="flex items-center gap-2.5 text-ink-3">
                  <X size={15} className="shrink-0 text-ink-3" />
                  <span>No Firebase cloud backup or auto-backup</span>
                </li>
                <li className="flex items-center gap-2.5 text-ink-3">
                  <X size={15} className="shrink-0 text-ink-3" />
                  <span>No multi-PC restore &amp; cloud sync</span>
                </li>
              </ul>
            </div>
            <div className="mt-5 border-t border-line pt-4">
              <div className="flex items-center justify-center rounded-xl border border-line bg-canvas/80 px-3.5 py-2.5 text-[11px] font-medium text-ink-2">
                Local storage only · Upgrade anytime
              </div>
            </div>
          </div>

          {/* Paid Plan Card (Desktop Pro) */}
          <div className="relative flex flex-col justify-between rounded-2xl border-2 border-accent bg-gradient-to-b from-accent-soft/40 via-surface to-surface p-5 text-left shadow-md ring-4 ring-accent/10 lg:p-6">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-base font-bold text-ink">
                  <Crown size={17} className="shrink-0 text-amber-500" />
                  Desktop Pro
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                  <Sparkles size={11} />
                  15-Day Free Trial
                </span>
              </div>
              <p className="mt-1 text-xs text-ink-3">Full power + cloud backup for growing stores</p>
              <p className="num mt-4 border-b border-line pb-4 text-3xl font-bold text-ink">
                {proPrice} <span className="text-xs font-normal text-ink-3">/ year</span>
              </p>
              <ul className="mt-4 space-y-3 text-xs text-ink-2">
                <li className="flex items-center gap-2.5">
                  <Check size={15} className="shrink-0 text-accent" />
                  <span><b>Unlimited</b> products, variants &amp; categories</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Cloud size={15} className="shrink-0 text-accent" />
                  <span>Firebase cloud backup &amp; multi-PC restore</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Check size={15} className="shrink-0 text-accent" />
                  <span>Scheduled daily / weekly auto-backup</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Check size={15} className="shrink-0 text-accent" />
                  <span>Sales analytics, GST reports &amp; CSV/Excel export</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Check size={15} className="shrink-0 text-accent" />
                  <span>All thermal printer modes (USB, LAN, Bluetooth)</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Check size={15} className="shrink-0 text-accent" />
                  <span>Includes <b>15-Day Free Trial</b> (no card required)</span>
                </li>
              </ul>
            </div>
            <div className="mt-5 border-t border-line pt-4">
              <div className="flex items-center justify-center rounded-xl bg-accent-soft px-3.5 py-2.5 text-[11px] font-medium text-accent">
                Try all Pro features free for 15 days
              </div>
            </div>
          </div>

          {/* Catchy Live POS Preview Card */}
          <div className="relative flex flex-col justify-between overflow-hidden rounded-2xl bg-gradient-to-br from-accent via-accent to-accent-hover p-5 text-white shadow-md lg:p-6">
            <div className="pointer-events-none absolute -top-10 -right-10 h-36 w-36 rounded-full bg-white/10 blur-2xl" />
            <div className="relative flex flex-1 flex-col">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-semibold">
                  <Zap size={12} className="text-amber-200" />
                  Built for Speed
                </span>
                <h2 className="mt-3 text-lg font-bold leading-snug">
                  Bill faster with Quick Codes &amp;{" "}
                  <span className="whitespace-nowrap">1-click</span> printing
                </h2>
              </div>

              {/* Real Thermal Paper Receipt */}
              <div className="mt-4 mb-auto drop-shadow-md">
                <div className="rounded-t-sm bg-white px-4 pt-3.5 pb-2.5 font-mono text-[11px] text-slate-800">
                  <div className="text-center">
                    <p className="text-xs font-bold tracking-wide text-slate-900">SPICE GARDEN CAFE</p>
                    <p className="text-[10px] text-slate-500">MG Road · Ph: 98765-43210</p>
                  </div>

                  <div className="my-2 border-t border-dashed border-slate-300" />

                  <div className="flex items-center justify-between text-[10px] text-slate-600">
                    <span>Bill #261223-004</span>
                    <span className="font-semibold text-emerald-700">PAID · UPI</span>
                  </div>

                  <div className="my-2 border-t border-dashed border-slate-300" />

                  <div className="space-y-1 text-[11px]">
                    <div className="flex justify-between text-[10px] font-semibold text-slate-500">
                      <span>ITEM</span>
                      <span>AMT</span>
                    </div>
                    <div className="flex justify-between">
                      <span>2× Masala Chai</span>
                      <span className="num">₹60.00</span>
                    </div>
                    <div className="flex justify-between">
                      <span>1× Paneer Tikka</span>
                      <span className="num">₹240.00</span>
                    </div>
                    <div className="flex justify-between">
                      <span>2× Butter Naan</span>
                      <span className="num">₹90.00</span>
                    </div>
                    <div className="flex justify-between">
                      <span>1× Cold Coffee</span>
                      <span className="num">₹110.00</span>
                    </div>
                  </div>

                  <div className="my-2 border-t border-dashed border-slate-300" />

                  <div className="space-y-0.5">
                    <div className="flex justify-between text-[10px] text-slate-500">
                      <span>Subtotal (6 items)</span>
                      <span className="num">₹500.00</span>
                    </div>
                    <div className="flex justify-between text-xs font-bold text-slate-900">
                      <span>TOTAL</span>
                      <span className="num">₹500.00</span>
                    </div>
                  </div>

                  <div className="mt-2 border-t border-dashed border-slate-300 pt-1.5 text-center text-[10px] tracking-wider text-slate-500">
                    *** THANK YOU! VISIT AGAIN ***
                  </div>
                </div>
                {/* Serrated thermal receipt bottom edge */}
                <svg
                  viewBox="0 0 240 10"
                  preserveAspectRatio="none"
                  className="block h-2 w-full fill-white"
                  aria-hidden="true"
                >
                  <path d="M0,0 L240,0 L240,2 L234,9 L228,2 L222,9 L216,2 L210,9 L204,2 L198,9 L192,2 L186,9 L180,2 L174,9 L168,2 L162,9 L156,2 L150,9 L144,2 L138,9 L132,2 L126,9 L120,2 L114,9 L108,2 L102,9 L96,2 L90,9 L84,2 L78,9 L72,2 L66,9 L60,2 L54,9 L48,2 L42,9 L36,2 L30,9 L24,2 L18,9 L12,2 L6,9 L0,2 Z" />
                </svg>
              </div>
            </div>

            <div className="relative mt-4 flex items-center gap-2 rounded-xl bg-white/10 px-3 py-2 text-xs text-white/95">
              <Printer size={14} className="shrink-0 text-white" />
              <span>58mm &amp; 80mm ESC/POS · USB, LAN, Bluetooth &amp; PDF</span>
            </div>
          </div>
        </div>

        {/* Bottom Sign-In Bar */}
        <section className="relative rounded-2xl border border-line bg-surface p-5 shadow-sm lg:p-6">
          <PeekingRobot />
          <div className="flex flex-col items-center justify-between gap-4 md:flex-row">
            <div>
              <h3 className="text-base font-bold text-ink">Sign in to get started</h3>
              <p className="mt-0.5 text-xs text-ink-3">
                Continue with your Google or Apple account to open your store workspace.
              </p>
            </div>

            <div className="flex w-full flex-col gap-3 sm:flex-row md:w-auto">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  clearError();
                  setActiveProvider("google");
                  void signInGoogle().finally(() => setActiveProvider(null));
                }}
                className="flex h-11 min-w-52 items-center justify-center gap-2.5 whitespace-nowrap rounded-xl border border-line bg-surface px-5 text-sm font-semibold text-ink shadow-xs transition-all duration-150 hover:-translate-y-0.5 hover:border-ink-3 hover:shadow-sm active:scale-[0.99] disabled:pointer-events-none disabled:opacity-50"
              >
                <GoogleIcon />
                <span>{busy && activeProvider === "google" ? "Opening Google Sign-In..." : "Continue with Google"}</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  clearError();
                  setActiveProvider("apple");
                  void signInApple().finally(() => setActiveProvider(null));
                }}
                className="flex h-11 min-w-52 items-center justify-center gap-2.5 whitespace-nowrap rounded-xl bg-slate-950 px-5 text-sm font-semibold text-white shadow-xs transition-all duration-150 hover:-translate-y-0.5 hover:bg-slate-900 hover:shadow-sm active:scale-[0.99] disabled:pointer-events-none disabled:opacity-50 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-100"
              >
                <AppleIcon />
                <span>{busy && activeProvider === "apple" ? "Opening Apple Sign-In..." : "Continue with Apple"}</span>
              </button>
            </div>
          </div>

          {error && (
            <div className="mt-4 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
