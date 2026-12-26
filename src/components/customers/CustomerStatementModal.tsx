import { useMemo, useState } from "react";
import { Copy, FileText, Printer } from "lucide-react";
import { Badge, Button, cx, Input, Modal } from "../ui";
import { formatDate, formatMoney, paymentLabel } from "../../services/format";
import { printHtmlViaWindow, saveStatementPdf } from "../../services/printDialog";
import { notify } from "../../stores/useToastStore";
import { saleDue, type CustomerRecord } from "../../services/customers";
import type { ShopProfile } from "../../types";

type RangePreset = "all" | "this_month" | "last_month" | "custom";

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function monthRange(offsetMonths: number): { from: string; to: string } {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() + offsetMonths, 1);
  const end = new Date(now.getFullYear(), now.getMonth() + offsetMonths + 1, 0);
  return { from: toIsoDate(start), to: toIsoDate(end) };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function CustomerStatementModal({
  open,
  onClose,
  customer,
  shop,
}: {
  open: boolean;
  onClose: () => void;
  customer: CustomerRecord | null;
  shop: ShopProfile;
}) {
  const [preset, setPreset] = useState<RangePreset>("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [savingPdf, setSavingPdf] = useState(false);

  const filteredBills = useMemo(() => {
    if (!customer) return [];
    return customer.bills.filter((b) => {
      if (fromDate && b.billDate < fromDate) return false;
      if (toDate && b.billDate > toDate) return false;
      return true;
    });
  }, [customer, fromDate, toDate]);

  if (!customer) return null;

  const money = (v: number) => formatMoney(v, shop.currencySymbol, shop.locale);
  const periodSpent = filteredBills.reduce((sum, b) => sum + b.totalAmount, 0);
  const rangeLabel =
    preset === "all" && !fromDate && !toDate
      ? "All Time"
      : `${fromDate || "Start"} to ${toDate || "Today"}`;

  const selectPreset = (next: RangePreset) => {
    setPreset(next);
    if (next === "all") {
      setFromDate("");
      setToDate("");
    } else if (next === "this_month") {
      const r = monthRange(0);
      setFromDate(r.from);
      setToDate(r.to);
    } else if (next === "last_month") {
      const r = monthRange(-1);
      setFromDate(r.from);
      setToDate(r.to);
    }
  };

  const buildTextSummary = () => {
    const lines = [
      `${shop.name} — Customer Statement (${rangeLabel})`,
      `Customer: ${customer.name}${customer.phone ? ` (${customer.phone})` : ""}`,
      `Date: ${new Date().toLocaleDateString()}`,
      `Bills in Period: ${filteredBills.length}`,
      `Period Spend: ${money(periodSpent)}`,
      `Pending Due: ${money(customer.creditAmount)}`,
      "",
      "Bills:",
      ...filteredBills.slice(0, 20).map(
        (b) =>
          `• #${b.billNumber} (${formatDate(b.createdAt, shop.locale)}) — ${money(b.totalAmount)} [${paymentLabel(String(b.paymentMethod))}]`,
      ),
    ];
    return lines.join("\n");
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(buildTextSummary());
      notify.success("Statement copied to clipboard");
    } catch {
      notify.error("Could not copy statement");
    }
  };

  const handleSavePdf = async () => {
    setSavingPdf(true);
    try {
      const savedPath = await saveStatementPdf({
        shopName: shop.name,
        shopAddress: shop.address,
        shopPhone: shop.phone,
        customerName: customer.name,
        customerPhone: customer.phone,
        rangeLabel,
        billCount: filteredBills.length,
        periodSpent: money(periodSpent),
        pendingDue: money(customer.creditAmount),
        bills: filteredBills.map((b) => ({
          billNumber: b.billNumber,
          date: formatDate(b.createdAt, shop.locale),
          paymentLabel: paymentLabel(String(b.paymentMethod)),
          amount: money(b.totalAmount),
        })),
      });
      notify.success(`Saved to ${savedPath}`);
    } catch (e) {
      notify.error(e, "Could not save statement PDF");
    } finally {
      setSavingPdf(false);
    }
  };

  const handlePrint = () => {
    const rows = filteredBills
      .map(
        (b) => `
        <tr>
          <td>#${escapeHtml(b.billNumber)}</td>
          <td>${escapeHtml(formatDate(b.createdAt, shop.locale))}</td>
          <td>${escapeHtml(paymentLabel(String(b.paymentMethod)))}</td>
          <td style="text-align:right;font-weight:600;">${escapeHtml(money(b.totalAmount))}</td>
        </tr>`,
      )
      .join("");

    const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Statement - ${escapeHtml(customer.name)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; padding: 28px; max-width: 760px; margin: 0 auto; }
    h1 { margin: 0 0 4px; font-size: 20px; }
    .muted { color: #64748b; font-size: 12px; margin: 2px 0; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 18px 0; }
    .box { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; }
    .box .lbl { font-size: 11px; color: #64748b; }
    .box .val { font-size: 16px; font-weight: 700; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 8px 6px; text-align: left; }
    th { font-size: 11px; text-transform: uppercase; color: #64748b; }
  </style>
</head>
<body>
  <h1>${escapeHtml(shop.name)}</h1>
  ${shop.address ? `<p class="muted">${escapeHtml(shop.address)}</p>` : ""}
  ${shop.phone ? `<p class="muted">Phone: ${escapeHtml(shop.phone)}</p>` : ""}
  <hr style="border:none;border-top:1px solid #e2e8f0;margin:14px 0;" />
  <p style="margin:0;font-size:14px;font-weight:600;">Customer Statement: ${escapeHtml(customer.name)}</p>
  ${customer.phone ? `<p class="muted">Phone: ${escapeHtml(customer.phone)}</p>` : ""}
  <p class="muted">Period: ${escapeHtml(rangeLabel)} · Generated on ${escapeHtml(new Date().toLocaleString())}</p>
  <div class="grid">
    <div class="box"><div class="lbl">Bills in Period</div><div class="val">${filteredBills.length}</div></div>
    <div class="box"><div class="lbl">Period Spend</div><div class="val">${escapeHtml(money(periodSpent))}</div></div>
    <div class="box"><div class="lbl">Pending Due</div><div class="val" style="color:${customer.creditAmount > 0 ? "#b45309" : "#059669"};">${escapeHtml(money(customer.creditAmount))}</div></div>
  </div>
  <table>
    <thead><tr><th>Bill #</th><th>Date</th><th>Payment</th><th style="text-align:right;">Amount</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`;

    void printHtmlViaWindow(html);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      width="max-w-2xl"
      title={
        <span className="flex items-center gap-2">
          <FileText size={16} className="text-accent" />
          Customer Statement · {customer.name}
        </span>
      }
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void handleCopy()}>
            <Copy size={14} /> Copy Summary
          </Button>
          <Button variant="secondary" size="sm" onClick={handlePrint}>
            <Printer size={14} /> Print
          </Button>
          <Button variant="primary" size="sm" disabled={savingPdf} onClick={() => void handleSavePdf()}>
            <FileText size={14} /> {savingPdf ? "Saving…" : "Save PDF"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface p-2.5">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ["all", "All Time"],
                ["this_month", "This Month"],
                ["last_month", "Last Month"],
                ["custom", "Custom"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => selectPreset(key)}
                className={cx(
                  "h-7 rounded-md px-2.5 text-xs font-medium transition-colors",
                  preset === key ? "bg-accent-soft text-accent" : "text-ink-2 hover:bg-muted",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5 text-xs">
            <Input
              type="date"
              aria-label="From date"
              value={fromDate}
              onChange={(e) => {
                setPreset("custom");
                setFromDate(e.target.value);
              }}
              className="h-7 w-34 text-xs"
            />
            <span className="text-ink-3">to</span>
            <Input
              type="date"
              aria-label="To date"
              value={toDate}
              onChange={(e) => {
                setPreset("custom");
                setToDate(e.target.value);
              }}
              className="h-7 w-34 text-xs"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-line bg-canvas p-3">
          <div>
            <p className="text-sm font-semibold text-ink">{shop.name}</p>
            {shop.address && <p className="text-xs text-ink-3">{shop.address}</p>}
            {shop.phone && <p className="text-xs text-ink-3">Phone: {shop.phone}</p>}
          </div>
          <div className="text-right">
            <p className="text-sm font-semibold text-ink">{customer.name}</p>
            {customer.phone && <p className="text-xs text-ink-3">{customer.phone}</p>}
            <p className="text-[11px] text-ink-3">{rangeLabel}</p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div className="rounded-lg border border-line bg-surface p-3">
            <p className="text-[11px] text-ink-3">Bills in Period</p>
            <p className="num text-lg font-bold text-ink">{filteredBills.length}</p>
          </div>
          <div className="rounded-lg border border-line bg-surface p-3">
            <p className="text-[11px] text-ink-3">Period Spend</p>
            <p className="num text-lg font-bold text-ink">{money(periodSpent)}</p>
          </div>
          <div className="rounded-lg border border-line bg-surface p-3">
            <p className="text-[11px] text-ink-3">Pending Due</p>
            <p className={`num text-lg font-bold ${customer.creditAmount > 0 ? "text-amber-600" : "text-emerald-600"}`}>
              {money(customer.creditAmount)}
            </p>
          </div>
        </div>

        <div className="max-h-64 overflow-y-auto rounded-lg border border-line">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-muted text-[11px] uppercase text-ink-3">
              <tr>
                <th className="px-3 py-2">Bill #</th>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Payment</th>
                <th className="px-3 py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filteredBills.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-ink-3">
                    No bills found in this date range.
                  </td>
                </tr>
              ) : (
                filteredBills.map((b) => (
                  <tr key={b.id}>
                    <td className="num px-3 py-2 font-medium text-ink">#{b.billNumber}</td>
                    <td className="px-3 py-2 text-ink-2">{formatDate(b.createdAt, shop.locale)}</td>
                    <td className="px-3 py-2">
                      <Badge tone={saleDue(b) > 0 ? "amber" : "neutral"}>
                        {paymentLabel(String(b.paymentMethod))}
                        {saleDue(b) > 0 && saleDue(b) < b.totalAmount ? ` · Due ${money(saleDue(b))}` : ""}
                      </Badge>
                    </td>
                    <td className="num px-3 py-2 text-right font-semibold text-ink">{money(b.totalAmount)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
}
