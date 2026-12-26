// Print view shown right after "Print & Save": the bill is already saved;
// this previews the receipt and lets the cashier pick a printer and print.
import { useEffect, useState } from "react";
import { CheckCircle2, FileText, Printer, Settings2 } from "lucide-react";
import { printViaDialog, saveSalePdf } from "../services/printDialog";
import { printSale } from "../services/printing";
import { formatMoney } from "../services/format";
import { useNavStore } from "../stores/useNavStore";
import { usePrinterStore } from "../stores/usePrinterStore";
import { notify } from "../stores/useToastStore";
import type { PaperWidth, SaleRecord } from "../types";
import { BillPreview, type ReceiptData } from "./BillPreview";
import { Button, Kbd, Modal, Select } from "./ui";

export function saleReceiptData(sale: SaleRecord, logoUrl: string | null | undefined, paper: PaperWidth): ReceiptData {
  return {
    shop: sale.shop,
    logoUrl,
    billNumber: sale.billNumber,
    dateIso: sale.createdAt,
    customerName: sale.customerName,
    customerPhone: sale.customerPhone,
    items: sale.items,
    subtotal: sale.subtotal,
    discount: sale.discountAmount,
    packaging: sale.packagingCharge ?? 0,
    splitPayments: sale.splitPayments ?? [],
    dueAmount: sale.khataDueAmount ?? 0,
    tableOrToken: sale.tableOrToken ?? "",
    taxLabel: sale.taxLabel,
    taxRate: sale.taxRate,
    taxInclusive: sale.taxInclusive,
    tax: sale.taxAmount,
    total: sale.totalAmount,
    paymentMethod: sale.paymentMethod,
    paper,
  };
}

export function PrintViewModal({
  sale,
  logoUrl,
  locale,
  fallbackPaper,
  onClose,
}: {
  sale: SaleRecord | null;
  logoUrl: string | null;
  locale?: string;
  fallbackPaper: PaperWidth;
  onClose: () => void;
}) {
  const printers = usePrinterStore((s) => s.printers);
  const refreshStatus = usePrinterStore((s) => s.refreshStatus);
  const go = useNavStore((s) => s.go);
  const [printerId, setPrinterId] = useState("");
  const [busy, setBusy] = useState(false);
  const [printed, setPrinted] = useState(false);

  // New sale → default printer, fresh state.
  useEffect(() => {
    if (!sale) return;
    const def = printers.find((p) => p.isDefault) ?? printers[0];
    setPrinterId(def?.id ?? "");
    setPrinted(false);
    setBusy(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sale?.id]);

  const printer = printers.find((p) => p.id === printerId);
  const paper = printer?.paperWidth ?? fallbackPaper;

  const print = async () => {
    if (!sale || busy) return;
    setBusy(true);
    try {
      if (printer) {
        await printSale(sale, printer.id);
      } else {
        // No printer set up: the system dialog still prints (or saves a PDF).
        await printViaDialog(sale, paper, logoUrl);
      }
      setPrinted(true);
      notify.success(`Bill ${sale.billNumber} printed`, formatMoney(sale.totalAmount, sale.shop.currencySymbol, locale));
      onClose();
    } catch (e) {
      notify.error(e, `Printing failed — bill ${sale.billNumber} is saved`);
      void refreshStatus();
    } finally {
      setBusy(false);
    }
  };

  // Enter / Ctrl+P print from anywhere in the view.
  useEffect(() => {
    if (!sale) return;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if ((e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) || (mod && e.key.toLowerCase() === "p")) {
        e.preventDefault();
        void print();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!sale) return null;

  return (
    <Modal
      open
      onClose={onClose}
      width="max-w-xl"
      title={
        <span className="flex items-center gap-2">
          <CheckCircle2 size={17} className="text-green-600" />
          Bill #{sale.billNumber} saved
        </span>
      }
      footer={
        <>
          <Button className="mr-auto" onClick={onClose} title="Close without printing (Esc)">
            {printed ? "Done" : "Skip printing"}
          </Button>
          <Button
            onClick={() =>
              void saveSalePdf(sale, paper)
                .then((p) => notify.success(`Saved to ${p}`))
                .catch((e) => notify.error(e, "Could not save PDF"))
            }
            title="Save receipt PDF directly to Downloads"
          >
            <FileText size={15} /> PDF
          </Button>
          <Button variant="primary" size="lg" disabled={busy} onClick={print} autoFocus>
            <Printer size={16} />
            {busy ? "Printing…" : printer ? "Print" : "Print…"}
            <span className="ml-1"><Kbd>Enter</Kbd></span>
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-sm text-ink-2">Printer</span>
          {printers.length ? (
            <Select value={printerId} onChange={(e) => setPrinterId(e.target.value)}>
              {printers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.paperWidth}
                  {p.isDefault ? " (default)" : ""}
                </option>
              ))}
            </Select>
          ) : (
            <span className="flex-1 text-sm text-ink-2">None set up — prints through the system dialog.</span>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              onClose();
              go("settings", "printers");
            }}
            title="Printer settings"
          >
            <Settings2 size={14} /> {printers.length ? "Manage" : "Add printer"}
          </Button>
        </div>
        <div className="-mx-5 -mb-4 bg-muted px-5 py-5">
          <BillPreview data={saleReceiptData(sale, logoUrl, paper)} />
        </div>
      </div>
    </Modal>
  );
}
