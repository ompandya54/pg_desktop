// Mirrors edit_shop_screen.dart, theme_selector_sheet.dart, user_manual_screen.dart,
// hardware_details_screen.dart and terms_privacy_screen.dart.
import { useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, Check, Cloud, CloudDownload, CloudUpload, Crown, ImagePlus, LogOut, Monitor, Moon, Printer, Sparkles, Sun, Trash2, UserCheck } from "lucide-react";
import { PrinterSettings } from "../components/settings/PrinterSettings";
import { Badge, Button, Card, cx, Field, Input, Kbd, Modal, NumberInput, Segmented, Select, Toggle } from "../components/ui";
import { api } from "../services/api";
import { confirmAction } from "../services/confirm";
import { startDesktopRazorpayCheckout } from "../services/razorpay";
import {
  MAC_APP_STORE_PRODUCT_ID,
  purchaseWithAppleStoreKit,
  restoreAppleStoreKitPurchases,
} from "../services/storekit";
import { useAuthStore } from "../stores/useAuthStore";
import { useNavStore } from "../stores/useNavStore";
import { usePrinterStore } from "../stores/usePrinterStore";
import { useProductStore } from "../stores/useProductStore";
import { useShopStore } from "../stores/useShopStore";
import {
  FREE_PRODUCT_LIMIT,
  getDesktopPlan,
  getPlanDisplayPrice,
  useSubscriptionStore,
} from "../stores/useSubscriptionStore";
import { useSyncStore, type BackupFrequency } from "../stores/useSyncStore";
import { THEME_PRESETS, useThemeStore, type ThemeMode } from "../stores/useThemeStore";
import { notify } from "../stores/useToastStore";
import type { ShopProfile } from "../types";

const TABS = [
  { key: "shop", label: "Shop profile" },
  { key: "billing", label: "Billing & tax" },
  { key: "printers", label: "Printers & hardware" },
  { key: "appearance", label: "Theme" },
  { key: "account", label: "Account & plan" },
  { key: "data", label: "Data" },
  { key: "help", label: "Help & shortcuts" },
  { key: "legal", label: "Terms & privacy" },
];

const CURRENCIES: { code: string; symbol: string; locale: string }[] = [
  { code: "INR", symbol: "₹", locale: "en-IN" },
  { code: "USD", symbol: "$", locale: "en-US" },
  { code: "EUR", symbol: "€", locale: "de-DE" },
  { code: "GBP", symbol: "£", locale: "en-GB" },
  { code: "AED", symbol: "AED", locale: "en-AE" },
  { code: "SAR", symbol: "SAR", locale: "en-SA" },
  { code: "BDT", symbol: "৳", locale: "en-BD" },
  { code: "NPR", symbol: "Rs", locale: "en-NP" },
  { code: "LKR", symbol: "Rs", locale: "en-LK" },
  { code: "PKR", symbol: "Rs", locale: "en-PK" },
  { code: "MYR", symbol: "RM", locale: "en-MY" },
  { code: "IDR", symbol: "Rp", locale: "id-ID" },
  { code: "PHP", symbol: "₱", locale: "en-PH" },
  { code: "NGN", symbol: "₦", locale: "en-NG" },
  { code: "KES", symbol: "KSh", locale: "en-KE" },
];

export function SettingsPage() {
  const tab = useNavStore((s) => s.settingsTab);
  const go = useNavStore((s) => s.go);
  return (
    <div className="flex h-full">
      <nav className="w-48 shrink-0 space-y-0.5 border-r border-line bg-surface p-3">
        <h1 className="px-2 pb-2 text-base font-semibold">Settings</h1>
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => go("settings", t.key)}
            className={cx("block h-8 w-full rounded-md px-2.5 text-left text-sm", tab === t.key ? "bg-accent-soft font-medium text-accent" : "text-ink-2 hover:bg-muted hover:text-ink")}
          >
            {t.label}
          </button>
        ))}
      </nav>
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl p-6">
          {tab === "shop" && <ShopProfileForm section="shop" />}
          {tab === "billing" && <ShopProfileForm section="billing" />}
          {tab === "printers" && (
            <div className="space-y-4">
              <HardwareDetailsCard />
              <PrinterSettings />
            </div>
          )}
          {tab === "appearance" && <Appearance />}
          {tab === "account" && <AccountSettings />}
          {tab === "data" && <DataSettings />}
          {tab === "help" && <Help />}
          {tab === "legal" && <TermsAndPrivacy />}
        </div>
      </div>
    </div>
  );
}

