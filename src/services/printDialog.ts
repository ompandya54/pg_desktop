// "OS print dialog" printer type: renders the receipt as a paper-width HTML
// page in a hidden iframe and opens the system print dialog. Works with any
// installed printer (or "Save as PDF").
import { invoke } from "@tauri-apps/api/core";
import { currencyPrefix, displayItemName, formatDate, formatTime, paymentLabel } from "./format";
import type { PaperWidth, SaleRecord } from "../types";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const amt = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function receiptHtml(sale: SaleRecord, paper: PaperWidth, logoUrl?: string | null): string {
  const cur = currencyPrefix(sale.shop.currencySymbol);
  const money = (v: number) => esc(`${cur}${amt(v)}`);
  const width = paper === "80mm" ? 80 : 58;
  const is80 = paper === "80mm";
  const row = (l: string, r = "", cls = "") => `<div class="row ${cls}"><span>${l}</span><span>${r}</span></div>`;
  const qty = sale.items.reduce((s, i) => s + i.quantity, 0);
  const showName = !(logoUrl && sale.shop.hideStoreNameWithLogo) && sale.shop.name.trim();
  const taxLabel = sale.taxLabel.trim() || "Tax";
  const taxRows = () => {
    if (sale.taxAmount <= 0) return "";
    const incl = sale.taxInclusive ? " incl." : "";
    if (sale.shop.splitGstCgstSgst && taxLabel.toUpperCase().includes("GST")) {
      const half = Math.round((sale.taxAmount / 2) * 100) / 100;
      const rest = Math.round((sale.taxAmount - half) * 100) / 100;
      return row(`CGST (${sale.taxRate / 2}%)${incl}`, money(half)) + row(`SGST (${sale.taxRate / 2}%)${incl}`, money(rest));
    }
    return row(`${esc(taxLabel)} (${sale.taxRate}%)${incl}`, money(sale.taxAmount));
  };
  const tokenSlip =
    sale.shop.showOrderTokenSlip && sale.items.length > 0
      ? `<div class="token">
      ${row(`TOKEN: ${esc(sale.billNumber)} (${esc(formatTime(sale.createdAt))})`, `Qty: ${qty}`, "b")}
      ${sale.items.map((i) => row(esc(displayItemName(i.name, i.variantName)), `x${i.quantity}`, "b")).join("")}
    </div>`
      : "";
  return `<!doctype html><html><head><meta charset="utf-8"><title>Bill ${esc(sale.billNumber)}</title><style>
    @page { size: ${width}mm auto; margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0 auto; padding: 3mm; width: ${width}mm; font: 11px/1.4 ui-monospace, Consolas, monospace; color: #000; background: #fff; }
    .c { text-align: center; } .b { font-weight: 700; } .big { font-size: 15px; } .pre { white-space: pre-line; }
    .row { display: flex; justify-content: space-between; gap: 6px; } .row span:last-child { text-align: right; white-space: nowrap; }
    .item { display: flex; align-items: flex-start; }
    .item .name { flex: 1; min-width: 0; overflow-wrap: anywhere; padding-right: 4px; }
    .item .qty { width: 5ch; text-align: center; flex-shrink: 0; }
    .item .num { width: 10ch; text-align: right; flex-shrink: 0; white-space: nowrap; }
    hr { border: 0; border-top: 1px dashed #000; margin: 4px 0; }
    img { max-width: 60%; max-height: 22mm; display: block; margin: 0 auto 4px; filter: grayscale(1); }
    .token { margin-top: 10px; padding-top: 6px; border-top: 2px dotted #000; font-size: 10px; }
  </style></head><body>
    <div class="c">
      ${logoUrl ? `<img src="${esc(logoUrl)}">` : ""}
      ${showName ? `<div class="b big">${esc(sale.shop.name)}</div>` : ""}
      ${sale.shop.address.trim() ? `<div class="pre">${esc(sale.shop.address)}</div>` : ""}
      ${sale.shop.phone.trim() ? `<div>${esc(sale.shop.phone)}</div>` : ""}
      ${sale.shop.taxId.trim() ? `<div>${esc(sale.shop.taxIdLabel || (taxLabel.toUpperCase().includes("GST") ? "GSTIN" : "Tax ID"))}: ${esc(sale.shop.taxId)}</div>` : ""}
    </div><hr>
    ${row(`Bill No: ${esc(sale.billNumber)}`, esc(formatDate(sale.createdAt)), "b")}
    ${row("", esc(formatTime(sale.createdAt)))}
    ${sale.tableOrToken?.trim() ? row(`Table/Token: ${esc(sale.tableOrToken)}`, "") : ""}
    ${sale.customerName.trim() ? row(`Cust: ${esc(sale.customerName)}`, esc(sale.customerPhone)) : ""}
    <hr>
    <div class="item b"><span class="name">Item</span><span class="qty">Qty</span>${is80 ? '<span class="num">Rate</span>' : ""}<span class="num">Amount</span></div>
    <hr>
    ${sale.items.map((i) => `<div class="item"><span class="name">${esc(displayItemName(i.name, i.variantName))}</span><span class="qty">${i.quantity}</span>${is80 ? `<span class="num">${amt(i.unitPrice)}</span>` : ""}<span class="num">${amt(i.lineTotal)}</span></div>`).join("")}
    <hr>
    ${row(`Items: ${sale.items.length}  Qty: ${qty}`, money(sale.subtotal))}
    ${sale.discountAmount > 0 ? row("Discount", `-${money(sale.discountAmount)}`) : ""}
    ${(sale.packagingCharge ?? 0) > 0 ? row("Packaging", money(sale.packagingCharge ?? 0)) : ""}
    ${taxRows()}
    <hr>${row("TOTAL", money(sale.totalAmount), "b big")}
    ${sale.splitPayments?.length ? sale.splitPayments.map((sp) => row(sp.mode === "Credit / Due" ? "Due (Khata)" : esc(sp.mode), money(sp.amount))).join("") : row("Paid by", esc(paymentLabel(String(sale.paymentMethod))))}
    ${(sale.khataDueAmount ?? 0) > 0 ? row("Paid now", money(Math.max(0, sale.totalAmount - (sale.khataDueAmount ?? 0)))) + row("Due (Khata)", money(sale.khataDueAmount ?? 0), "b") : ""}<hr>
    ${sale.shop.footerMessage.trim() ? `<div class="c b pre">${esc(sale.shop.footerMessage)}</div>` : ""}
    <div class="c">Thank You!</div>
    ${tokenSlip}
  </body></html>`;
}

