// POS extras with mobile parity: order channel, table / token, hold & resume,
// dining tables with KOT, split payment.
import { useEffect, useMemo, useState } from "react";
import { ChefHat, Clock3, LayoutGrid, Pause, Play, Plus, Trash2, Utensils, X } from "lucide-react";
import { Badge, Button, cx, EmptyState, Field, IconButton, Input, Modal, NumberInput, Select } from "../ui";
import { confirmAction } from "../../services/confirm";
import { round2 } from "../../services/billMath";
import { formatMoney } from "../../services/format";
import { useBillStore } from "../../stores/useBillStore";
import { useFloorStore } from "../../stores/useFloorStore";
import { useShopStore } from "../../stores/useShopStore";
import { notify } from "../../stores/useToastStore";
import { OnlineOrdersButton } from "./OnlineOrders";
import type { OrderChannel, SplitPayment } from "../../types";

const CHANNEL_LABEL: Record<OrderChannel, string> = { direct: "Dine-in", takeaway: "Takeaway", swiggy: "Swiggy", zomato: "Zomato" };

function money(v: number) {
  const shop = useShopStore.getState().profile;
  return formatMoney(v, shop?.currencySymbol ?? "", shop?.locale);
}

function since(iso: string | null) {
  if (!iso) return "";
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** Strip under the customer row. */
export function OrderBar() {
  const bill = useBillStore();
  const shop = useShopStore((s) => s.profile);
  const { held, tables, load, sendKot, parkOnTable } = useFloorStore();
  const [modal, setModal] = useState<"tables" | "held" | null>(null);
  const [busy, setBusy] = useState(false);
  const table = tables.find((t) => t.id === bill.tableId) ?? null;

  useEffect(() => {
    void load().catch(() => {});
  }, [load]);

  const channels: OrderChannel[] = ["direct", "takeaway", ...(shop?.swiggyEnabled ? (["swiggy"] as const) : []), ...(shop?.zomatoEnabled ? (["zomato"] as const) : [])];

  const kot = async () => {
    setBusy(true);
    try {
      const n = await sendKot();
      notify.success(n > 0 ? `KOT sent · ${n} item${n === 1 ? "" : "s"}` : "Nothing new for the kitchen");
    } catch (e) {
      notify.error(e, "Could not print KOT");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex items-center gap-1.5 border-b border-line px-3 py-1.5">
        <Select
          aria-label="Order type"
          value={bill.orderChannel}
          onChange={(e) => bill.setOrderChannel(e.target.value as OrderChannel)}
          className="h-7 w-[104px] text-xs"
        >
          {channels.map((c) => (
            <option key={c} value={c}>
              {CHANNEL_LABEL[c]}
            </option>
          ))}
        </Select>
        <button
          type="button"
          onClick={() => setModal("tables")}
          className={cx(
            "flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border px-2 text-xs",
            table ? "border-accent bg-accent-soft font-semibold text-accent" : "border-line text-ink-2 hover:bg-muted",
          )}
          title="Tables"
        >
          <LayoutGrid size={13} className="shrink-0" />
          <span className="truncate">{table ? table.name : bill.tableOrToken ? `Token ${bill.tableOrToken}` : "Table / token"}</span>
        </button>
        <IconButton label="Send KOT to kitchen" className="h-7 w-7" disabled={busy || bill.lines.length === 0} onClick={kot}>
          <ChefHat size={14} />
        </IconButton>
        {table && (
          <IconButton
            label={`Save to ${table.name}`}
            className="h-7 w-7"
            disabled={bill.lines.length === 0}
            onClick={() =>
              parkOnTable()
                .then((t) => notify.success(`Saved to ${t.name}`))
                .catch((e) => notify.error(e))
            }
          >
            <Utensils size={14} />
          </IconButton>
        )}
        <OnlineOrdersButton />
        <button
          type="button"
          onClick={() => setModal("held")}
          className="relative flex h-7 items-center gap-1 rounded-md border border-line px-2 text-xs text-ink-2 hover:bg-muted"
          title="Hold / resume orders"
        >
          <Pause size={13} /> Hold
          {held.length > 0 && <span className="num ml-0.5 rounded-full bg-accent px-1.5 text-[10px] font-bold text-white">{held.length}</span>}
        </button>
      </div>
      {modal === "tables" && <TablesModal onClose={() => setModal(null)} />}
      {modal === "held" && <HeldModal onClose={() => setModal(null)} />}
    </>
  );
}

function TablesModal({ onClose }: { onClose: () => void }) {
  const { tables, saveTable, deleteTable, openTable, parkOnTable } = useFloorStore();
  const bill = useBillStore();
  const [name, setName] = useState("");
  const [token, setToken] = useState(bill.tableId ? "" : bill.tableOrToken);
  const [edit, setEdit] = useState(false);
  const sections = useMemo(() => {
    const m = new Map<string, typeof tables>();
    for (const t of tables) m.set(t.section || "", [...(m.get(t.section || "") ?? []), t]);
    return [...m.entries()];
  }, [tables]);

  const billTotal = (t: (typeof tables)[number]) => {
    const items = Array.isArray(t.activeBill?.items) ? (t.activeBill!.items as { price?: number; quantity?: number }[]) : [];
    return round2(items.reduce((s, i) => s + Number(i.price || 0) * Number(i.quantity || 0), 0));
  };

  const pick = async (id: string) => {
    const t = tables.find((x) => x.id === id);
    if (!t) return;
    const cart = useBillStore.getState();
    if (!t.activeBill && cart.lines.length > 0 && !cart.tableId) {
      // Counter bill in progress → move it to this table.
      await parkOnTable(id).catch((e) => notify.error(e));
      await openTable(id);
    } else {
      if (cart.lines.length > 0 && cart.tableId && cart.tableId !== id) {
        await parkOnTable().catch(() => {});
      } else if (cart.lines.length > 0 && !cart.tableId && t.activeBill) {
        if (!(await confirmAction(`${t.name} has an open bill. Hold the current counter bill first?`, { okLabel: "Hold & open" }))) return;
        await useFloorStore.getState().holdCurrent(cart.customerName || cart.tableOrToken || "Counter").catch((e) => notify.error(e));
      }
      await openTable(id);
    }
    onClose();
  };

  return (
    <Modal open title="Tables" subtitle="Pick a table to open or continue its bill" onClose={onClose} width="max-w-3xl">
      {tables.length === 0 && !edit ? (
        <EmptyState icon={LayoutGrid} title="No tables yet" action={<Button icon={Plus} onClick={() => setEdit(true)}>Add tables</Button>}>
          Add your dining tables to park bills and send KOTs per table. Tables sync with the mobile app.
        </EmptyState>
      ) : (
        <div className="space-y-4">
          {sections.map(([section, list]) => (
            <div key={section}>
              {section && <p className="mb-2 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{section}</p>}
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {list.map((t) => {
                  const open = !!t.activeBill;
                  const current = bill.tableId === t.id;
                  return (
                    <div key={t.id} className="relative">
                      <button
                        type="button"
                        onClick={() => void pick(t.id)}
                        className={cx(
                          "flex h-20 w-full flex-col items-start justify-between rounded-xl border-2 p-2.5 text-left transition-colors",
                          current ? "border-accent bg-accent-soft" : open ? "border-amber-400 bg-amber-50 dark:bg-amber-950/30" : "border-line hover:border-ink-3",
                        )}
                      >
                        <span className="flex w-full items-center justify-between">
                          <span className="font-semibold text-ink">{t.name}</span>
                          {t.kotCount > 0 && <Badge tone="blue">KOT {t.kotCount}</Badge>}
                        </span>
                        {open ? (
                          <span className="flex w-full items-center justify-between text-xs">
                            <span className="num font-semibold text-ink">{money(billTotal(t))}</span>
                            <span className="flex items-center gap-0.5 text-ink-3">
                              <Clock3 size={11} /> {since(t.occupiedAt)}
                            </span>
                          </span>
                        ) : (
                          <span className="text-xs text-ink-3">{t.seats ? `${t.seats} seats · ` : ""}Free</span>
                        )}
                      </button>
                      {edit && !open && (
                        <button
                          type="button"
                          aria-label={`Delete ${t.name}`}
                          className="absolute -top-1.5 -right-1.5 rounded-full border border-line bg-surface p-0.5 text-ink-3 hover:text-danger"
                          onClick={() => deleteTable(t.id).catch((e) => notify.error(e))}
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          {edit && (
            <form
              className="flex items-end gap-2 border-t border-line pt-3"
              onSubmit={async (e) => {
                e.preventDefault();
                const n = name.trim();
                if (!n) return;
                await saveTable({ name: n }).catch((err) => notify.error(err));
                setName("");
              }}
            >
              <Field label="New table" className="flex-1">
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="T5, Garden 2…" autoFocus />
              </Field>
              <Button type="submit" icon={Plus}>
                Add
              </Button>
            </form>
          )}
        </div>
      )}
      <div className="mt-5 flex flex-wrap items-end justify-between gap-3 border-t border-line pt-4">
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            useBillStore.setState({ tableId: null, tableOrToken: token.trim() });
            onClose();
          }}
        >
          <Field label="Or a token / counter no.">
            <Input value={token} onChange={(e) => setToken(e.target.value)} placeholder="e.g. 12" className="w-32" />
          </Field>
          <Button type="submit">Use token</Button>
        </form>
        <div className="flex gap-2">
          {bill.tableId && (
            <Button
              variant="ghost"
              onClick={() => {
                useBillStore.setState({ tableId: null, tableOrToken: "" });
                onClose();
              }}
            >
              Detach from table
            </Button>
          )}
          {tables.length > 0 && <Button onClick={() => setEdit((v) => !v)}>{edit ? "Done" : "Edit tables"}</Button>}
        </div>
      </div>
    </Modal>
  );
}

function HeldModal({ onClose }: { onClose: () => void }) {
  const { held, holdCurrent, resumeHeld, discardHeld } = useFloorStore();
  const bill = useBillStore();
  const [tag, setTag] = useState(bill.customerName || bill.tableOrToken || "");
  const [busy, setBusy] = useState(false);

  return (
    <Modal open title="Held orders" subtitle="Park a bill and serve the next customer" onClose={onClose} width="max-w-xl">
      {bill.lines.length > 0 && (
        <form
          className="mb-4 flex items-end gap-2 rounded-lg border border-line bg-muted/50 p-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (bill.tableId) {
              notify.info("This bill belongs to a table", "Use “Save to table” instead.");
              return;
            }
            setBusy(true);
            try {
              const h = await holdCurrent(tag.trim() || `Order ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
              notify.success(`Held “${h.tag}”`);
              setTag("");
            } catch (err) {
              notify.error(err, "Could not hold the bill");
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Hold current bill as" className="flex-1">
            <Input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="Customer name or note" autoFocus />
          </Field>
          <Button type="submit" variant="primary" icon={Pause} loading={busy}>
            Hold
          </Button>
        </form>
      )}
      {held.length === 0 ? (
        <EmptyState icon={Pause} title="No held orders">Held bills from this computer and your phone show up here.</EmptyState>
      ) : (
        <ul className="divide-y divide-line">
          {held.map((h) => (
            <li key={h.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-ink">{h.tag}</p>
                <p className="text-xs text-ink-3">
                  {h.itemCount} item{h.itemCount === 1 ? "" : "s"} · <span className="num">{money(h.estimatedTotal)}</span> · {since(h.createdAt)} ago
                  {h.note && ` · ${h.note}`}
                </p>
              </div>
              <Button
                size="sm"
                variant="primary"
                icon={Play}
                onClick={async () => {
                  const cart = useBillStore.getState();
                  if (cart.lines.length > 0 && !(await confirmAction("Replace the current bill with this held order? Hold the current one first to keep it.", { okLabel: "Replace" }))) return;
                  await resumeHeld(h.id).catch((e) => notify.error(e));
                  onClose();
                }}
              >
                Resume
              </Button>
              <IconButton
                label="Discard"
                onClick={async () => {
                  if (await confirmAction(`Discard the held order “${h.tag}”?`, { danger: true, okLabel: "Discard" })) await discardHeld(h.id).catch((e) => notify.error(e));
                }}
              >
                <Trash2 size={14} />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

const SPLIT_MODES = ["Cash", "Card", "UPI / QR", "Credit / Due"] as const;

/** Split one bill across payment modes; must add up to the total. */
export function SplitPaymentModal({ total, hasCustomer, onClose }: { total: number; hasCustomer: boolean; onClose: () => void }) {
  const bill = useBillStore();
  const initial = bill.splitPayments.length ? bill.splitPayments : [{ mode: "Cash", amount: total }];
  const [rows, setRows] = useState<SplitPayment[]>(initial);
  const sum = round2(rows.reduce((s, r) => s + (Number(r.amount) || 0), 0));
  const diff = round2(total - sum);
  const usesCredit = rows.some((r) => r.mode === "Credit / Due" && r.amount > 0);
  const valid = Math.abs(diff) < 0.01 && rows.every((r) => r.amount >= 0) && rows.filter((r) => r.amount > 0).length >= 1 && (!usesCredit || hasCustomer);

  const setRow = (i: number, patch: Partial<SplitPayment>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <Modal open title="Split payment" subtitle={`Bill total ${money(total)}`} onClose={onClose}>
      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2">
            <Select value={r.mode} onChange={(e) => setRow(i, { mode: e.target.value })} className="w-40">
              {SPLIT_MODES.map((m) => (
                <option key={m} value={m} disabled={rows.some((x, j) => j !== i && x.mode === m)}>
                  {m === "Credit / Due" ? "Due (Khata)" : m}
                </option>
              ))}
            </Select>
            <NumberInput value={r.amount} min={0} onChange={(v) => setRow(i, { amount: v })} className="flex-1" />
            <IconButton label="Remove" disabled={rows.length === 1} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
              <X size={14} />
            </IconButton>
          </div>
        ))}
        {rows.length < SPLIT_MODES.length && (
          <Button
            size="sm"
            variant="ghost"
            icon={Plus}
            onClick={() => {
              const mode = SPLIT_MODES.find((m) => !rows.some((r) => r.mode === m)) ?? "Card";
              setRows((rs) => [...rs, { mode, amount: Math.max(0, diff) }]);
            }}
          >
            Add mode
          </Button>
        )}
      </div>
      <div className={cx("mt-4 flex items-center justify-between rounded-lg px-3 py-2 text-sm", Math.abs(diff) < 0.01 ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300" : "bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200")}>
        <span>Entered {money(sum)}</span>
        <span className="font-semibold">{Math.abs(diff) < 0.01 ? "Matches total" : diff > 0 ? `${money(diff)} left` : `${money(-diff)} too much`}</span>
      </div>
      {usesCredit && !hasCustomer && <p className="mt-2 text-xs text-danger">Add a customer to put part of the bill on khata.</p>}
      <div className="mt-5 flex justify-end gap-2">
        {bill.splitPayments.length > 0 && (
          <Button
            variant="ghost"
            onClick={() => {
              bill.setSplitPayments([]);
              bill.setPayment("Cash");
              onClose();
            }}
          >
            Remove split
          </Button>
        )}
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          disabled={!valid}
          onClick={() => {
            bill.setSplitPayments(rows.filter((r) => r.amount > 0).map((r) => ({ mode: r.mode, amount: round2(r.amount) })));
            onClose();
          }}
        >
          Apply split
        </Button>
      </div>
    </Modal>
  );
}
