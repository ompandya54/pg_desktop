import { useState } from "react";
import { Ban, FileText, Printer } from "lucide-react";
import { normalizePaymentMode } from "../services/billMath";
import { saleDue } from "../services/customers";
import { displayItemName, paymentLabel } from "../services/format";
import { printViaDialog, saveSalePdf } from "../services/printDialog";
import { printSale } from "../services/printing";
import { usePrinterStore } from "../stores/usePrinterStore";
import { useSalesStore } from "../stores/useSalesStore";
import { notify } from "../stores/useToastStore";
import type { PaymentMethod, SaleRecord } from "../types";
import { BillPreview } from "./BillPreview";
import { saleReceiptData } from "./PrintViewModal";
import { Badge, Button, cx, Modal, Select } from "./ui";

export function SaleDetailModal({
  sale,
  logoUrl,
  onUpdated,
  onClose,
}: {
  sale: SaleRecord | null;
  logoUrl: string | null;
  onUpdated?: (sale: SaleRecord) => void;
  onClose: () => void;
}) {
  const printers = usePrinterStore((s) => s.printers);
  const updatePayment = useSalesStore((s) => s.updatePayment);
  const voidSale = useSalesStore((s) => s.voidSale);
  const [voidOpen, setVoidOpen] = useState(false);
  const paper = printers.find((p) => p.isDefault)?.paperWidth ?? "58mm";
  const [busy, setBusy] = useState(false);
  const [savingPayment, setSavingPayment] = useState(false);
  if (!sale) return null;
  const hasCustomer = Boolean(sale.customerName.trim() || sale.customerPhone.trim());
  const mode = normalizePaymentMode(String(sale.paymentMethod));
  const due = saleDue(sale);
  const isSplit = mode === "Split";

  const reprint = async () => {
    setBusy(true);
    try {
      if (printers.length === 0) {
        await printViaDialog(sale, paper, logoUrl);
        return;
      }
      await printSale(sale);
      notify.success(`Bill ${sale.billNumber} reprinted`);
    } catch (e) {
      notify.error(e, "Reprint failed");
    } finally {
      setBusy(false);
    }
  };

  const changePayment = async (next: PaymentMethod) => {
    if (next === mode || savingPayment) return;
    setSavingPayment(true);
    try {
      const updated = await updatePayment(sale.id, next);
      onUpdated?.(updated);
      notify.success(`Bill ${sale.billNumber} marked as ${paymentLabel(next)}`);
    } catch (e) {
      notify.error(e, "Could not update payment");
    } finally {
      setSavingPayment(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Bill #${sale.billNumber}`}
      width="max-w-xl"
      footer={
        <>
          <Button variant="ghost" className="mr-auto text-danger" onClick={() => setVoidOpen(true)} title="Cancel this bill">
            <Ban size={15} /> Void bill
          </Button>
          <Button
            onClick={() =>
              void saveSalePdf(sale, paper)
                .then((p) => notify.success(`Saved to ${p}`))
                .catch((e) => notify.error(e, "Could not save PDF"))
            }
            title="Save receipt PDF directly to Downloads"
          >
            <FileText size={15} /> Save as PDF
          </Button>
          <Button variant="primary" disabled={busy} onClick={reprint}>
            <Printer size={15} /> Reprint
          </Button>
        </>
      }
    >
      <div
        className={cx(
          "-mx-5 -mt-4 mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-2.5 text-sm",
          due > 0 ? "bg-amber-50/70 dark:bg-amber-950/20" : "bg-surface",
        )}
      >
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-ink-2">Payment</span>
          <Badge tone={due > 0 ? "amber" : "neutral"}>{paymentLabel(mode)}</Badge>
          {isSplit && <span className="text-xs text-ink-2">{(sale.splitPayments ?? []).map((p) => `${paymentLabel(String(p.mode))} ${p.amount}`).join(" · ")}</span>}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-ink-2">{due > 0 ? "Settle as" : "Change"}</span>
          <Select
            aria-label="Payment method"
            disabled={savingPayment}
            value={mode}
            onChange={(e) => void changePayment(e.target.value as PaymentMethod)}
            className="h-8 w-40 text-xs"
          >
            {isSplit && <option value="Split">Split</option>}
            <option value="Cash">Cash</option>
            <option value="Card">Card</option>
            <option value="UPI / QR">UPI / QR</option>
            <option value="Credit / Due" disabled={!hasCustomer}>
              Due
            </option>
          </Select>
        </div>
      </div>

      {voidOpen && (
        <div className="-mx-5 -mt-4 mb-4 border-b border-red-300/60 bg-red-50 px-5 py-3 text-sm text-red-900 dark:border-red-800/60 dark:bg-red-950/30 dark:text-red-200">
          <p className="font-semibold">Void bill #{sale.billNumber}?</p>
          <p className="mt-0.5 text-xs">The bill is removed from sales and reports{due > 0 ? ", and its due comes off the khata" : ""}. This syncs to your other devices.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {[true, false].map((restock) => (
              <Button
                key={String(restock)}
                size="sm"
                variant={restock ? "danger" : "secondary"}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await voidSale(sale.id, restock);
                    notify.success(`Bill ${sale.billNumber} voided`, restock ? "Items were put back in stock." : undefined);
                    onClose();
                  } catch (e) {
                    notify.error(e, "Could not void the bill");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {restock ? "Void & return items to stock" : "Void, keep stock as is"}
              </Button>
            ))}
            <Button size="sm" variant="ghost" onClick={() => setVoidOpen(false)}>
              Keep bill
            </Button>
          </div>
        </div>
      )}

      <div className="bg-muted -mx-5 -mb-4 px-5 py-5">
        <BillPreview data={saleReceiptData(sale, logoUrl, paper)} />
        <p className="mt-3 text-center text-xs text-ink-3">
          {sale.items.length} lines · {sale.items.map((i) => displayItemName(i.name, i.variantName)).slice(0, 3).join(", ")}
          {sale.items.length > 3 ? "…" : ""}
        </p>
      </div>
    </Modal>
  );
}
