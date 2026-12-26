import { useEffect, useMemo, useState } from "react";
import { Banknote, FileText, MessageCircle, Pencil, Phone, Plus, Printer, Receipt, RotateCcw, Search, Trash2, Users } from "lucide-react";
import { BillPreview } from "../components/BillPreview";
import { CustomerStatementModal } from "../components/customers/CustomerStatementModal";
import { saleReceiptData } from "../components/PrintViewModal";
import { SaleDetailModal } from "../components/SaleDetailModal";
import { Badge, Button, cx, EmptyState, Input, Select } from "../components/ui";
import { api } from "../services/api";
import { confirmAction } from "../services/confirm";
import { normalizePaymentMode } from "../services/billMath";
import { matchesCustomerQuery, saleDue } from "../services/customers";
import { displayItemName, formatDate, formatMoney, formatTime, paymentLabel } from "../services/format";
import { saveDuesReportPdf, saveSalePdf } from "../services/printDialog";
import { printSale } from "../services/printing";
import { useBillStore } from "../stores/useBillStore";
import { useSyncStore } from "../stores/useSyncStore";
import { useCustomerStore } from "../stores/useCustomerStore";
import { useNavStore } from "../stores/useNavStore";
import { usePrinterStore } from "../stores/usePrinterStore";
import { useSalesStore } from "../stores/useSalesStore";
import { useShopStore } from "../stores/useShopStore";
import { notify } from "../stores/useToastStore";
import type { PaymentMethod, SaleRecord } from "../types";

type CustomerFilter = "all" | "credit";