function ShopProfileForm({ section }: { section: "shop" | "billing" }) {
  const { profile, logoUrl, save, setLogo, removeLogo } = useShopStore();
  const [f, setF] = useState<ShopProfile | null>(profile);
  const [saving, setSaving] = useState(false);
  useEffect(() => setF(profile), [profile]);
  if (!f) return null;
  const set = <K extends keyof ShopProfile>(k: K, v: ShopProfile[K]) => setF((s) => (s ? { ...s, [k]: v } : s));
  const dirty = JSON.stringify(f) !== JSON.stringify(profile);

  const submit = async () => {
    setSaving(true);
    try {
      await save(f);
      notify.success("Settings saved");
    } catch (e) {
      notify.error(e);
    } finally {
      setSaving(false);
    }
  };

  const pickLogo = async () => {
    const path = await openDialog({ multiple: false, filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg"] }] });
    if (typeof path !== "string") return;
    try {
      await setLogo(path);
      notify.success("Logo updated");
    } catch (e) {
      notify.error(e);
    }
  };

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {section === "shop" ? (
        <>
          <Card title="Shop details">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Shop name *" className="col-span-2"><Input value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
              <Field label="Address" className="col-span-2">
                <textarea className="min-h-16 w-full rounded-md border border-line bg-surface px-3 py-2 text-sm focus:border-accent focus:ring-2 focus:ring-accent/20 focus:outline-none" value={f.address} onChange={(e) => set("address", e.target.value)} />
              </Field>
              <Field label="Phone"><Input value={f.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
              <Field label="Email"><Input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
              <Field label="GSTIN / Tax ID" hint="Printed under the shop name"><Input value={f.taxId} onChange={(e) => set("taxId", e.target.value)} /></Field>
            </div>
          </Card>
          <Card title="Receipt">
            <div className="flex gap-4">
              <button type="button" onClick={pickLogo} className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-dashed border-line bg-muted text-ink-3 hover:border-accent hover:text-accent" title="Choose logo">
                {logoUrl ? <img src={logoUrl} alt="Shop logo" className="h-full w-full object-contain p-1" /> : <ImagePlus size={22} />}
              </button>
              <div className="flex-1 space-y-2">
                <p className="text-sm text-ink-2">Logo prints in black &amp; white at the top of each receipt. A simple, high-contrast PNG works best.</p>
                <div className="flex gap-2">
                  <Button size="sm" onClick={pickLogo}>{logoUrl ? "Change logo" : "Upload logo"}</Button>
                  {logoUrl && <Button size="sm" variant="ghost" onClick={() => removeLogo().catch(notify.error)}>Remove</Button>}
                </div>
                {logoUrl && <Toggle checked={f.hideStoreNameWithLogo} onChange={(v) => set("hideStoreNameWithLogo", v)} label="Hide shop name when logo is printed" hint="Use when your logo already contains the name." />}
              </div>
            </div>
            <div className="mt-4 space-y-3 border-t border-line pt-4">
              <Field label="Footer message"><Input value={f.footerMessage} onChange={(e) => set("footerMessage", e.target.value)} /></Field>
              <Toggle checked={f.showOrderTokenSlip} onChange={(v) => set("showOrderTokenSlip", v)} label="Print order token slip" hint="Adds a tear-off kitchen / pickup token below the receipt." />
            </div>
          </Card>
        </>
      ) : (
        <>
          <Card title="Currency">
            <div className="grid grid-cols-3 gap-3">
              <Field label="Currency">
                <Select
                  value={f.currencyCode}
                  onChange={(e) => {
                    const c = CURRENCIES.find((x) => x.code === e.target.value);
                    if (c) setF({ ...f, currencyCode: c.code, currencySymbol: c.symbol, locale: c.locale });
                  }}
                >
                  {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code} ({c.symbol})</option>)}
                  {!CURRENCIES.some((c) => c.code === f.currencyCode) && <option value={f.currencyCode}>{f.currencyCode}</option>}
                </Select>
              </Field>
              <Field label="Symbol" hint="Shown on screen; receipts use an ASCII form (₹ → Rs.)"><Input value={f.currencySymbol} onChange={(e) => set("currencySymbol", e.target.value)} /></Field>
              <Field label="Number format"><Input value={f.locale} onChange={(e) => set("locale", e.target.value)} placeholder="en-IN" /></Field>
            </div>
          </Card>
          <Card title="Tax">
            <div className="grid grid-cols-3 gap-3">
              <Field label="Tax name"><Input value={f.taxLabel} onChange={(e) => set("taxLabel", e.target.value)} placeholder="GST, VAT…" /></Field>
              <Field label="Rate (%)"><NumberInput value={f.taxRate} min={0} onChange={(v) => set("taxRate", v)} /></Field>
            </div>
            <div className="mt-3">
              <Toggle checked={f.taxInclusive} onChange={(v) => set("taxInclusive", v)} label="Prices already include tax" hint="Tax is shown on the receipt but not added on top." />
            </div>
          </Card>
          <Card title="Stock">
            <Toggle
              checked={f.stockPolicy === "block"}
              onChange={(v) => set("stockPolicy", v ? "block" : "warn")}
              label="Block sales when stock runs out"
              hint="When off, the cashier is warned but can still sell (stock goes negative)."
            />
          </Card>
          <Card title="Default receipt width">
            <Segmented value={f.paperWidth} onChange={(v) => set("paperWidth", v)} options={[{ value: "58mm", label: "58 mm" }, { value: "80mm", label: "80 mm" }]} />
            <p className="mt-2 text-xs text-ink-2">Used for the on-screen preview when no printer is set. Each printer has its own width.</p>
          </Card>
        </>
      )}
      <div className="sticky bottom-0 flex justify-end gap-2 border-t border-line bg-canvas py-3">
        <Button disabled={!dirty} onClick={() => setF(profile)}>Discard</Button>
        <Button variant="primary" type="submit" disabled={!dirty || saving}>Save changes</Button>
      </div>
    </form>
  );
}

