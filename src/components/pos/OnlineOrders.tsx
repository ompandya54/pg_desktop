// Swiggy / Zomato orders arriving through UrbanPiper (backend /aggregator).
// Accepting bills the order on the server; the next sync brings the sale down.
import { useEffect, useState } from "react";
import { create } from "zustand";
import { Bike, Check, FlaskConical, X } from "lucide-react";
import { Badge, Button, EmptyState, Modal } from "../ui";
import { formatMoney } from "../../services/format";
import { printigoApi } from "../../services/printigoApi";
import { useAuthStore } from "../../stores/useAuthStore";
import { useNetStore } from "../../stores/useNetStore";
import { useShopStore } from "../../stores/useShopStore";
import { useSyncStore } from "../../stores/useSyncStore";
import { useSystemStore } from "../../stores/useSystemStore";
import { notify } from "../../stores/useToastStore";
import type { AggregatorOrder } from "../../types/server";

interface OnlineOrdersState {
  pending: AggregatorOrder[];
  refresh: () => Promise<void>;
}

export const useOnlineOrders = create<OnlineOrdersState>((set, get) => ({
  pending: [],
  refresh: async () => {
    const shop = useShopStore.getState().profile;
    if (!shop?.swiggyEnabled && !shop?.zomatoEnabled) return set({ pending: [] });
    if (!useNetStore.getState().online || useAuthStore.getState().status !== "signed_in" || useSystemStore.getState().gate) return;
    try {
      const res = await printigoApi.aggregator.orders("pending");
      const list = Array.isArray(res) ? res : res.items;
      const before = new Set(get().pending.map((o) => o.id));
      const fresh = list.filter((o) => !before.has(o.id));
      set({ pending: list });
      if (fresh.length > 0 && before.size + fresh.length === list.length) {
        notify.info(`${fresh.length} new online order${fresh.length === 1 ? "" : "s"}`, fresh.map((o) => `${o.channel} ${o.externalOrderId}`).join(", "));
      }
    } catch {
      // quiet: polled in the background
    }
  },
}));

/** Polls while online ordering is on (every 2 min; one request each). */
export function useOnlineOrdersPolling() {
  const enabled = useShopStore((s) => Boolean(s.profile?.swiggyEnabled || s.profile?.zomatoEnabled));
  useEffect(() => {
    if (!enabled) return;
    void useOnlineOrders.getState().refresh();
    const t = window.setInterval(() => void useOnlineOrders.getState().refresh(), 120_000);
    return () => window.clearInterval(t);
  }, [enabled]);
}

export function OnlineOrdersButton() {
  const enabled = useShopStore((s) => Boolean(s.profile?.swiggyEnabled || s.profile?.zomatoEnabled));
  const count = useOnlineOrders((s) => s.pending.length);
  const [open, setOpen] = useState(false);
  if (!enabled) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="relative flex h-7 items-center gap-1 rounded-md border border-line px-2 text-xs text-ink-2 hover:bg-muted"
        title="Swiggy / Zomato orders"
      >
        <Bike size={13} />
        {count > 0 && <span className="num rounded-full bg-orange-500 px-1.5 text-[10px] font-bold text-white">{count}</span>}
      </button>
      {open && <OnlineOrdersModal onClose={() => setOpen(false)} />}
    </>
  );
}

function OnlineOrdersModal({ onClose }: { onClose: () => void }) {
  const { pending, refresh } = useOnlineOrders();
  const shop = useShopStore((s) => s.profile);
  const [busy, setBusy] = useState<string | null>(null);
  const money = (v: number) => formatMoney(v, shop?.currencySymbol ?? "", shop?.locale);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const act = async (o: AggregatorOrder, accept: boolean) => {
    setBusy(o.id);
    try {
      if (accept) {
        await printigoApi.aggregator.accept(o.id);
        notify.success(`${o.channel} order accepted`, "The bill appears in Sales after the next sync.");
        void useSyncStore.getState().syncNow();
      } else {
        await printigoApi.aggregator.reject(o.id);
      }
      await refresh();
    } catch (e) {
      notify.error(e);
      await refresh();
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal open title="Online orders" subtitle="Swiggy & Zomato orders waiting for you" onClose={onClose} width="max-w-xl">
      {pending.length === 0 ? (
        <EmptyState icon={Bike} title="No pending orders">
          New orders show up here automatically.{" "}
          {shop?.urbanPiperLocationId ? "" : "Set your UrbanPiper location ID on the phone app or in the cloud to receive them."}
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line">
          {pending.map((o) => (
            <li key={o.id} className="py-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge tone={o.channel === "swiggy" ? "amber" : "red"}>{o.channel}</Badge>
                  <span className="num text-sm font-semibold text-ink">{o.externalOrderId}</span>
                </div>
                <span className="num text-sm font-bold text-ink">{money(o.totalAmount)}</span>
              </div>
              <p className="mt-1 text-xs text-ink-2">{o.items.map((i) => `${i.name}${i.variantName ? ` (${i.variantName})` : ""} ×${i.quantity}`).join(", ")}</p>
              {o.customerName && <p className="text-xs text-ink-3">{o.customerName}</p>}
              <div className="mt-2 flex justify-end gap-2">
                <Button size="sm" variant="ghost" icon={X} disabled={busy !== null} onClick={() => act(o, false)}>
                  Reject
                </Button>
                <Button size="sm" variant="primary" icon={Check} loading={busy === o.id} disabled={busy !== null} onClick={() => act(o, true)}>
                  Accept & bill
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex justify-start border-t border-line pt-3">
        <Button
          size="sm"
          variant="ghost"
          icon={FlaskConical}
          onClick={() =>
            printigoApi.aggregator
              .simulate(shop?.swiggyEnabled ? "swiggy" : "zomato")
              .then(() => refresh())
              .catch((e) => notify.error(e))
          }
        >
          Send a test order
        </Button>
      </div>
    </Modal>
  );
}
