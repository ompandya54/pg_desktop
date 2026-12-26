import { useEffect, useState } from "react";
import { BarChart3, Boxes, CloudOff, PanelLeftClose, PanelLeftOpen, Printer, Receipt, RefreshCw, Settings as SettingsIcon, User, Users } from "lucide-react";
import logo from "../assets/printigo-logo.png";
import { Toasts } from "../components/Toasts";
import { PendingDeletionModal } from "../components/auth/PendingDeletionModal";
import { ShopSetupModal } from "../components/onboarding/ShopSetupModal";
import { useOnlineOrdersPolling } from "../components/pos/OnlineOrders";
import { AnnouncementBanner, GateScreen } from "../components/system/GateScreens";
import { cx, IconButton } from "../components/ui";
import { AuthPage } from "../pages/AuthPage";
import { BillingPOS } from "../pages/BillingPOS";
import { CustomersPage } from "../pages/CustomersPage";
import { InventoryPage } from "../pages/InventoryPage";
import { SalesPage } from "../pages/SalesPage";
import { SettingsPage } from "../pages/SettingsPage";
import { api, setSyncedWriteListener } from "../services/api";
import { updateAvailable, viewLicense } from "../services/license";
import { useAuthStore } from "../stores/useAuthStore";
import { useNavStore, type Page } from "../stores/useNavStore";
import { useNetStore } from "../stores/useNetStore";
import { usePrinterStore } from "../stores/usePrinterStore";
import { useProductStore } from "../stores/useProductStore";
import { useShopStore } from "../stores/useShopStore";
import { useSyncStore } from "../stores/useSyncStore";
import { useSystemStore, wireSystemGates } from "../stores/useSystemStore";
import { notify } from "../stores/useToastStore";

const NAV: { page: Page; label: string; icon: typeof Receipt }[] = [
  { page: "pos", label: "Billing", icon: Receipt },
  { page: "inventory", label: "Inventory", icon: Boxes },
  { page: "sales", label: "Sales", icon: BarChart3 },
  { page: "customers", label: "Customers", icon: Users },
  { page: "settings", label: "Settings", icon: SettingsIcon },
];

const MIN = 60_000;

export function App() {
  const { page, go, sidebarOpen, toggleSidebar } = useNavStore();
  const shop = useShopStore((s) => s.profile);
  const authStatus = useAuthStore((s) => s.status);
  const user = useAuthStore((s) => s.user);
  const isPendingDeletion = useAuthStore((s) => s.isPendingDeletion);
  const shopSetupCompleted = useAuthStore((s) => s.shopSetupCompleted);
  const gate = useSystemStore((s) => s.gate);
  const [ready, setReady] = useState(false);
  useOnlineOrdersPolling();

  useEffect(() => {
    setSyncedWriteListener(() => useSyncStore.getState().scheduleSync());
    wireSystemGates(() => {
      if (useAuthStore.getState().status === "signed_in") void useAuthStore.getState().signOut("Your session has expired. Please sign in again.");
    });
    (async () => {
      try {
        await useAuthStore.getState().init();
        await Promise.all([
          useShopStore.getState().load(),
          useProductStore.getState().load(),
          usePrinterStore.getState().load(),
          useSyncStore.getState().refreshPending(),
        ]);
      } catch (e) {
        notify.error(e, "Could not load your data");
      } finally {
        setReady(true);
      }
      void useSystemStore.getState().refreshAppControl();
    })();
    const sys = useSystemStore.getState;
    const timers = [
      setInterval(() => void usePrinterStore.getState().refreshStatus(), 30_000),
      // Safety net; edits already schedule a sync a few seconds later.
      setInterval(() => void useSyncStore.getState().syncNow().catch(() => {}), 5 * MIN),
      setInterval(() => void sys().ping(), 15 * MIN),
      setInterval(() => void sys().refreshAppControl(), 30 * MIN),
      // Re-check the cached license offline too (trial running out mid-day).
      setInterval(() => sys().reevaluate(), MIN),
    ];
    return () => timers.forEach(clearInterval);
  }, []);

  // Back online → push what was billed offline, pull the other devices' changes.
  useEffect(() => {
    let was = useNetStore.getState().online;
    return useNetStore.subscribe((s) => {
      if (s.online && !was) {
        void useSyncStore.getState().syncNow().catch(() => {});
        void useSystemStore.getState().ping();
      }
      was = s.online;
    });
  }, []);

  // Signed in (at start or just now) → refresh the license and sync.
  useEffect(() => {
    if (!ready || authStatus !== "signed_in" || !user?.uid) return;
    void (async () => {
      await useSystemStore.getState().refreshLicense();
      await useSyncStore.getState().syncNow().catch(() => {});
    })();
  }, [ready, authStatus, user?.uid]);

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

  if (!ready || authStatus === "loading") {
    return (
      <div className="flex h-full items-center justify-center bg-canvas">
        <img src={logo} alt="Printigo" className="h-14 w-14 animate-pulse rounded-2xl object-contain" />
      </div>
    );
  }

  // Maintenance / force update apply before sign-in too.
  if (gate && (authStatus === "signed_in" || gate === "maintenance" || gate === "force_update")) {
    return (
      <>
        <GateScreen gate={gate} />
        <Toasts />
      </>
    );
  }

  if (authStatus === "signed_in" && isPendingDeletion) {
    return (
      <>
        <AuthPage />
        <PendingDeletionModal />
        <Toasts />
      </>
    );
  }

  if (authStatus === "unauthenticated") {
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
              <img src={logo} alt="Printigo" className="h-7 w-7 shrink-0 rounded-md object-contain" />
              <div className="min-w-0 flex-1 overflow-hidden">
                <p className="truncate text-sm leading-tight font-semibold">{shop?.name || "Printigo"}</p>
                <p className="truncate text-[11px] leading-tight text-ink-3">Printigo POS</p>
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
                {user?.displayName || user?.email || "Account"}
              </span>
            ) : (
              <RailTooltip label="Account & Plan" shortcut="" />
            )}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <AnnouncementBanner />
        <TrialBanner />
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
      {!shopSetupCompleted && <ShopSetupModal />}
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