function Appearance() {
  const { mode, setMode, preset, setPreset } = useThemeStore();
  const opts: { value: ThemeMode; label: string; icon: typeof Sun }[] = [
    { value: "light", label: "Light", icon: Sun },
    { value: "dark", label: "Dark", icon: Moon },
    { value: "system", label: "Match system", icon: Monitor },
  ];
  return (
    <div className="space-y-4">
      <Card title="Theme mode">
        <div className="grid grid-cols-3 gap-3">
          {opts.map((o) => {
            const Icon = o.icon;
            return (
              <button
                key={o.value}
                onClick={() => setMode(o.value)}
                className={cx(
                  "flex flex-col items-center gap-2 rounded-lg border p-4 text-sm",
                  mode === o.value ? "border-accent bg-accent-soft text-accent" : "border-line hover:bg-muted",
                )}
              >
                <Icon size={20} /> {o.label}
              </button>
            );
          })}
        </div>
      </Card>
      <Card title="Accent color preset">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {THEME_PRESETS.map((p) => {
            const selected = preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setPreset(p.id)}
                className={cx(
                  "flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left text-xs font-medium transition-colors",
                  selected ? "border-accent bg-accent-soft text-accent" : "border-line hover:bg-muted",
                )}
              >
                <span
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white"
                  style={{ backgroundColor: p.accent }}
                >
                  {selected && <Check size={12} />}
                </span>
                <span className="truncate">{p.label}</span>
              </button>
            );
          })}
        </div>
      </Card>
    </div>
  );
}

function HardwareDetailsCard() {
  const status = usePrinterStore((s) => s.status);
  const printer = status?.printer;
  return (
    <Card title="Hardware details">
      {printer ? (
        <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
          <div>
            <p className="text-ink-3">Active Printer</p>
            <p className="mt-0.5 font-medium text-ink">{printer.name}</p>
          </div>
          <div>
            <p className="text-ink-3">Connection</p>
            <p className="mt-0.5 font-medium uppercase text-ink">{printer.connectionType}</p>
          </div>
          <div>
            <p className="text-ink-3">Paper Width</p>
            <p className="mt-0.5 font-medium text-ink">{printer.paperWidth}</p>
          </div>
          <div>
            <p className="text-ink-3">Status &amp; Cutter</p>
            <p className="mt-0.5 flex items-center gap-1.5 font-medium text-ink">
              <Printer size={12} />
              {status?.state} · {printer.autoCut ? "Auto-cut" : "Manual tear"}
            </p>
          </div>
        </div>
      ) : (
        <p className="text-xs text-ink-3">No default printer configured yet. Add one below to view live hardware details.</p>
      )}
    </Card>
  );
}

