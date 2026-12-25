// One entry point for "print this sale" regardless of printer type.
import { api } from "./api";
import { printViaDialog } from "./printDialog";
import type { SaleRecord } from "../types";
import { usePrinterStore } from "../stores/usePrinterStore";
import { useShopStore } from "../stores/useShopStore";

export async function printSale(sale: SaleRecord, printerId?: string): Promise<void> {
  const { printers } = usePrinterStore.getState();
  const printer = printerId ? printers.find((p) => p.id === printerId) : printers.find((p) => p.isDefault) ?? printers[0];
  if (!printer) {
    throw { code: "NOT_FOUND", message: "No printer set up yet. Add one in Settings → Printers." };
  }
  if (printer.connectionType === "os") {
    const { logoUrl, profile } = useShopStore.getState();
    return printViaDialog(sale, printer.paperWidth ?? profile?.paperWidth ?? "58mm", logoUrl);
  }
  await api.printSale(sale.id, printer.id);
}
