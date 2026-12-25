// Mirrors sales_summary_screen.dart + sales_metric_overview.dart + sales_trend_chart_card.dart.
import { useEffect, useMemo, useState } from "react";
import { BarChart3, FileText, Receipt, Search, TrendingUp, Wallet } from "lucide-react";
import { SaleDetailModal } from "../components/SaleDetailModal";
import { Badge, Button, cx, EmptyState, Input, Select } from "../components/ui";
import { formatDate, formatMoney, formatTime, PAYMENT_LABELS } from "../services/format";
import { saveSalesStatementPdf } from "../services/printDialog";
import { PERIOD_LABELS, summarize, useSalesStore, type Period } from "../stores/useSalesStore";
import { useShopStore } from "../stores/useShopStore";
import { notify } from "../stores/useToastStore";
import type { SaleRecord } from "../types";

export function SalesPage() {
  const s = useSalesStore();
  const shop = useShopStore((st) => st.profile)!;
  const logoUrl = useShopStore((st) => st.logoUrl);
  const [selected, setSelected] = useState<SaleRecord | null>(null);
  const [searchText, setSearchText] = useState(s.search);

  useEffect(() => {
    void s.load().catch((e) => notify.error(e));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounce search.
  useEffect(() => {
    const t = setTimeout(() => searchText !== s.search && s.set({ search: searchText }), 250);
    return () => clearTimeout(t);
  }, [searchText, s]);

  const summary = useMemo(() => summarize(s.records), [s.records]);
  const money = (v: number) => formatMoney(v, shop.currencySymbol, shop.locale);

  const totalItemsSold = useMemo(
    () => s.records.reduce((sum, r) => sum + r.items.reduce((a, i) => a + i.quantity, 0), 0),
    [s.records],
  );

  const creditDueTotal = useMemo(
    () =>
      s.records
        .filter((r) => r.paymentMethod === "credit")
        .reduce((sum, r) => sum + Math.max(0, r.totalAmount - (r.paidAmount ?? 0)), 0),
    [s.records],
  );

  // Group by day like the mobile app.
  const groups = useMemo(() => {
    const m = new Map<string, SaleRecord[]>();
    for (const r of s.records) {
      const list = m.get(r.billDate) ?? [];
      list.push(r);
      m.set(r.billDate, list);
    }
    return [...m.entries()];
  }, [s.records]);

  // Trend bars: hourly for Today/Yesterday, daily otherwise.
  const trendBars = useMemo(() => {
    if (s.period === "today" || s.period === "yesterday") {
      const byHour = new Map<number, { total: number; count: number }>();
      for (const r of s.records) {
        const hr = new Date(r.createdAt).getHours();
        const cur = byHour.get(hr) ?? { total: 0, count: 0 };
        byHour.set(hr, { total: cur.total + r.totalAmount, count: cur.count + 1 });
      }
      return [...byHour.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([hr, v]) => ({
          label: `${hr % 12 || 12}${hr < 12 ? "a" : "p"}`,
          fullLabel: `${String(hr).padStart(2, "0")}:00`,
          total: v.total,
          count: v.count,
        }));
    }
    return [...groups]
      .reverse()
      .slice(-14)
      .map(([day, list]) => ({
        label: day.slice(5),
        fullLabel: formatDate(`${day}T12:00:00`),
        total: list.reduce((a, r) => a + r.totalAmount, 0),
        count: list.length,
      }));
  }, [s.period, s.records, groups]);

  const maxTrend = Math.max(1, ...trendBars.map((b) => b.total));
  const maxTopQty = Math.max(1, ...(summary.topItems.map((t) => t.qty)));
  const profitMargin = summary.revenue > 0 ? Math.round((summary.profit / summary.revenue) * 100) : 0;

  const paymentSlices = useMemo(() => {
    const defs = [
      { key: "cash", label: PAYMENT_LABELS.cash, color: "#10b981" },
      { key: "upi", label: PAYMENT_LABELS.upi, color: "var(--accent)" },
      { key: "card", label: PAYMENT_LABELS.card, color: "#8b5cf6" },
      { key: "credit", label: PAYMENT_LABELS.credit, color: "#f59e0b" },
    ] as const;
    return defs.map((d) => {
      const value = s.records
        .filter((r) => r.paymentMethod === d.key)
        .reduce((a, r) => a + r.totalAmount, 0);
      return { ...d, value };
    });
  }, [s.records]);

  return (
    <div className="flex h-full flex-col">
      <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-2 border-b border-line bg-surface px-5 py-2">
        <h1 className="text-base font-semibold">Sales</h1>
        <div className="ml-1 flex flex-wrap gap-1">
          {(Object.keys(PERIOD_LABELS) as Period[]).map((p) => (
            <button
              key={p}
              onClick={() => s.set({ period: p })}
              className={cx(
                "h-7 shrink-0 whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors",
                s.period === p ? "bg-accent text-white shadow-xs" : "text-ink-2 hover:bg-muted",
              )}
            >
              {PERIOD_LABELS[p]}
            </button>
          ))}
        </div>
        {s.period === "custom" && (
          <div className="flex items-center gap-1.5 text-xs text-ink-2">
            <Input
              type="date"
              className="h-8 w-36"
              value={s.custom.from}
              max={s.custom.to}
              onChange={(e) => s.set({ custom: { ...s.custom, from: e.target.value } })}
            />
            to
            <Input
              type="date"
              className="h-8 w-36"
              value={s.custom.to}
              min={s.custom.from}
              onChange={(e) => s.set({ custom: { ...s.custom, to: e.target.value } })}
            />
          </div>
        )}
        <div className="ml-auto flex min-w-[280px] flex-1 items-center justify-end gap-2">
          <div className="relative min-w-[170px] flex-1 xl:max-w-60">
            <Search size={14} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" />
            <Input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Bill no., customer, phone"
              className="pl-8"
            />
          </div>
          <div className="w-36 shrink-0">
            <Select value={s.payment} onChange={(e) => s.set({ payment: e.target.value })}>
              <option value="">All payments</option>
              <option value="cash">Cash</option>
              <option value="card">Card</option>
              <option value="upi">UPI / Online</option>
              <option value="credit">Due</option>
            </Select>
          </div>
          <Button
            className="h-9 shrink-0 whitespace-nowrap"
            disabled={s.records.length === 0}
            onClick={() => {
              const periodLabel =
                s.period === "custom" ? `${s.custom.from} to ${s.custom.to}` : PERIOD_LABELS[s.period];
              const paySummary = paymentSlices
                .filter((p) => p.value > 0)
                .map((p) => `${p.label}: ${formatMoney(p.value, shop.currencySymbol, shop.locale)}`)
                .join(" | ");
              void saveSalesStatementPdf({
                shopName: shop.name,
                shopPhone: shop.phone,
                periodLabel,
                billCount: summary.bills,
                totalRevenue: formatMoney(summary.revenue, shop.currencySymbol, shop.locale),
                totalProfit: formatMoney(summary.profit, shop.currencySymbol, shop.locale),
                paymentSummary: paySummary,
                bills: s.records.map((r) => ({
                  billNumber: r.billNumber,
                  date: formatDate(r.createdAt, shop.locale),
                  customer: r.customerName || r.customerPhone || "Walk-in",
                  paymentLabel: PAYMENT_LABELS[r.paymentMethod] ?? r.paymentMethod,
                  amount: formatMoney(r.totalAmount, shop.currencySymbol, shop.locale),
                })),
              })
                .then((p) => notify.success(`Saved to ${p}`))
                .catch((e) => notify.error(e, "Could not save statement PDF"));
            }}
            title="Save filtered Sales Statement PDF directly to Downloads"
          >
            <FileText size={14} /> Statement PDF
          </Button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        {/* Mobile-style Metric Overview */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="relative overflow-hidden rounded-xl bg-accent p-4 text-white shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-white/85">Total Revenue</span>
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/20">
                <TrendingUp size={15} />
              </span>
            </div>
            <p className="num mt-2 text-2xl font-bold tracking-tight">{money(summary.revenue)}</p>
            <p className="mt-1 text-[11px] text-white/80">
              {creditDueTotal > 0 ? `Pending due: ${money(creditDueTotal)}` : `${PERIOD_LABELS[s.period]} net sales`}
            </p>
          </div>

          <KpiCard
            label="Total Bills"
            value={String(summary.bills)}
            sub={`${totalItemsSold} items sold`}
            icon={<Receipt size={15} />}
            tone="accent"
          />
          <KpiCard
            label="Average Bill"
            value={money(summary.average)}
            sub="Per transaction"
            icon={<BarChart3 size={15} />}
            tone="violet"
          />
          <KpiCard
            label="Estimated Profit"
            value={money(summary.profit)}
            sub={`${profitMargin}% margin (excl. tax)`}
            icon={<Wallet size={15} />}
            tone="emerald"
          />
        </div>

        {/* Charts Row: Animated Sales Trend + Animated Payment Pie/Donut */}
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.45fr_1fr]">
          <section className="rounded-xl border border-line bg-surface p-4">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-ink">Sales Trend</h3>
                <p className="text-xs text-ink-3">
                  {s.period === "today" || s.period === "yesterday" ? "Hourly revenue" : "Daily revenue"}
                </p>
              </div>
              <span className="num rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-ink-2">
                Peak: {money(maxTrend)}
              </span>
            </div>
            {trendBars.length === 0 ? (
              <div className="flex h-40 items-center justify-center text-xs text-ink-3">
                No sales data for this period.
              </div>
            ) : (
              <div className="relative flex h-40 flex-col justify-end">
                {/* Horizontal gridlines */}
                <div className="pointer-events-none absolute inset-x-0 top-2 bottom-6 flex flex-col justify-between">
                  <div className="border-t border-dashed border-line/70" />
                  <div className="border-t border-dashed border-line/70" />
                  <div className="border-t border-line" />
                </div>
                <div className="relative z-10 flex h-full items-end gap-2 pt-2">
                  {trendBars.map((b) => {
                    const pct = Math.max(6, Math.round((b.total / maxTrend) * 100));
                    return (
                      <div
                        key={b.fullLabel}
                        className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5"
                      >
                        <div className="relative flex w-full flex-1 items-end justify-center">
                          <span className="num pointer-events-none -top-5 absolute rounded bg-ink px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-surface opacity-0 shadow-xs transition-opacity group-hover:opacity-100">
                            {money(b.total)}
                          </span>
                          <div
                            className="w-full max-w-8 rounded-t-md bg-gradient-to-t from-accent/70 to-accent transition-all duration-500 ease-out group-hover:brightness-110"
                            style={{ height: `${pct}%` }}
                          />
                        </div>
                        <span className="num truncate text-[10px] font-medium text-ink-3">{b.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          <PaymentPieCard
            slices={paymentSlices}
            total={summary.revenue}
            tax={summary.tax}
            discounts={summary.discounts}
            money={money}
          />
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1fr_320px]">
          <section className="overflow-hidden rounded-xl border border-line bg-surface">
            {s.records.length === 0 ? (
              <EmptyState icon={<FileText size={28} />} title={s.loading ? "Loading…" : "No bills in this period"} />
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-ink-2">
                  <tr className="border-b border-line">
                    <th className="px-4 py-2.5 font-medium">Bill</th>
                    <th className="px-4 py-2.5 font-medium">Time</th>
                    <th className="px-4 py-2.5 font-medium">Customer</th>
                    <th className="px-4 py-2.5 text-right font-medium">Items</th>
                    <th className="px-4 py-2.5 font-medium">Payment</th>
                    <th className="px-4 py-2.5 text-right font-medium">Total</th>
                  </tr>
                </thead>
                {groups.map(([day, list]) => (
                  <tbody key={day}>
                    <tr className="bg-canvas">
                      <td colSpan={6} className="px-4 py-1.5 text-xs font-semibold text-ink-2">
                        {formatDate(`${day}T12:00:00`)}
                        <span className="num ml-2 font-normal text-ink-3">
                          {list.length} {list.length === 1 ? "bill" : "bills"} ·{" "}
                          {money(list.reduce((a, r) => a + r.totalAmount, 0))}
                        </span>
                      </td>
                    </tr>
                    {list.map((r) => {
                      const due = r.paymentMethod === "credit" ? Math.max(0, r.totalAmount - (r.paidAmount ?? 0)) : 0;
                      return (
                        <tr
                          key={r.id}
                          onClick={() => setSelected(r)}
                          className="cursor-pointer border-t border-line transition-colors hover:bg-muted/60"
                        >
                          <td className="num px-4 py-2.5 font-semibold text-ink">#{r.billNumber}</td>
                          <td className="num px-4 py-2.5 text-ink-2">{formatTime(r.createdAt)}</td>
                          <td className="max-w-48 truncate px-4 py-2.5">
                            {r.customerName || <span className="text-ink-3">Walk-in</span>}
                          </td>
                          <td className="num px-4 py-2.5 text-right text-ink-2">
                            {r.items.reduce((a, i) => a + i.quantity, 0)}
                          </td>
                          <td className="px-4 py-2.5">
                            <Badge tone={r.paymentMethod === "credit" ? "amber" : "neutral"}>
                              {PAYMENT_LABELS[r.paymentMethod] ?? r.paymentMethod}
                              {due > 0 && ` · Due ${money(due)}`}
                            </Badge>
                          </td>
                          <td className="num px-4 py-2.5 text-right font-semibold text-ink">{money(r.totalAmount)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                ))}
              </table>
            )}
          </section>

          <aside className="space-y-4">
            <section className="rounded-xl border border-line bg-surface p-4">
              <h3 className="text-sm font-semibold text-ink">Top selling items</h3>
              {summary.topItems.length === 0 ? (
                <p className="mt-2 text-sm text-ink-3">No sales yet.</p>
              ) : (
                <ol className="mt-3 space-y-2.5">
                  {summary.topItems.map((it, i) => {
                    const pct = Math.max(8, Math.round((it.qty / maxTopQty) * 100));
                    return (
                      <li key={it.name} className="space-y-1">
                        <div className="flex items-center gap-2 text-xs">
                          <span
                            className={cx(
                              "num flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold",
                              i === 0 ? "bg-accent text-white" : "bg-muted text-ink-2",
                            )}
                          >
                            {i + 1}
                          </span>
                          <span className="min-w-0 flex-1 truncate font-medium text-ink" title={it.name}>
                            {it.name}
                          </span>
                          <span className="num font-semibold text-ink-2">×{it.qty}</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div className="h-full rounded-full bg-accent/75" style={{ width: `${pct}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>

            <section className="space-y-2.5 rounded-xl border border-line bg-surface p-4 text-sm">
              <h3 className="font-semibold text-ink">Payment &amp; Tax Breakdown</h3>
              {(
                [
                  { key: "cash", color: "bg-emerald-500" },
                  { key: "upi", color: "bg-accent" },
                  { key: "card", color: "bg-violet-500" },
                  { key: "credit", color: "bg-amber-500" },
                ] as const
              ).map(({ key, color }) => {
                const total = s.records
                  .filter((r) => r.paymentMethod === key)
                  .reduce((a, r) => a + r.totalAmount, 0);
                const pct = summary.revenue > 0 ? Math.round((total / summary.revenue) * 100) : 0;
                return (
                  <div key={key} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <span className={key === "credit" && total > 0 ? "font-medium text-amber-600 dark:text-amber-400" : "text-ink-2"}>
                        {PAYMENT_LABELS[key]} <span className="num text-ink-3">({pct}%)</span>
                      </span>
                      <span className="num font-semibold text-ink">{money(total)}</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div className={cx("h-full rounded-full transition-all", color)} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
              <div className="space-y-1 border-t border-line pt-2 text-xs">
                <Row label="Tax collected" value={money(summary.tax)} />
                <Row label="Discounts given" value={money(summary.discounts)} />
              </div>
            </section>
          </aside>
        </div>
      </div>

      <SaleDetailModal
        sale={selected}
        logoUrl={logoUrl}
        onUpdated={(updated) => setSelected(updated)}
        onClose={() => setSelected(null)}
      />
    </div>
  );
}

function PaymentPieCard({
  slices,
  total,
  tax,
  discounts,
  money,
}: {
  slices: readonly { key: string; label: string; color: string; value: number }[];
  total: number;
  tax: number;
  discounts: number;
  money: (v: number) => string;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let offsetAcc = 0;

  const activeSlice = hovered ? slices.find((x) => x.key === hovered) : null;
  const centerLabel = activeSlice ? activeSlice.label : "Total";
  const centerValue = activeSlice ? money(activeSlice.value) : money(total);
  const centerPct = activeSlice && total > 0 ? `${Math.round((activeSlice.value / total) * 100)}%` : null;

  return (
    <section className="flex flex-col justify-between rounded-xl border border-line bg-surface p-4">
      <div className="mb-2 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-ink">Payment Mix</h3>
          <p className="text-xs text-ink-3">Share by payment mode</p>
        </div>
        <div className="text-right text-[11px] text-ink-3">
          <span>Tax {money(tax)}</span> · <span>Disc {money(discounts)}</span>
        </div>
      </div>

      <div className="flex items-center gap-4">
        <div className="relative flex h-36 w-36 shrink-0 items-center justify-center">
          <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90">
            <circle cx="70" cy="70" r={radius} fill="none" stroke="var(--muted)" strokeWidth="18" />
            {total > 0 &&
              slices.map((sl) => {
                if (sl.value <= 0) return null;
                const frac = sl.value / total;
                const segLen = frac * circumference;
                const dashOffset = -offsetAcc;
                offsetAcc += segLen;
                const isHov = hovered === sl.key;
                return (
                  <circle
                    key={sl.key}
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="none"
                    stroke={sl.color}
                    strokeWidth={isHov ? 22 : 18}
                    strokeDasharray={`${mounted ? segLen : 0} ${circumference}`}
                    strokeDashoffset={dashOffset}
                    strokeLinecap="butt"
                    className="cursor-pointer transition-all duration-700 ease-out"
                    onMouseEnter={() => setHovered(sl.key)}
                    onMouseLeave={() => setHovered(null)}
                  />
                );
              })}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
            <span className="truncate text-[10px] font-medium text-ink-3">{centerLabel}</span>
            <span className="num truncate text-xs font-bold text-ink">{centerValue}</span>
            {centerPct && <span className="num text-[10px] font-semibold text-accent">{centerPct}</span>}
          </div>
        </div>

        <div className="min-w-0 flex-1 space-y-2">
          {slices.map((sl) => {
            const pct = total > 0 ? Math.round((sl.value / total) * 100) : 0;
            const isHov = hovered === sl.key;
            return (
              <div
                key={sl.key}
                onMouseEnter={() => setHovered(sl.key)}
                onMouseLeave={() => setHovered(null)}
                className={cx(
                  "flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-xs transition-colors",
                  isHov && "bg-muted",
                )}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: sl.color }} />
                  <span className="truncate font-medium text-ink-2">{sl.label}</span>
                </div>
                <div className="shrink-0 text-right">
                  <span className="num font-semibold text-ink">{money(sl.value)}</span>
                  <span className="num ml-1 text-[10px] text-ink-3">({pct}%)</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function KpiCard({
  label,
  value,
  sub,
  icon,
  tone,
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ReactNode;
  tone: "accent" | "violet" | "emerald";
}) {
  const pill =
    tone === "emerald"
      ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
      : tone === "violet"
        ? "bg-violet-500/12 text-violet-600 dark:text-violet-400"
        : "bg-accent-soft text-accent";
  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-ink-2">{label}</span>
        <span className={cx("flex h-7 w-7 items-center justify-center rounded-lg", pill)}>{icon}</span>
      </div>
      <p className="num mt-2 text-xl font-bold tracking-tight text-ink">{value}</p>
      <p className="mt-1 text-[11px] text-ink-3">{sub}</p>
    </div>
  );
}

function Row({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className="flex justify-between">
      <span className={highlight ? "font-medium text-amber-600 dark:text-amber-400" : "text-ink-2"}>{label}</span>
      <span className={cx("num", highlight && "font-medium text-amber-600 dark:text-amber-400")}>{value}</span>
    </div>
  );
}