function AccountSettings() {
  const { status, user, signOut, deleteAccount } = useAuthStore();
  const { isDesktopPro, planId, expiresAt, trialUsed, startFreeTrial } = useSubscriptionStore();
  const {
    status: syncStatus,
    pendingCount,
    lastSyncAt,
    backupFrequency,
    backupTime,
    updateBackupSchedule,
    backupNow,
    restoreNow,
    refreshPending,
  } = useSyncStore();
  const productCount = useProductStore((s) => s.products.length);
  const [payingPlanId, setPayingPlanId] = useState<string | null>(null);
  const [isMas, setIsMas] = useState(false);
  const [masPrice, setMasPrice] = useState<string | null>(null);
  const [restoringMas, setRestoringMas] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const isEmailPassword = user?.providerIds.includes("password") ?? false;

  useEffect(() => {
    void refreshPending();
    void api
      .isMacAppStore()
      .then((flag) => {
        setIsMas(flag);
        if (flag) {
          void api
            .storekitFetchProduct(MAC_APP_STORE_PRODUCT_ID)
            .then((p) => setMasPrice(p.displayPrice))
            .catch(() => {});
        }
      })
      .catch(() => {});
  }, [refreshPending]);

  const handleBuy = async (plan: ReturnType<typeof getDesktopPlan>) => {
    setPayingPlanId(plan.id);
    try {
      if (isMas) {
        await purchaseWithAppleStoreKit();
      } else {
        await startDesktopRazorpayCheckout(plan);
      }
      notify.success("Desktop Pro activated! Unlimited items & cloud sync unlocked.");
    } catch (e) {
      notify.error(e, "Checkout not completed");
    } finally {
      setPayingPlanId(null);
    }
  };

  const handleRestoreMas = async () => {
    setRestoringMas(true);
    try {
      const ok = await restoreAppleStoreKitPurchases();
      if (ok) {
        notify.success("Desktop Pro subscription restored!");
      } else {
        notify.info("No active subscription found", "No previous Mac App Store subscription was found for this Apple ID.");
      }
    } catch (e) {
      notify.error(e, "Could not restore purchases");
    } finally {
      setRestoringMas(false);
    }
  };

  const handleDeleteAccount = async (permanent: boolean) => {
    if (permanent && isEmailPassword && !deletePassword.trim()) {
      setDeleteError("Password is required to permanently delete your account.");
      return;
    }
    if (permanent) {
      const confirmed = await confirmAction(
        "Permanently delete your account and all Desktop cloud backups right now? This cannot be undone and also deletes your Firebase login.",
        { danger: true, okLabel: "Delete Permanently" },
      );
      if (!confirmed) return;
    }
    setDeletingAccount(true);
    setDeleteError(null);
    try {
      await deleteAccount({
        password: deletePassword.trim() || undefined,
        permanent,
      });
      setDeleteModalOpen(false);
      setDeletePassword("");
      notify.success(
        permanent
          ? "Account permanently deleted."
          : "Account scheduled for deletion. Sign in within 30 days anytime to recover your data.",
      );
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : "Failed to delete account. Please try again.");
    } finally {
      setDeletingAccount(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card title="Signed-in account">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-accent-soft text-accent">
              <UserCheck size={18} />
            </div>
            <div>
              <p className="text-sm font-semibold text-ink">
                {status === "signed_in" ? user?.displayName || "Signed-in User" : "Offline Guest Mode"}
              </p>
              <p className="text-xs text-ink-3">
                {status === "signed_in" ? user?.email : "Sign in to enable Desktop Pro & Firebase cloud backup"}
              </p>
            </div>
          </div>
          <Button variant="secondary" onClick={() => void signOut()}>
            <LogOut size={14} />
            {status === "signed_in" ? "Sign out" : "Sign in / Switch account"}
          </Button>
        </div>
      </Card>

      <Card title="Desktop Plan & Billing">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Crown size={16} className={isDesktopPro ? "text-amber-500" : "text-ink-3"} />
              <span className="text-sm font-semibold text-ink">
                {isDesktopPro ? "Desktop Pro Active" : "Free Plan"}
              </span>
              <Badge tone={isDesktopPro ? "green" : "neutral"}>
                {isDesktopPro ? planId || "Pro" : `${productCount} / ${FREE_PRODUCT_LIMIT} items`}
              </Badge>
            </div>
            <p className="mt-1 text-xs text-ink-3">
              {isDesktopPro && expiresAt
                ? `Valid until ${new Date(expiresAt).toLocaleDateString()} · Desktop-only subscription`
                : `Free plan includes local offline billing up to ${FREE_PRODUCT_LIMIT} items.`}
            </p>
          </div>
        </div>

        {!isDesktopPro && !trialUsed && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/60 bg-amber-50/70 p-3.5 dark:border-amber-700/40 dark:bg-amber-950/25">
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
                <Sparkles size={16} />
              </div>
              <div>
                <p className="text-sm font-semibold text-ink">Try Desktop Pro Free for 15 Days</p>
                <p className="text-xs text-ink-2">
                  Unlock unlimited products, Firebase cloud backup &amp; auto-backup schedule — no card required.
                </p>
              </div>
            </div>
            <Button
              variant="primary"
              size="sm"
              onClick={async () => {
                try {
                  await startFreeTrial(15);
                  notify.success("15-day Desktop Pro trial activated!");
                } catch (e) {
                  notify.error(e);
                }
              }}
            >
              Start 15-Day Free Trial
            </Button>
          </div>
        )}

        {(!isDesktopPro || planId === "desktop_pro_trial") && (() => {
          const plan = getDesktopPlan();
          const { formatted } = getPlanDisplayPrice(plan);
          return (
            <div className="mt-4">
              <div className="flex flex-col justify-between rounded-xl border border-line p-4">
                <div>
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold text-ink">{plan.name}</p>
                    {plan.badge && <Badge tone="amber">{plan.badge}</Badge>}
                  </div>
                  <p className="num mt-1 text-2xl font-bold text-ink">
                    {masPrice ?? formatted} <span className="text-xs font-normal text-ink-3">/ year</span>
                  </p>
                  <p className="mt-1 text-xs text-ink-3">
                    Unlimited products · Firebase cloud backup · Scheduled auto-backup &amp; restore
                  </p>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    className="flex-1 justify-center"
                    disabled={payingPlanId !== null || restoringMas}
                    onClick={() => void handleBuy(plan)}
                  >
                    {payingPlanId === plan.id
                      ? isMas
                        ? "Confirming with Apple..."
                        : "Opening Razorpay..."
                      : isMas
                        ? "Subscribe with Apple"
                        : "Upgrade to Desktop Pro"}
                  </Button>
                  {isMas && (
                    <Button disabled={restoringMas || payingPlanId !== null} onClick={() => void handleRestoreMas()}>
                      {restoringMas ? "Restoring..." : "Restore Purchases"}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          );
        })()}
      </Card>

      <Card title="Firebase Cloud Backup">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent-soft text-accent">
                <Cloud size={18} />
              </div>
              <div>
                <p className="text-sm font-medium text-ink">
                  {!isDesktopPro
                    ? "Cloud sync locked on Free Plan"
                    : status !== "signed_in"
                      ? "Sign in to sync your store data"
                      : syncStatus === "syncing"
                        ? "Syncing with Firebase..."
                        : `${pendingCount} pending change(s) in local queue`}
                </p>
                <p className="text-xs text-ink-3">
                  {lastSyncAt
                    ? `Last backup: ${new Date(lastSyncAt).toLocaleString()}`
                    : "Incremental sync backs up your store changes automatically."}
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-line pt-3 sm:grid-cols-2">
            <Field label="Auto-Backup Time" hint="Daily shop-closing batch backup">
              <Input
                type="time"
                value={backupTime}
                disabled={!isDesktopPro || status !== "signed_in"}
                onChange={(e) => void updateBackupSchedule({ time: e.target.value })}
              />
            </Field>
            <Field label="Auto-Backup Frequency" hint="Schedule frequency for cloud backup">
              <Select
                value={backupFrequency}
                disabled={!isDesktopPro || status !== "signed_in"}
                onChange={(e) => void updateBackupSchedule({ frequency: e.target.value as BackupFrequency })}
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="manual">Manual only</option>
              </Select>
            </Field>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <Button
              variant="primary"
              size="sm"
              disabled={!isDesktopPro || status !== "signed_in" || syncStatus === "syncing"}
              onClick={async () => {
                try {
                  const res = await backupNow();
                  if (res) {
                    notify.success(`Backup complete! Pushed ${res.pushed} record(s) to cloud.`);
                  }
                } catch (e) {
                  notify.error(e, "Backup failed");
                }
              }}
            >
              <CloudUpload size={14} />
              {syncStatus === "syncing" ? "Backing up..." : "Backup Now"}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={!isDesktopPro || status !== "signed_in" || syncStatus === "syncing"}
              onClick={async () => {
                const ok = await confirmAction(
                  "This will download and merge your products, customers, bills, and shop settings from Cloud Firestore into this computer. Continue?",
                  { okLabel: "Restore Now" },
                );
                if (!ok) return;
                try {
                  const res = await restoreNow();
                  if (res) {
                    notify.success(
                      `Restore complete! Restored ${res.salesCount} sales and ${res.productsCount} products.`,
                    );
                  }
                } catch (e) {
                  notify.error(e, "Restore failed");
                }
              }}
            >
              <CloudDownload size={14} />
              Restore from Cloud
            </Button>
          </div>
        </div>
      </Card>

      {status === "signed_in" && (
        <Card title="Danger Zone">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-ink">Delete Account &amp; Data</p>
              <p className="text-xs text-ink-3">
                Deactivate with a 30-day recovery window or permanently erase your Desktop cloud account.
              </p>
            </div>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                setDeleteError(null);
                setDeletePassword("");
                setDeleteModalOpen(true);
              }}
            >
              <Trash2 size={14} />
              Delete Account
            </Button>
          </div>
        </Card>
      )}

      <Modal
        open={deleteModalOpen}
        onClose={() => !deletingAccount && setDeleteModalOpen(false)}
        title={
          <span className="flex items-center gap-2 text-red-600">
            <AlertTriangle size={18} />
            Delete Account
          </span>
        }
        width="max-w-lg"
        footer={
          <>
            <Button variant="ghost" size="sm" disabled={deletingAccount} onClick={() => setDeleteModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={deletingAccount}
              onClick={() => void handleDeleteAccount(true)}
            >
              Delete Permanently
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={deletingAccount}
              onClick={() => void handleDeleteAccount(false)}
            >
              <Trash2 size={14} />
              {deletingAccount ? "Deleting..." : "Deactivate (30 days)"}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-ink-2">
          <p>Are you sure you want to delete your account?</p>
          <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed">
            <li>Your account will be deactivated immediately.</li>
            <li>Your Desktop cloud backups and subscription will be preserved for 30 days.</li>
            <li>If you sign in within 30 days, you can reactivate your account and restore your data.</li>
            <li>After 30 days, your Desktop cloud data and account will be permanently wiped.</li>
          </ul>
          {isEmailPassword && (
            <Field label="Confirm Account Password (required for permanent deletion)">
              <Input
                type="password"
                placeholder="Enter your account password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                disabled={deletingAccount}
              />
            </Field>
          )}
          {deleteError && <p className="text-xs text-red-600">{deleteError}</p>}
        </div>
      </Modal>
    </div>
  );
}

function DataSettings() {
  const [info, setInfo] = useState<{ version: string; dataDir: string } | null>(null);
  const load = useProductStore((s) => s.load);
  useEffect(() => {
    api.appInfo().then(setInfo).catch(() => {});
  }, []);
  const seed = async (replace: boolean) => {
    if (replace && !(await confirmAction("Replace ALL products with the demo catalogue? Sales history is kept.", { danger: true, okLabel: "Replace" }))) return;
    try {
      const n = await api.seedDemoData(replace);
      await load();
      notify.success(`Loaded ${n} demo products`);
    } catch (e) {
      notify.error(e);
    }
  };
  return (
    <div className="space-y-4">
      <Card title="Where your data lives">
        <p className="text-sm text-ink-2">Everything is stored offline on this computer — no account or internet needed.</p>
        <p className="mt-2 rounded bg-muted px-3 py-2 font-mono text-xs selectable">{info?.dataDir ?? "…"}</p>
        <p className="mt-2 text-xs text-ink-3">Back up this folder (receipt_pos.db, images/) to keep a copy of your shop data.</p>
      </Card>
      <Card title="Demo catalogue">
        <p className="text-sm text-ink-2">50 restaurant items with variants plus 72 retail items (dairy, chocolates, biscuits, snacks, beverages, staples, household…) with barcodes and stock tracking.</p>
        <div className="mt-3 flex gap-2">
          <Button onClick={() => seed(false)}>Load into empty catalogue</Button>
          <Button variant="danger" onClick={() => seed(true)}>Replace all products</Button>
        </div>
      </Card>
      <p className="text-xs text-ink-3">ReceiptPrint - POS v{info?.version} · Developed by codehabit.in</p>
    </div>
  );
}

function Help() {
  const shortcuts: [string, string][] = [
    ["F1 / Ctrl F", "Focus product search"],
    ["Ctrl K", "SKU / barcode lookup"],
    ["Enter", "Add highlighted product (in search)"],
    ["↑ ↓", "Move through search results"],
    ["+ / −", "Change quantity of the last item"],
    ["F2", "Customer details"],
    ["F3", "Add custom item"],
    ["Ctrl P", "Print & save bill"],
    ["Ctrl S", "Save bill without printing"],
    ["Ctrl 1–5", "Billing · Inventory · Sales · Customers · Settings"],
    ["Ctrl B", "Show / hide sidebar"],
    ["Esc", "Close dialog / clear search"],
  ];
  return (
    <div className="space-y-4">
      <Card title="Keyboard shortcuts">
        <table className="w-full text-sm">
          <tbody className="divide-y divide-line">
            {shortcuts.map(([k, d]) => (
              <tr key={k}>
                <td className="w-40 py-1.5">{k.split(" / ").map((x, i) => <span key={x}>{i > 0 && " / "}<Kbd>{x}</Kbd></span>)}</td>
                <td className="py-1.5 text-ink-2">{d}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title="Barcode scanner">
        <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2">
          <li>Any USB or Bluetooth scanner in keyboard (HID) mode works — no driver needed.</li>
          <li>Configure the scanner to send <b>Enter</b> after each code (the factory default on most models).</li>
          <li>Scans are picked up on the Billing screen even when the search box isn't focused.</li>
          <li>Unknown codes offer a one-click “Add new product” with the barcode filled in.</li>
        </ul>
      </Card>
      <Card title="Printer setup">
        <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2">
          <li><b>USB thermal printer:</b> install the vendor driver, then add it as “Installed printer”. Receipts go through as raw ESC/POS.</li>
          <li><b>Network printer:</b> hold the feed button while powering on to print its self-test page, note the IP, then add it as “Network (LAN)”. Keep the PC on the same network.</li>
          <li><b>Serial / COM:</b> pick the port and match the baud rate printed on the self-test page (usually 9600 or 115200).</li>
          <li><b>Any other printer or PDF:</b> use “Print dialog”.</li>
          <li>58 mm rolls fit 32 characters per line, 80 mm rolls fit 48.</li>
        </ul>
      </Card>
      <Card title="Privacy">
        <p className="text-sm text-ink-2">
          ReceiptPrint - POS works offline with local SQLite storage. For Desktop Pro accounts, only your store data
          is synced securely to Firebase under your account. Support: codehabbit1@gmail.com
        </p>
      </Card>
    </div>
  );
}

function TermsAndPrivacy() {
  return (
    <div className="space-y-4">
      <Card title="Privacy Policy (Updated December 2026)">
        <div className="space-y-2 text-sm text-ink-2">
          <p>
            ReceiptPrint - POS stores your products, bills, stock movements, and customer ledger locally in an
            embedded SQLite database on your computer.
          </p>
          <p>
            If you sign in and upgrade to Desktop Pro, your store data is backed up securely to Google Firebase under
            your authenticated user account (`users/&#123;uid&#125;`). We never sell or share your business or customer
            data with third parties.
          </p>
        </div>
      </Card>
      <Card title="Terms of Service &amp; Subscription Policy">
        <div className="space-y-2 text-sm text-ink-2">
          <p>
            Desktop POS plans (Free and Desktop Pro) are separate from Mobile/Web plans. Free accounts support local
            offline billing up to {FREE_PRODUCT_LIMIT} products.
          </p>
          <p>
            <b>Plan &amp; Pricing Changes:</b> Current subscription plans, feature limits, trial durations, and pricing
            are subject to change in future releases. Any changes will apply to new purchases or renewals.
          </p>
        </div>
      </Card>
      <Card title="Support &amp; Contact">
        <p className="text-sm text-ink-2">
          For support, billing help, or data deletion requests, email{" "}
          <a href="mailto:codehabbit1@gmail.com" className="font-medium text-accent hover:underline">
            codehabbit1@gmail.com
          </a>
          .
        </p>
      </Card>
    </div>
  );
}