export function CustomersPage() {
  const { customers, loading, load } = useCustomerStore();
  const updateSalePayment = useSalesStore((s) => s.updatePayment);
  const shop = useShopStore((s) => s.profile)!;
  const logoUrl = useShopStore((s) => s.logoUrl);
  const printers = usePrinterStore((s) => s.printers);
  const go = useNavStore((s) => s.go);
  const setCustomer = useBillStore((s) => s.setCustomer);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<CustomerFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedBillId, setSelectedBillId] = useState<string | null>(null);
  const [modalSale, setModalSale] = useState<SaleRecord | null>(null);
  const [printing, setPrinting] = useState(false);
  const [updatingBillId, setUpdatingBillId] = useState<string | null>(null);
  const [receivingOpen, setReceivingOpen] = useState(false);
  const [receiveAmount, setReceiveAmount] = useState("");
  const [receivingBusy, setReceivingBusy] = useState(false);
  const [editingOpen, setEditingOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editingBusy, setEditingBusy] = useState(false);
  const [statementOpen, setStatementOpen] = useState(false);

  useEffect(() => {
    void load().catch((e) => notify.error(e));
  }, [load]);

  const creditCustomers = useMemo(
    () => customers.filter((c) => c.creditAmount > 0),
    [customers],
  );

  const totalCredit = useMemo(
    () => creditCustomers.reduce((sum, c) => sum + c.creditAmount, 0),
    [creditCustomers],
  );

  const filtered = useMemo(() => {
    const base = filter === "credit" ? creditCustomers : customers;
    if (!search.trim()) return base;
    return base.filter((c) => matchesCustomerQuery(c, search));
  }, [customers, creditCustomers, filter, search]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedId) ?? null,
    [customers, selectedId],
  );

  const activeBill = useMemo(() => {
    if (!selectedCustomer) return null;
    return selectedCustomer.bills.find((b) => b.id === selectedBillId) ?? selectedCustomer.bills[0] ?? null;
  }, [selectedCustomer, selectedBillId]);

  const money = (v: number) => formatMoney(v, shop.currencySymbol, shop.locale);
  const paper = printers.find((p) => p.isDefault)?.paperWidth ?? shop.paperWidth;

  const selectCustomer = (id: string, firstBillId?: string) => {
    setSelectedId(id);
    setSelectedBillId(firstBillId ?? null);
  };

  const reprint = async (sale: SaleRecord) => {
    setPrinting(true);
    try {
      await printSale(sale);
      notify.success(`Bill ${sale.billNumber} reprinted`);
    } catch (e) {
      notify.error(e, "Reprint failed");
    } finally {
      setPrinting(false);
    }
  };

  const changeBillPayment = async (sale: SaleRecord, next: PaymentMethod) => {
    if (next === sale.paymentMethod || updatingBillId) return;
    setUpdatingBillId(sale.id);
    try {
      const updated = await updateSalePayment(sale.id, next);
      if (modalSale?.id === sale.id) setModalSale(updated);
      notify.success(`Bill ${sale.billNumber} marked as ${paymentLabel(next)}`);
    } catch (e) {
      notify.error(e, "Could not update payment");
    } finally {
      setUpdatingBillId(null);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-surface px-5">
        <h1 className="text-base font-semibold">Customers</h1>
        <div className="ml-2 flex gap-1">
          <button
            type="button"
            onClick={() => setFilter("all")}
            className={cx("h-7 rounded-md px-2.5 text-xs font-medium", filter === "all" ? "bg-accent-soft text-accent" : "text-ink-2 hover:bg-muted")}
          >
            All <span className="num ml-0.5 text-ink-3">{customers.length}</span>
          </button>
          <button
            type="button"
            onClick={() => setFilter("credit")}
            className={cx("h-7 rounded-md px-2.5 text-xs font-medium", filter === "credit" ? "bg-accent-soft text-accent" : "text-ink-2 hover:bg-muted")}
          >
            Due <span className="num ml-0.5 text-ink-3">{creditCustomers.length}</span>
          </button>
        </div>
        {totalCredit > 0 && (
          <>
            <Badge tone="amber">Pending: {money(totalCredit)}</Badge>
            <Button
              size="sm"
              onClick={() =>
                void saveDuesReportPdf({
                  shopName: shop.name,
                  shopPhone: shop.phone,
                  totalDue: money(totalCredit),
                  rows: creditCustomers.map((c) => ({
                    name: c.name,
                    phone: c.phone,
                    billCount: c.billCount,
                    totalSpent: money(c.totalSpent),
                    pendingDue: money(c.creditAmount),
                  })),
                })
                  .then((p) => notify.success(`Saved to ${p}`))
                  .catch((e) => notify.error(e, "Could not export dues PDF"))
              }
              title="Save all customers with pending dues to Downloads"
            >
              <FileText size={13} /> Export Dues PDF
            </Button>
          </>
        )}
        <div className="ml-auto relative w-64">
          <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name or phone…"
            className="pl-8"
          />
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Left: customers list */}
        <section className="flex w-72 shrink-0 flex-col border-r border-line bg-surface lg:w-80">
          {filtered.length === 0 ? (
            <EmptyState
              icon={<Users size={26} />}
              title={
                loading
                  ? "Loading…"
                  : filter === "credit" && customers.length > 0
                    ? "No pending Due"
                    : customers.length === 0
                      ? "No customers yet"
                      : "No matching customers"
              }
            >
              {customers.length === 0 && !loading && (
                <span>Add a customer on the Billing screen to see their bills here.</span>
              )}
            </EmptyState>
          ) : (
            <div className="min-h-0 flex-1 divide-y divide-line overflow-y-auto">
              {filtered.map((c) => {
                const active = selectedCustomer?.id === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => selectCustomer(c.id, c.bills[0]?.id)}
                    className={cx(
                      "flex w-full flex-col gap-1 px-4 py-3 text-left transition-colors",
                      active ? "bg-accent-soft" : "hover:bg-muted/60",
                    )}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className={cx("truncate text-sm font-medium", active ? "text-accent" : "text-ink")}>
                        {c.name}
                      </span>
                      <span className="num shrink-0 text-xs font-semibold text-ink">{money(c.totalSpent)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-xs text-ink-2">
                      <span className="num truncate">
                        {c.phone || <span className="text-ink-3">No phone</span>}
                      </span>
                      <span className="num shrink-0 text-ink-3">
                        {c.billCount} {c.billCount === 1 ? "bill" : "bills"}
                      </span>
                    </div>
                    {c.creditAmount > 0 && (
                      <div className="mt-0.5 flex items-center justify-between">
                        <Badge tone="amber">
                          Due · {money(c.creditAmount)}
                        </Badge>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: selected customer's bills + inline receipt preview on xl */}
        <section className="flex min-w-0 flex-1 flex-col">
          {!selectedCustomer ? (
            <EmptyState icon={<Receipt size={28} />} title="Select a customer">
              Click any customer from the list to view their bills and receipts.
            </EmptyState>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-5 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-base font-semibold">{selectedCustomer.name}</h2>
                    {selectedCustomer.creditAmount > 0 && (
                      <Badge tone="amber">
                        Due: {money(selectedCustomer.creditAmount)} ({selectedCustomer.creditCount})
                      </Badge>
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-ink-2">
                    {selectedCustomer.phone && (
                      <span className="num inline-flex items-center gap-1">
                        <Phone size={12} className="text-ink-3" />
                        {selectedCustomer.phone}
                      </span>
                    )}
                    <span className="num">
                      {selectedCustomer.billCount} {selectedCustomer.billCount === 1 ? "bill" : "bills"} · Total {money(selectedCustomer.totalSpent)}
                    </span>
                    <span className="text-ink-3">Last bill {formatDate(selectedCustomer.lastBillAt, shop.locale)}</span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {selectedCustomer.creditAmount > 0 && (
                    <>
                      <Button
                        size="sm"
                        onClick={() => {
                          setReceiveAmount(String(selectedCustomer.creditAmount));
                          setReceivingOpen((v) => !v);
                        }}
                      >
                        <Banknote size={14} /> Receive payment
                      </Button>
                      {selectedCustomer.phone && (
                        <Button
                          size="sm"
                          onClick={() => {
                            const digits = selectedCustomer.phone.replace(/[^\d]/g, "");
                            const msg = `Hi ${selectedCustomer.name}, gentle reminder from ${shop.name}: your pending due balance is ${money(selectedCustomer.creditAmount)}. Thank you!`;
                            void api
                              .openExternalUrl(`https://wa.me/${digits}?text=${encodeURIComponent(msg)}`)
                              .catch((e) => notify.error(e));
                          }}
                        >
                          <MessageCircle size={14} /> WhatsApp reminder
                        </Button>
                      )}
                    </>
                  )}
                  <Button
                    size="sm"
                    onClick={() => {
                      setEditName(selectedCustomer.name);
                      setEditPhone(selectedCustomer.phone);
                      setEditingOpen((v) => !v);
                    }}
                  >
                    <Pencil size={14} /> Edit
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => setStatementOpen(true)}
                  >
                    <FileText size={14} /> Statement
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={async () => {
                      if (selectedCustomer.creditAmount > 0) {
                        notify.warning(
                          "Pending due exists",
                          "Settle this customer's pending due before deleting.",
                        );
                        return;
                      }
                      const ok = await confirmAction(
                        `Delete customer "${selectedCustomer.name}"? Their past bills will remain in Sales without customer details.`,
                        { okLabel: "Delete Customer", danger: true },
                      );
                      if (!ok) return;
                      try {
                        await api.deleteCustomer(selectedCustomer.name, selectedCustomer.phone);
                        await Promise.all([load(), useSalesStore.getState().load()]);
                        setSelectedId(null);
                        notify.success(`Deleted ${selectedCustomer.name}`);
                      } catch (e) {
                        notify.error(e, "Could not delete customer");
                      }
                    }}
                  >
                    <Trash2 size={14} /> Delete
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setCustomer(selectedCustomer.name, selectedCustomer.phone);
                      go("pos");
                    }}
                  >
                    <Plus size={14} /> New bill
                  </Button>
                </div>
              </div>

              {editingOpen && (
                <form
                  className="flex flex-wrap items-center gap-2 border-b border-line bg-accent-soft/40 px-5 py-2.5 text-xs"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const cleanName = editName.trim();
                    const cleanPhone = editPhone.trim();
                    if (!cleanName && !cleanPhone) {
                      notify.error("Enter a customer name or phone number.");
                      return;
                    }
                    setEditingBusy(true);
                    try {
                      await api.renameCustomer(
                        selectedCustomer.name,
                        selectedCustomer.phone,
                        cleanName,
                        cleanPhone,
                      );
                      await Promise.all([load(), useSalesStore.getState().load()]);
                      const nextKey = cleanPhone
                        ? `p:${cleanPhone.replace(/[\s\-()]+/g, "").toLowerCase()}`
                        : `n:${cleanName.replace(/\s+/g, " ").toLowerCase()}`;
                      setSelectedId(nextKey);
                      setEditingOpen(false);
                      notify.success("Customer updated");
                    } catch (err) {
                      notify.error(err, "Could not update customer");
                    } finally {
                      setEditingBusy(false);
                    }
                  }}
                >
                  <span className="font-medium text-ink">Edit customer:</span>
                  <Input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder="Customer name"
                    className="h-8 w-44 text-xs"
                  />
                  <Input
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    placeholder="Phone number"
                    className="h-8 w-40 text-xs"
                  />
                  <Button type="submit" variant="primary" size="sm" disabled={editingBusy}>
                    {editingBusy ? "Saving…" : "Save"}
                  </Button>
                  <Button type="button" size="sm" onClick={() => setEditingOpen(false)}>
                    Cancel
                  </Button>
                </form>
              )}

              {receivingOpen && selectedCustomer.creditAmount > 0 && (
                <form
                  className="flex flex-wrap items-center gap-2 border-b border-line bg-amber-50/70 px-5 py-2.5 text-xs dark:bg-amber-950/30"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const amt = Number(receiveAmount);
                    if (!Number.isFinite(amt) || amt <= 0) {
                      notify.error("Enter a valid payment amount.");
                      return;
                    }
                    setReceivingBusy(true);
                    try {
                      const res = await api.receiveCustomerPayment(
                        selectedCustomer.name,
                        selectedCustomer.phone,
                        amt,
                      );
                      await load();
                      useSyncStore.getState().scheduleSync();
                      setReceivingOpen(false);
                      notify.success(
                        `Received ${money(res.amountApplied)}`,
                        res.dueAfter > 0 ? `Remaining due: ${money(res.dueAfter)}` : "Khata fully settled",
                      );
                    } catch (err) {
                      notify.error(err, "Could not record payment");
                    } finally {
                      setReceivingBusy(false);
                    }
                  }}
                >
                  <span className="font-medium text-ink">Receive payment (FIFO):</span>
                  <Input
                    type="number"
                    min={0.01}
                    max={selectedCustomer.creditAmount}
                    step="any"
                    value={receiveAmount}
                    onChange={(e) => setReceiveAmount(e.target.value)}
                    className="num h-7 w-32"
                  />
                  <Button type="submit" variant="primary" size="sm" disabled={receivingBusy}>
                    {receivingBusy ? "Saving..." : "Apply"}
                  </Button>
                  <Button type="button" size="sm" onClick={() => setReceivingOpen(false)}>
                    Cancel
                  </Button>
                </form>
              )}

              <div className="grid min-h-0 flex-1 grid-cols-1 xl:grid-cols-[1fr_340px]">
                {/* Bills list */}
                <div className="min-h-0 overflow-y-auto p-4">
                  <div className="space-y-2">
                    {selectedCustomer.bills.map((b) => {
                      const isCurrent = activeBill?.id === b.id;
                      const isCredit = saleDue(b) > 0 && normalizePaymentMode(String(b.paymentMethod)) === "Credit / Due";
                      const itemCount = b.items.reduce((sum, i) => sum + i.quantity, 0);
                      const itemsPreview = b.items
                        .map((i) => `${displayItemName(i.name, i.variantName)} ×${i.quantity}`)
                        .join(", ");
                      return (
                        <div
                          key={b.id}
                          onClick={() => {
                            setSelectedBillId(b.id);
                            if (typeof window !== "undefined" && !window.matchMedia("(min-width: 1280px)").matches) {
                              setModalSale(b);
                            }
                          }}
                          className={cx(
                            "cursor-pointer rounded-lg border bg-surface p-3.5 transition-colors",
                            isCurrent ? "border-accent ring-1 ring-accent/25" : "border-line hover:border-ink-3",
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="num text-sm font-semibold">Bill #{b.billNumber}</span>
                              <Badge tone={isCredit ? "amber" : "neutral"}>
                                {paymentLabel(String(b.paymentMethod))}
                              </Badge>
                            </div>
                            <span className="num text-sm font-semibold">{money(b.totalAmount)}</span>
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-ink-2">
                            <span className="num">
                              {formatDate(b.createdAt, shop.locale)} · {formatTime(b.createdAt, shop.locale)}
                            </span>
                            <span className="num text-ink-3">
                              {itemCount} {itemCount === 1 ? "item" : "items"}
                            </span>
                          </div>
                          {itemsPreview && (
                            <p className="mt-1.5 truncate text-xs text-ink-2" title={itemsPreview}>
                              {itemsPreview}
                            </p>
                          )}
                          <div
                            className={cx(
                              "mt-2.5 flex flex-wrap items-center justify-end gap-2",
                              !isCredit && "xl:hidden",
                            )}
                            onClick={(e) => e.stopPropagation()}
                          >
                            {isCredit && (
                              <Select
                                aria-label={`Settle bill ${b.billNumber}`}
                                disabled={updatingBillId === b.id}
                                value="Credit / Due"
                                onChange={(e) => void changeBillPayment(b, e.target.value as PaymentMethod)}
                                className="h-7 w-40 text-xs"
                              >
                                <option value="Credit / Due">Due</option>
                                <option value="Cash">Mark paid · Cash</option>
                                <option value="Card">Mark paid · Card</option>
                                <option value="UPI / QR">Mark paid · UPI / QR</option>
                              </Select>
                            )}
                            <Button
                              size="sm"
                              onClick={() => {
                                useBillStore.getState().loadFromSale(b);
                                go("pos");
                                notify.success(`Loaded ${b.items.length} item(s) from Bill #${b.billNumber}`);
                              }}
                            >
                              <RotateCcw size={12} /> Repeat
                            </Button>
                            <Button
                              size="sm"
                              className="xl:hidden"
                              onClick={() => setModalSale(b)}
                            >
                              View bill
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Inline receipt preview on xl screens */}
                {activeBill && (
                  <aside className="hidden min-h-0 flex-col border-l border-line bg-muted/50 xl:flex">
                    <div className="flex items-center justify-between border-b border-line bg-surface px-4 py-2.5">
                      <span className="num text-xs font-semibold">Bill #{activeBill.billNumber}</span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          onClick={() =>
                            void saveSalePdf(activeBill, paper)
                              .then((p) => notify.success(`Saved to ${p}`))
                              .catch((e) => notify.error(e, "Could not save PDF"))
                          }
                          title="Save receipt PDF directly to Downloads"
                        >
                          <FileText size={13} /> PDF
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={printing || printers.length === 0}
                          onClick={() => reprint(activeBill)}
                        >
                          <Printer size={13} /> Reprint
                        </Button>
                      </div>
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto p-4">
                      <BillPreview data={saleReceiptData(activeBill, logoUrl, paper)} />
                    </div>
                  </aside>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      <SaleDetailModal
        sale={modalSale}
        logoUrl={logoUrl}
        onUpdated={(updated) => setModalSale(updated)}
        onClose={() => setModalSale(null)}
      />

      <CustomerStatementModal
        open={statementOpen}
        onClose={() => setStatementOpen(false)}
        customer={selectedCustomer}
        shop={shop}
      />
    </div>
  );
}
