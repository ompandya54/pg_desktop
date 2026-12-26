// Dining tables + held (parked) orders (mobile: table_provider.dart,
// held_orders_provider.dart). Bills are stored in mobile's Bill map format so
// they sync to the phone as-is.
import { create } from "zustand";
import { api } from "../services/api";
import { billTotals } from "../services/billing";
import { cartToMobileBill, kotKey, mobileBillToCart, newKotItems } from "../services/mobileBill";
import type { DiningTable, HeldOrder, ShopProfile } from "../types";
import { useBillStore } from "./useBillStore";
import { useProductStore } from "./useProductStore";
import { useShopStore } from "./useShopStore";
import { useSyncStore } from "./useSyncStore";

interface FloorState {
  tables: DiningTable[];
  held: HeldOrder[];
  load: () => Promise<void>;
  /** Park the current cart; returns the held order. */
  holdCurrent: (tag: string, note?: string) => Promise<HeldOrder>;
  resumeHeld: (id: string) => Promise<void>;
  discardHeld: (id: string) => Promise<void>;
  saveTable: (t: Partial<DiningTable> & { name: string }) => Promise<DiningTable>;
  deleteTable: (id: string) => Promise<void>;
  /** Load a table's open bill into the cart (or start one for a free table). */
  openTable: (id: string) => Promise<void>;
  /** Save the cart onto its table and clear the counter. */
  parkOnTable: (id?: string) => Promise<DiningTable>;
  /** Print the items added since the last KOT and remember them. */
  sendKot: (printerId?: string) => Promise<number>;
}

function shopOrThrow(): ShopProfile {
  const shop = useShopStore.getState().profile;
  if (!shop) throw new Error("Shop profile is not loaded yet.");
  return shop;
}

/** The cart as a mobile Bill map, with a bill number reserved for it. */
async function currentBill() {
  const cart = useBillStore.getState();
  if (cart.lines.length === 0) throw new Error("The bill is empty.");
  const shop = shopOrThrow();
  const snap = cart.snapshot();
  if (!snap.billNumber) snap.billNumber = await api.peekBillNumber();
  const t = billTotals(snap.lines, snap.discount, shop, snap.packagingCharge);
  return { snap, bill: cartToMobileBill(snap, shop, t.discount), total: t.total };
}

export const useFloorStore = create<FloorState>((set, get) => ({
  tables: [],
  held: [],

  load: async () => {
    const [tables, held] = await Promise.all([api.listTables(), api.listHeldOrders()]);
    set({ tables, held });
  },

  holdCurrent: async (tag, note = "") => {
    const { snap, bill, total } = await currentBill();
    const h = await api.holdOrder({
      tag,
      note,
      bill,
      itemCount: snap.lines.reduce((n, l) => n + l.quantity, 0),
      estimatedTotal: total,
    });
    useBillStore.getState().clear();
    await get().load();
    useSyncStore.getState().scheduleSync();
    return h;
  },

  resumeHeld: async (id) => {
    const h = get().held.find((x) => x.id === id);
    if (!h) return;
    const snap = mobileBillToCart(h.bill, useProductStore.getState().products);
    useBillStore.getState().loadSnapshot(snap);
    await api.removeHeldOrder(id);
    await get().load();
    useSyncStore.getState().scheduleSync();
  },

  discardHeld: async (id) => {
    await api.removeHeldOrder(id);
    await get().load();
    useSyncStore.getState().scheduleSync();
  },

  saveTable: async (t) => {
    const saved = await api.saveTable(t);
    await get().load();
    useSyncStore.getState().scheduleSync();
    return saved;
  },

  deleteTable: async (id) => {
    await api.deleteTable(id);
    await get().load();
    useSyncStore.getState().scheduleSync();
  },

  openTable: async (id) => {
    await get().load();
    const t = get().tables.find((x) => x.id === id);
    if (!t) return;
    const cart = useBillStore.getState();
    if (t.activeBill) {
      const snap = mobileBillToCart(t.activeBill, useProductStore.getState().products);
      cart.loadSnapshot({ ...snap, tableOrToken: t.name }, t.id);
    } else {
      // A free table: the current cart (maybe empty) now belongs to it.
      useBillStore.setState({ tableId: t.id, tableOrToken: t.name, orderChannel: "direct" });
    }
  },

  parkOnTable: async (id) => {
    const tableId = id ?? useBillStore.getState().tableId;
    const t = get().tables.find((x) => x.id === tableId);
    if (!t) throw new Error("Pick a table first.");
    useBillStore.setState({ tableOrToken: t.name });
    const { bill } = await currentBill();
    const saved = await api.saveTable({ ...t, activeBill: bill, status: t.status === "billPrinted" ? "billPrinted" : "occupied" });
    useBillStore.getState().clear();
    await get().load();
    useSyncStore.getState().scheduleSync();
    return saved;
  },

  sendKot: async (printerId) => {
    const cart = useBillStore.getState();
    const table = get().tables.find((x) => x.id === cart.tableId) ?? null;
    const printed = table?.printedKotQuantities ?? {};
    const items = newKotItems(cart.lines, printed);
    if (items.length === 0) return 0;
    const { bill } = await currentBill();
    await api.printKot(
      {
        tableOrToken: cart.tableOrToken,
        customerName: cart.customerName,
        billNumber: String(bill.billNumber ?? ""),
        kotNumber: (table?.kotCount ?? 0) + 1,
        items: items.map((i) => ({ name: i.name, quantity: i.quantity, notes: i.notes })),
      },
      printerId,
    );
    if (table) {
      const nextPrinted = { ...printed };
      for (const i of items) nextPrinted[i.key] = (nextPrinted[i.key] ?? 0) + i.quantity;
      // KOT sent: the table bill is saved (and keeps its reserved number).
      useBillStore.setState({ billNumber: String(bill.billNumber ?? "") || null });
      await api.saveTable({ ...table, activeBill: bill, status: "occupied", printedKotQuantities: nextPrinted, kotCount: table.kotCount + 1 });
      await get().load();
      useSyncStore.getState().scheduleSync();
    }
    return items.reduce((n, i) => n + i.quantity, 0);
  },
}));

export { kotKey };
