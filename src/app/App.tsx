import { useEffect, useState } from "react";
import { BarChart3, Boxes, PanelLeftClose, PanelLeftOpen, Printer, Receipt, Settings as SettingsIcon, User, Users } from "lucide-react";
import { Toasts } from "../components/Toasts";
import { PendingDeletionModal } from "../components/auth/PendingDeletionModal";
import { ShopSetupModal } from "../components/onboarding/ShopSetupModal";
import { cx, IconButton } from "../components/ui";
import { AuthPage } from "../pages/AuthPage";
import { BillingPOS } from "../pages/BillingPOS";
import { CustomersPage } from "../pages/CustomersPage";
import { InventoryPage } from "../pages/InventoryPage";
import { SalesPage } from "../pages/SalesPage";
import { SettingsPage } from "../pages/SettingsPage";
import { useAuthStore } from "../stores/useAuthStore";
import { useNavStore, type Page } from "../stores/useNavStore";
import { usePrinterStore } from "../stores/usePrinterStore";
import { useProductStore } from "../stores/useProductStore";
import { useShopStore } from "../stores/useShopStore";
import { useSubscriptionStore } from "../stores/useSubscriptionStore";
import { useSyncStore } from "../stores/useSyncStore";
import { notify } from "../stores/useToastStore";
import { api } from "../services/api";

const NAV: { page: Page; label: string; icon: typeof Receipt }[] = [
  { page: "pos", label: "Billing", icon: Receipt },
  { page: "inventory", label: "Inventory", icon: Boxes },
  { page: "sales", label: "Sales", icon: BarChart3 },
  { page: "customers", label: "Customers", icon: Users },
  { page: "settings", label: "Settings", icon: SettingsIcon },
];

export function App() {
  const { page, go, sidebarOpen, toggleSidebar } = useNavStore();
  const shop = useShopStore((s) => s.profile);
  const authStatus = useAuthStore((s) => s.status);
  const authUserUid = useAuthStore((s) => s.user?.uid);
  const isDesktopPro = useSubscriptionStore((s) => s.isDesktopPro);
  const isPendingDeletion = useAuthStore((s) => s.isPendingDeletion);
  const shopSetupCompleted = useAuthStore((s) => s.shopSetupCompleted);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        await useAuthStore.getState().init();
        await Promise.all([
          useShopStore.getState().load(),
          useProductStore.getState().load(),
          usePrinterStore.getState().load(),
          useSubscriptionStore.getState().load(),
          useSyncStore.getState().refreshPending(),
        ]);
      } catch (e) {
        notify.error(e, "Could not load your data");
      } finally {
        setReady(true);
      }
    })();
    const t = setInterval(() => void usePrinterStore.getState().refreshStatus(), 30_000);
    const syncTimer = setInterval(() => {
      void useSyncStore.getState().syncNow().catch(() => {});
      void useSyncStore.getState().checkScheduledBackup().catch(() => {});
    }, 60_000);
    return () => {
      clearInterval(t);
      clearInterval(syncTimer);
    };
  }, []);

  useEffect(() => {
    if (ready && authStatus === "signed_in" && authUserUid) {
      useSubscriptionStore.getState().subscribeToCloud(authUserUid);
    }
  }, [ready, authStatus, authUserUid]);

  // Immediately sync all local Free-Plan data to Firebase on sign-in or when Desktop Pro / Trial activates.
  useEffect(() => {
    if (ready && authStatus === "signed_in" && isDesktopPro) {
      void useSyncStore.getState().syncNow().catch(() => {});
    }
  }, [ready, authStatus, isDesktopPro]);

  // Ctrl/Cmd + 1..5 switches screens; Ctrl/Cmd + B toggles the sidebar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleSidebar();
        return;
      }
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < NAV.length) {
        e.preventDefault();
        go(NAV[idx].page);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, toggleSidebar]);

  if (ready && authStatus === "signed_in" && isPendingDeletion) {
    return (
      <>
        <AuthPage />
        <PendingDeletionModal />
        <Toasts />
      </>
    );
  }

  if (ready && authStatus === "unauthenticated") {
    return (
      <>
        <AuthPage />
        <Toasts />
      </>
    );
  }

  return (
    <div className="flex h-full">
      <aside
        aria-label="Primary navigation"
        className={cx(
          "relative z-20 flex shrink-0 flex-col border-r border-line bg-surface transition-[width] duration-150 ease-out",
          sidebarOpen ? "w-52" : "w-14",
        )}
      >
        <div
          className={cx(
            "flex h-14 items-center border-b border-line",
            sidebarOpen ? "gap-2.5 px-3" : "justify-center px-2",
          )}
        >
          {sidebarOpen ? (
            <>
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent text-white">
                <Receipt size={15} />
              </div>
              <div className="min-w-0 flex-1 overflow-hidden">
                <p className="truncate text-sm font-semibold leading-tight">{shop?.name || "ReceiptPrint - POS"}</p>
                <p className="truncate text-[11px] leading-tight text-ink-3">Point of sale</p>
              </div>
              <IconButton label="Hide sidebar (Ctrl+B)" onClick={toggleSidebar} className="shrink-0">
                <PanelLeftClose size={16} />
              </IconButton>
            </>
          ) : (
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label="Show sidebar"
              className="group relative flex h-9 w-9 items-center justify-center rounded-md text-ink-2 hover:bg-muted hover:text-ink"
            >
              <PanelLeftOpen size={16} />
              <RailTooltip label="Show sidebar" shortcut="Ctrl B" />
            </button>
          )}
        </div>
        <nav className="flex-1 space-y-0.5 p-2">
          {NAV.map((n, i) => {
            const Icon = n.icon;
            const active = page === n.page;
            return (
              <button
                key={n.page}
                type="button"
                aria-label={n.label}
                onClick={() => go(n.page)}
                className={cx(
                  "group relative flex h-9 w-full items-center rounded-md text-sm font-medium",
                  sidebarOpen ? "gap-2.5 px-3" : "justify-center px-0",
                  active ? "bg-accent-soft text-accent" : "text-ink-2 hover:bg-muted hover:text-ink",
                )}
              >
                <Icon size={16} className="shrink-0" />
                {sidebarOpen ? (
                  <>
                    <span className="min-w-0 flex-1 truncate text-left">{n.label}</span>
                    <span className="shrink-0 text-[10px] text-ink-3 opacity-0 group-hover:opacity-100">Ctrl {i + 1}</span>
                  </>
                ) : (
                  <RailTooltip label={n.label} shortcut={`Ctrl ${i + 1}`} />
                )}
              </button>
            );
          })}
        </nav>
        <div className="border-t border-line p-2">
          <button
            type="button"
            onClick={() => go("settings", "account")}
            className={cx(
              "group relative flex h-9 w-full items-center rounded-md text-xs text-ink-2 hover:bg-muted hover:text-ink",
              sidebarOpen ? "gap-2.5 px-2.5" : "justify-center px-0",
            )}
          >
            <User size={15} className="shrink-0 text-accent" />
            {sidebarOpen ? (
              <span className="min-w-0 flex-1 truncate text-left">
                {useAuthStore.getState().status === "signed_in"
                  ? useAuthStore.getState().user?.displayName || "Account"
                  : "Offline Guest"}
              </span>
            ) : (
              <RailTooltip label="Account & Plan" shortcut="" />
            )}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <main className="min-h-0 flex-1">
          {!ready ? null : page === "pos" ? (
            <BillingPOS />
          ) : page === "inventory" ? (
            <InventoryPage />
          ) : page === "sales" ? (
            <SalesPage />
          ) : page === "customers" ? (
            <CustomersPage />
          ) : (
            <SettingsPage />
          )}
        </main>
        <StatusBar />
      </div>
      <Toasts />
      {ready && !shopSetupCompleted && <ShopSetupModal />}
    </div>
  );
}

