import { useState } from "react";
import { FileText, Printer } from "lucide-react";
import { displayItemName, PAYMENT_LABELS } from "../services/format";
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
  const paper = printers.find((p) => p.isDefault)?.paperWidth ?? "58mm";
  const [busy, setBusy] = useState(false);
  const [savingPayment, setSavingPayment] = useState(false);
  if (!sale) return null;
  const hasCustomer = Boolean(sale.customerName.trim() || sale.customerPhone.trim());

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
    if (next === sale.paymentMethod || savingPayment) return;
    setSavingPayment(true);
    try {
      const updated = await updatePayment(sale.id, next);
      onUpdated?.(updated);
      notify.success(`Bill ${sale.billNumber} marked as ${PAYMENT_LABELS[next] ?? next}`);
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
          sale.paymentMethod === "credit" ? "bg-amber-50/70 dark:bg-amber-950/20" : "bg-surface",
        )}
      >
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-ink-2">Payment</span>
          <Badge tone={sale.paymentMethod === "credit" ? "amber" : "neutral"}>
            {PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod}
          </Badge>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-ink-2">{sale.paymentMethod === "credit" ? "Settle as" : "Change"}</span>
          <Select
            aria-label="Payment method"
            disabled={savingPayment}
            value={sale.paymentMethod}
            onChange={(e) => void changePayment(e.target.value as PaymentMethod)}
            className="h-8 w-40 text-xs"
          >
            <option value="cash">Cash</option>
            <option value="card">Card</option>
            <option value="upi">UPI / Online</option>
            <option value="credit" disabled={!hasCustomer}>
              Due
            </option>
          </Select>
        </div>
      </div>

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