function waitForImages(root: ParentNode, timeoutMs = 1000): Promise<void> {
  const imgs = Array.from(root.querySelectorAll("img")).filter((img) => !img.complete);
  if (imgs.length === 0) return Promise.resolve();
  return new Promise((resolve) => {
    let remaining = imgs.length;
    const timer = setTimeout(resolve, timeoutMs);
    const onDone = () => {
      if (--remaining <= 0) {
        clearTimeout(timer);
        resolve();
      }
    };
    for (const img of imgs) {
      img.addEventListener("load", onDone, { once: true });
      img.addEventListener("error", onDone, { once: true });
    }
  });
}

/**
 * Prints an HTML document using top-level `window.print()` with `@media print`
 * isolation so macOS WKWebView / Windows WebView2 open the native print / Save as PDF dialog reliably.
 */
export async function printHtmlViaWindow(html: string): Promise<void> {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    await invoke("open_print_preview", { html });
    return;
  }

  return new Promise((resolve) => {
    document.getElementById("rp-print-sheet")?.remove();
    document.getElementById("rp-print-style")?.remove();

    const parsed = new DOMParser().parseFromString(html, "text/html");
    const rawCss = Array.from(parsed.querySelectorAll("style"))
      .map((s) => s.textContent ?? "")
      .join("\n")
      .replace(/\bbody\s*\{/g, "#rp-print-sheet {");

    const styleEl = document.createElement("style");
    styleEl.id = "rp-print-style";
    styleEl.textContent = `
      #rp-print-sheet { display: none; }
      @media print {
        html, body { margin: 0 !important; padding: 0 !important; height: auto !important; background: #fff !important; }
        body > *:not(#rp-print-sheet) { display: none !important; }
        #rp-print-sheet { display: block !important; }
        ${rawCss}
      }
    `;

    const sheet = document.createElement("div");
    sheet.id = "rp-print-sheet";
    sheet.innerHTML = parsed.body.innerHTML;

    document.head.appendChild(styleEl);
    document.body.appendChild(sheet);

    const prevTitle = document.title;
    const docTitle = parsed.title.trim();
    if (docTitle) document.title = docTitle;

    let settled = false;
    let removed = false;
    const cleanup = () => {
      if (removed) return;
      removed = true;
      window.removeEventListener("afterprint", onAfterPrint);
      if (docTitle) document.title = prevTitle;
      sheet.remove();
      styleEl.remove();
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const onAfterPrint = () => {
      finish();
      setTimeout(cleanup, 300);
    };

    window.addEventListener("afterprint", onAfterPrint);

    void waitForImages(sheet).then(() => {
      requestAnimationFrame(() => {
        window.focus();
        window.print();
        setTimeout(finish, 1500);
        setTimeout(cleanup, 60_000);
      });
    });
  });
}

/** Opens the system print dialog for the receipt. Resolves once the dialog closes. */
export function printViaDialog(sale: SaleRecord, paper: PaperWidth, logoUrl?: string | null): Promise<void> {
  return printHtmlViaWindow(receiptHtml(sale, paper, logoUrl));
}

/** Auto-saves the receipt PDF directly to the user's Downloads folder and returns the saved path. */
export async function saveSalePdf(sale: SaleRecord, paper: PaperWidth): Promise<string> {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    return invoke<string>("save_sale_pdf", { saleId: sale.id, paper });
  }
  await printHtmlViaWindow(receiptHtml(sale, paper));
  return `Bill-${sale.billNumber}.pdf`;
}

export interface StatementPdfInput {
  shopName: string;
  shopAddress: string;
  shopPhone: string;
  customerName: string;
  customerPhone: string;
  rangeLabel: string;
  billCount: number;
  periodSpent: string;
  pendingDue: string;
  bills: { billNumber: string; date: string; paymentLabel: string; amount: string }[];
}

export interface DuesReportPdfInput {
  shopName: string;
  shopPhone: string;
  totalDue: string;
  rows: { name: string; phone: string; billCount: number; totalSpent: string; pendingDue: string }[];
}

export async function saveStatementPdf(input: StatementPdfInput): Promise<string> {
  return invoke<string>("save_statement_pdf", { input });
}

export async function saveDuesReportPdf(input: DuesReportPdfInput): Promise<string> {
  return invoke<string>("save_dues_report_pdf", { input });
}

export interface SalesStatementPdfInput {
  shopName: string;
  shopPhone: string;
  periodLabel: string;
  billCount: number;
  totalRevenue: string;
  totalProfit: string;
  paymentSummary: string;
  bills: { billNumber: string; date: string; customer: string; paymentLabel: string; amount: string }[];
}

export async function saveSalesStatementPdf(input: SalesStatementPdfInput): Promise<string> {
  return invoke<string>("save_sales_statement_pdf", { input });
}