function RailTooltip({ label, shortcut }: { label: string; shortcut: string }) {
  return (
    <span
      role="tooltip"
      className="pointer-events-none absolute top-1/2 left-full z-50 ml-2.5 flex -translate-y-1/2 items-center gap-2 whitespace-nowrap rounded-md border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink shadow-md opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
    >
      <span>{label}</span>
      <span className="text-[10px] text-ink-3">{shortcut}</span>
    </span>
  );
}

function StatusBar() {
  const { status, refreshStatus, checking } = usePrinterStore();
  const go = useNavStore((s) => s.go);
  const sidebarOpen = useNavStore((s) => s.sidebarOpen);
  const toggleSidebar = useNavStore((s) => s.toggleSidebar);
  const [version, setVersion] = useState("");
  const [online, setOnline] = useState(() => (typeof navigator !== "undefined" ? navigator.onLine : true));
  useEffect(() => {
    api.appInfo().then((i) => setVersion(i.version)).catch(() => {});
    const onOnline = () => {
      setOnline(true);
      void useSyncStore.getState().syncNow().catch(() => {});
    };
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const dot =
    status?.state === "online" ? "bg-emerald-500" : status?.state === "offline" ? "bg-red-500" : status?.state === "dialog" ? "bg-accent" : "bg-ink-3";
  const label =
    !status || status.state === "none"
      ? "No printer set up"
      : status.state === "online"
        ? `${status.printer?.name} · ready`
        : status.state === "dialog"
          ? `${status.printer?.name} · print dialog`
          : `${status.printer?.name} · offline`;

  return (
    <footer className="flex h-7 shrink-0 items-center justify-between border-t border-line bg-surface px-3 text-[11px] text-ink-2">
      <div className="flex items-center gap-2">
        <button
          type="button"
          className={cx(
            "flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-muted",
            !sidebarOpen && "font-medium text-accent",
          )}
          title={sidebarOpen ? "Hide sidebar (Ctrl+B)" : "Show sidebar (Ctrl+B)"}
          aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
          aria-expanded={sidebarOpen}
          onClick={toggleSidebar}
        >
          {sidebarOpen ? <PanelLeftClose size={12} /> : <PanelLeftOpen size={12} />}
          {sidebarOpen ? "Hide sidebar" : "Show sidebar"}
        </button>
        <span className="h-3 w-px bg-line" />
        <button
          className="flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-muted"
          title={status?.message ?? "Printer status — click to manage printers"}
          onClick={() => {
            go("settings", "printers");
            void refreshStatus();
          }}
        >
          <Printer size={12} />
          <span className={cx("h-1.5 w-1.5 rounded-full", dot, checking && "animate-pulse")} />
          {label}
        </button>
      </div>
      <span className="flex items-center gap-1.5">
        <span className={cx("h-1.5 w-1.5 rounded-full", online ? "bg-emerald-500" : "bg-amber-500")} />
        {online ? "Online · cloud ready" : "Offline · data saved on this computer"}
        {version && ` · v${version}`}
      </span>
    </footer>
  );
}