/** Last days of the trial / plan, like mobile's renewal reminder. */
function TrialBanner() {
  const license = useSystemStore((s) => s.license);
  const view = viewLicense(license);
  const go = useNavStore((s) => s.go);
  if (!view.active || view.daysLeft === null || view.daysLeft > 5) return null;
  const left = view.daysLeft === 0 ? "ends today" : `ends in ${view.daysLeft} day${view.daysLeft === 1 ? "" : "s"}`;
  return (
    <div className="flex items-center justify-between gap-3 border-b border-amber-300/60 bg-amber-50 px-4 py-1.5 text-xs text-amber-900 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-200">
      <span>
        Your {view.isTrial ? "free trial" : "subscription"} {left}.
      </span>
      <button type="button" className="font-semibold hover:underline" onClick={() => go("settings", "account")}>
        Renew now →
      </button>
    </div>
  );
}

function SyncIndicator() {
  const { status, pendingCount, lastSyncAt, lastError } = useSyncStore();
  const online = useNetStore((s) => s.online);
  const waking = useNetStore((s) => s.waking);
  const go = useNavStore((s) => s.go);
  const label = !online
    ? pendingCount > 0
      ? `Offline · ${pendingCount} change${pendingCount === 1 ? "" : "s"} saved on this computer`
      : "Offline · data saved on this computer"
    : status === "syncing"
      ? waking
        ? "Waking up the server…"
        : "Syncing…"
      : status === "error"
        ? "Sync failed · will retry"
        : pendingCount > 0
          ? `${pendingCount} change${pendingCount === 1 ? "" : "s"} waiting to sync`
          : lastSyncAt
            ? `Synced ${new Date(lastSyncAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
            : "Online";
  const dot = !online ? "bg-amber-500" : status === "error" ? "bg-red-500" : pendingCount > 0 ? "bg-amber-500" : "bg-emerald-500";
  return (
    <button
      type="button"
      className="flex items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-muted"
      title={lastError ?? "Cloud sync: click for details, or to sync now"}
      onClick={() => {
        go("settings", "account");
        if (online) void useSyncStore.getState().syncNow({ manual: true }).catch(() => {});
      }}
    >
      {!online ? <CloudOff size={12} /> : <RefreshCw size={12} className={cx(status === "syncing" && "animate-spin")} />}
      <span className={cx("h-1.5 w-1.5 rounded-full", dot)} />
      {label}
    </button>
  );
}

function StatusBar() {
  const { status, refreshStatus, checking } = usePrinterStore();
  const go = useNavStore((s) => s.go);
  const sidebarOpen = useNavStore((s) => s.sidebarOpen);
  const toggleSidebar = useNavStore((s) => s.toggleSidebar);
  const [version, setVersion] = useState("");
  const update = useSystemStore((s) => updateAvailable(s.appControl) && s.appControl?.latest_app_version);
  useEffect(() => {
    api.appInfo().then((i) => setVersion(i.version)).catch(() => {});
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
      <span className="flex items-center gap-2">
        <SyncIndicator />
        {update && <span className="rounded bg-accent-soft px-1.5 py-0.5 font-medium text-accent">Update v{update} available</span>}
        {version && <span className="text-ink-3">v{version}</span>}
      </span>
    </footer>
  );
}
