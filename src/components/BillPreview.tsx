// Mirrors widgets/bill_preview.dart: an on-screen thermal receipt.
// Monospace and sized in characters (32 / 48 cols) so it reads like the slip.
import { currencyPrefix, displayItemName, formatDate, formatTime, paymentLabel } from "../services/format";
import type { PaperWidth, SaleItem } from "../types";
import { cx } from "./ui";

export interface ReceiptData {
  shop: {
    name: string;
    address: string;
    phone: string;
    taxId: string;
    footerMessage: string;
    currencySymbol: string;
    hideStoreNameWithLogo: boolean;
    showOrderTokenSlip: boolean;
    taxIdLabel?: string;
    splitGstCgstSgst?: boolean;
  };
  logoUrl?: string | null;
  billNumber: string | null;
  dateIso: string;
  customerName: string;
  customerPhone: string;
  items: Pick<SaleItem, "name" | "variantName" | "quantity" | "unitPrice" | "lineTotal">[];
  subtotal: number;
  discount: number;
  packaging?: number;
  splitPayments?: { mode: string; amount: number }[];
  /** Amount left on khata. */
  dueAmount?: number;
  tableOrToken?: string;
  taxLabel: string;
  taxRate: number;
  taxInclusive: boolean;
  tax: number;
  total: number;
  paymentMethod: string;
  paper: PaperWidth;
}

const amt = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Row({ left, right, bold, className }: { left: string; right?: string; bold?: boolean; className?: string }) {
  return (
    <div className={cx("flex justify-between gap-2", bold && "font-bold", className)}>
      <span className="min-w-0 break-words">{left}</span>
      {right !== undefined && <span className="shrink-0 text-right">{right}</span>}
    </div>
  );
}

const Rule = ({ dashed = true }: { dashed?: boolean }) => (
  <div className={cx("my-1.5 border-t border-slate-400", dashed && "border-dashed")} />
);

export function BillPreview({ data, className }: { data: ReceiptData; className?: string }) {
  const cur = currencyPrefix(data.shop.currencySymbol);
  const money = (v: number) => `${cur}${amt(v)}`;
  const cols = data.paper === "80mm" ? 48 : 32;
  const totalQty = data.items.reduce((s, i) => s + i.quantity, 0);
  const showName = !(data.logoUrl && data.shop.hideStoreNameWithLogo) && data.shop.name.trim();

  return (
    <div
      className={cx("mx-auto bg-white px-4 py-5 font-mono text-[12px] leading-[1.45] text-slate-900 shadow-sm ring-1 ring-slate-200 num select-text", className)}
      style={{ width: `calc(${cols}ch + 2rem)` }}
    >
      <div className="text-center">
        {data.logoUrl && <img src={data.logoUrl} alt="" className="mx-auto mb-2 max-h-20 max-w-[60%] object-contain grayscale" />}
        {showName && <div className="text-[18px] font-bold leading-tight break-words">{data.shop.name}</div>}
        {data.shop.address.trim() && <div className="whitespace-pre-line">{data.shop.address}</div>}
        {data.shop.phone.trim() && <div>{data.shop.phone}</div>}
        {data.shop.taxId.trim() && (
          <div>
            {data.shop.taxIdLabel || (data.taxLabel.toUpperCase().includes("GST") ? "GSTIN" : "Tax ID")}: {data.shop.taxId}
          </div>
        )}
      </div>
      <Rule />
      <Row left={`Bill No: ${data.billNumber ?? "(on save)"}`} right={formatDate(data.dateIso)} bold />
      <Row left="" right={formatTime(data.dateIso)} />
      {data.tableOrToken?.trim() && <Row left={`Table/Token: ${data.tableOrToken}`} />}
      {data.customerName.trim() && <Row left={`Cust: ${data.customerName}`} right={data.customerPhone} />}
      <Rule />
      <div className="flex font-bold">
        <span className="flex-1">Item</span>
        <span className="w-[5ch] text-center">Qty</span>
        {cols === 48 && <span className="w-[11ch] text-right">Rate</span>}
        <span className="w-[11ch] text-right">Amount</span>
      </div>
      <Rule />
      {data.items.length === 0 && <div className="py-3 text-center text-slate-400">No items yet</div>}
      {data.items.map((it, i) => (
        <div key={i} className="flex items-start">
          <span className="min-w-0 flex-1 break-words pr-1">{displayItemName(it.name, it.variantName)}</span>
          <span className="w-[5ch] text-center">{it.quantity}</span>
          {cols === 48 && <span className="w-[11ch] text-right">{amt(it.unitPrice)}</span>}
          <span className="w-[11ch] text-right">{amt(it.lineTotal)}</span>
        </div>
      ))}
      <Rule />
      <Row left={`Items: ${data.items.length}  Qty: ${totalQty}`} right={money(data.subtotal)} />
      {data.discount > 0 && <Row left="Discount" right={`-${money(data.discount)}`} />}
      {(data.packaging ?? 0) > 0 && <Row left="Packaging" right={money(data.packaging ?? 0)} />}
      {data.tax > 0 &&
        (data.shop.splitGstCgstSgst && data.taxLabel.toUpperCase().includes("GST") ? (
          <>
            <Row left={`CGST (${data.taxRate / 2}%)${data.taxInclusive ? " incl." : ""}`} right={money(Math.round((data.tax / 2) * 100) / 100)} />
            <Row left={`SGST (${data.taxRate / 2}%)${data.taxInclusive ? " incl." : ""}`} right={money(Math.round((data.tax - Math.round((data.tax / 2) * 100) / 100) * 100) / 100)} />
          </>
        ) : (
          <Row left={`${data.taxLabel || "Tax"} (${data.taxRate}%)${data.taxInclusive ? " incl." : ""}`} right={money(data.tax)} />
        ))}
      <Rule />
      <Row left="TOTAL" right={money(data.total)} bold className="text-[15px]" />
      {data.splitPayments && data.splitPayments.length > 0 ? (
        data.splitPayments.map((sp) => <Row key={sp.mode} left={sp.mode === "Credit / Due" ? "Due (Khata)" : sp.mode} right={money(sp.amount)} />)
      ) : (
        <Row left="Paid by" right={paymentLabel(data.paymentMethod)} />
      )}
      {(data.dueAmount ?? 0) > 0 && (
        <>
          <Row left="Paid now" right={money(Math.max(0, data.total - (data.dueAmount ?? 0)))} />
          <Row left="Due (Khata)" right={money(data.dueAmount ?? 0)} bold />
        </>
      )}
      <Rule />
      <div className="mt-2 text-center">
        {data.shop.footerMessage.trim() && <div className="font-bold whitespace-pre-line">{data.shop.footerMessage}</div>}
        <div className="text-[11px]">Thank You!</div>
      </div>
      {data.shop.showOrderTokenSlip && data.items.length > 0 && (
        <div className="mt-4 border-t-2 border-dotted border-slate-400 pt-2 text-[11px] font-bold">
          <Row left={`TOKEN: ${data.billNumber ?? "—"} (${formatTime(data.dateIso)})`} right={`Qty: ${totalQty}`} />
          {data.items.map((it, i) => (
            <Row key={i} left={displayItemName(it.name, it.variantName)} right={`x${it.quantity}`} />
          ))}
        </div>
      )}
    </div>
  );
}
