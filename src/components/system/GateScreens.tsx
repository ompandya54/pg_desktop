// Full-screen blocking states (same order and copy as mobile): maintenance,
// force update, clock tampered, suspended and the paywall.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import QRCode from "qrcode";
import { Clock, Copy, Crown, Download, ExternalLink, Lock, LogOut, MessageCircle, RefreshCw, ShieldAlert, Wrench } from "lucide-react";
import logo from "../../assets/printigo-logo.png";
import { Button, Input, cx } from "../ui";
import { api } from "../../services/api";
import type { Gate } from "../../services/license";
import { ADMIN_UPI_FALLBACK, formatPrice, getPlans, isIndia, upiPayLink, type Plan } from "../../services/plans";
import { APP_VERSION, printigoApi } from "../../services/printigoApi";
import { useAuthStore } from "../../stores/useAuthStore";
import { useShopStore } from "../../stores/useShopStore";
import { useSystemStore } from "../../stores/useSystemStore";
import { notify } from "../../stores/useToastStore";
import type { PaymentRequest } from "../../types/server";

const SUPPORT_FALLBACK = "917016653952";

function whatsappUrl(phone: string | undefined, text: string) {
  const clean = (phone || "").replace(/[^\d]/g, "") || SUPPORT_FALLBACK;
  return `https://wa.me/${clean}?text=${encodeURIComponent(text)}`;
}

function open(url: string) {
  api.openExternalUrl(url).catch(async () => {
    await navigator.clipboard.writeText(url).catch(() => {});
    notify.info("Link copied", url);
  });
}

function GateCard({ icon: Icon, tone = "accent", title, children, actions }: { icon: typeof Lock; tone?: "accent" | "amber" | "red"; title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center bg-canvas p-6">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-8 text-center shadow-xl">
        <div
          className={cx(
            "mx-auto flex h-14 w-14 items-center justify-center rounded-2xl",
            tone === "accent" && "bg-accent-soft text-accent",
            tone === "amber" && "bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300",
            tone === "red" && "bg-red-100 text-red-600 dark:bg-red-950/40 dark:text-red-300",
          )}
        >
          <Icon size={26} />
        </div>
        <h1 className="mt-5 text-xl font-bold text-ink">{title}</h1>
        <div className="mt-2 text-sm leading-relaxed text-ink-2">{children}</div>
        {actions && <div className="mt-6 flex flex-col gap-2">{actions}</div>}
      </div>
    </div>
  );
}

function SignOutButton() {
  const signOut = useAuthStore((s) => s.signOut);
  return (
    <Button variant="ghost" icon={LogOut} onClick={() => void signOut()}>
      Sign out / Switch account
    </Button>
  );
}

function RetryButton({ onRetry, label = "Try again" }: { onRetry: () => Promise<unknown>; label?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="primary"
      size="lg"
      icon={RefreshCw}
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await onRetry();
        } finally {
          setBusy(false);
        }
      }}
    >
      {label}
    </Button>
  );
}

export function GateScreen({ gate }: { gate: Gate }) {
  const sys = useSystemStore();
  const signedIn = useAuthStore((s) => s.status === "signed_in");

  if (gate === "maintenance") {
    return (
      <GateCard icon={Wrench} tone="amber" title="Under Maintenance" actions={<RetryButton onRetry={sys.refreshAppControl} />}>
        {sys.gateMessage}
      </GateCard>
    );
  }
  if (gate === "force_update") {
    return (
      <GateCard
        icon={Download}
        title="Update Required"
        actions={
          <>
            <RetryButton onRetry={sys.refreshAppControl} label="I've updated, check again" />
            {sys.appControl?.support_phone_number && (
              <Button icon={MessageCircle} onClick={() => open(whatsappUrl(sys.appControl?.support_phone_number, "Hi Printigo Team, please send me the latest Printigo Desktop installer."))}>
                Get the latest version
              </Button>
            )}
          </>
        }
      >
        This version of Printigo Desktop (v{APP_VERSION}) is no longer supported. Please install v{sys.appControl?.latest_app_version || sys.appControl?.min_app_version} or newer to keep billing.
        <p className="mt-2 text-xs text-ink-3">Your data is safe on this computer and will sync after the update.</p>
      </GateCard>
    );
  }
  if (gate === "clock") {
    return (
      <GateCard
        icon={Clock}
        tone="red"
        title="Fix Your Date & Time"
        actions={
          <>
            <RetryButton
              onRetry={async () => {
                await sys.ping();
                sys.reevaluate();
              }}
              label="I've fixed it, check again"
            />
            {signedIn && <SignOutButton />}
          </>
        }
      >
        {sys.gateMessage || "Your computer's date or time looks wrong."} Open Windows Settings → Time &amp; language → Date &amp; time and turn on <b>Set time automatically</b>.
      </GateCard>
    );
  }
  if (gate === "suspended") {
    return (
      <GateCard
        icon={ShieldAlert}
        tone="red"
        title="Account Suspended"
        actions={
          <>
            <Button icon={MessageCircle} variant="primary" size="lg" onClick={() => open(whatsappUrl(sys.appControl?.support_phone_number, "Hi Printigo Team, my account is suspended. Please help."))}>
              Contact support on WhatsApp
            </Button>
            <RetryButton onRetry={sys.refreshLicense} label="Check again" />
            <SignOutButton />
          </>
        }
      >
        {sys.gateMessage || "This account has been suspended. Please contact Printigo support."}
      </GateCard>
    );
  }
  return <Paywall />;
}

function Paywall() {
  const { appControl, license, refreshLicense } = useSystemStore();
  const shop = useShopStore((s) => s.profile);
  const user = useAuthStore((s) => s.user);
  const india = isIndia(license?.country_code || shop?.countryCode);
  const [withPrinter, setWithPrinter] = useState(false);
  const plans = useMemo(() => getPlans(appControl, india, withPrinter), [appControl, india, withPrinter]);
  const [selected, setSelected] = useState(1);
  const plan: Plan | undefined = plans[Math.min(selected, plans.length - 1)];
  const upiId = appControl?.admin_upi_id?.trim() || ADMIN_UPI_FALLBACK;
  const upiLink = plan ? upiPayLink(upiId, plan.price, `Subscription - ${plan.title}`) : "";
  const [qr, setQr] = useState("");
  const [txn, setTxn] = useState("");
  const [busy, setBusy] = useState(false);
  const [latest, setLatest] = useState<PaymentRequest | null>(null);

  useEffect(() => {
    if (!india || !upiLink) return;
    QRCode.toDataURL(upiLink, { margin: 1, width: 360, errorCorrectionLevel: "M" }).then(setQr).catch(() => setQr(""));
  }, [india, upiLink]);

  useEffect(() => {
    printigoApi.payments.latest().then(setLatest).catch(() => {});
    void useSystemStore.getState().refreshAppControl();
    // Unlocks by itself once an admin approves the payment.
    const t = window.setInterval(() => void refreshLicense(), 30_000);
    return () => window.clearInterval(t);
  }, [refreshLicense]);

  const expired = license?.subscription_expires_at ? new Date(license.subscription_expires_at).toLocaleDateString() : null;
  const trialEnded = license?.plan_type === "trial";

  const submit = async () => {
    if (!plan) return;
    if (txn.replace(/[^a-z0-9]/gi, "").length < 6) {
      notify.warning("Enter the transaction / UTR ID", "It needs at least 6 letters or digits.");
      return;
    }
    setBusy(true);
    try {
      const req = await printigoApi.payments.create({
        plan_type: plan.key,
        plan_title: plan.title,
        currency: plan.currency,
        amount: plan.price,
        payment_method: india ? "UPI" : "PayPal",
        txn_reference: txn.trim(),
        country_code: license?.country_code || shop?.countryCode || undefined,
      });
      setLatest(req);
      setTxn("");
      notify.success("Payment submitted", "We'll unlock Printigo as soon as it's verified.");
    } catch (e) {
      notify.error(e, "Could not submit payment");
    } finally {
      setBusy(false);
    }
  };

  const whatsapp = () => {
    if (!plan) return;
    const text = [
      "Hi Printigo Team,",
      "My POS subscription has expired and I would like to renew!",
      "",
      `• Plan Selected: ${plan.title} (${formatPrice(plan.price, plan.currency)})`,
      `• Duration: ${plan.duration}`,
      `• Registered Phone: ${license?.phone_number || shop?.phone || "N/A"}`,
      `• Shop Name: ${license?.shop_name || shop?.name || "N/A"}`,
      `• Merchant Name: ${license?.owner_name || user?.displayName || "N/A"}`,
      `• User ID: ${license?.uid || user?.uid || "N/A"}`,
      "",
      `I have completed the payment of ${formatPrice(plan.price, plan.currency)}. Attached is my payment screenshot. Please activate my account.`,
    ].join("\n");
    open(whatsappUrl(appControl?.support_phone_number, text));
  };

  return (
    <div className="h-full overflow-y-auto bg-canvas">
      <div className="mx-auto flex max-w-5xl flex-col gap-6 p-6 lg:p-10">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img src={logo} alt="Printigo" className="h-11 w-11 rounded-xl object-contain" />
            <div>
              <p className="text-[11px] font-bold tracking-widest text-red-600 uppercase">Access Locked</p>
              <h1 className="text-xl font-bold text-ink">{trialEnded ? "Your Free Trial Has Ended" : "Subscription Expired"}</h1>
              <p className="text-xs text-ink-3">
                POS access is locked until subscription is renewed.{expired && ` Expired on ${expired}.`} Your data is safe.
              </p>
            </div>
          </div>
          <SignOutButton />
        </header>

        {latest?.status === "pending" && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-200">
            <span>
              Payment for <b>{latest.plan_title}</b> (ref {latest.txn_reference}) is being verified. This screen unlocks automatically once approved.
            </span>
            <RetryButton onRetry={refreshLicense} label="Check status" />
          </div>
        )}
        {latest?.status === "rejected" && (
          <div className="rounded-xl border border-red-300/60 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-700/50 dark:bg-red-950/30 dark:text-red-200">
            Your last payment ({latest.txn_reference}) was not approved{latest.rejection_reason ? `: ${latest.rejection_reason}` : "."} Please check the reference and submit again.
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
          <section>
            <h2 className="mb-3 text-sm font-semibold text-ink">Select a Plan to Unlock</h2>
            {plans.length === 0 ? (
              <p className="text-sm text-ink-3">Loading plans… Check your internet connection.</p>
            ) : (
              <div className="space-y-3">
                {plans.map((p, i) => (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => setSelected(i)}
                    className={cx(
                      "flex w-full items-center justify-between gap-4 rounded-xl border-2 bg-surface p-4 text-left transition-colors",
                      i === selected ? "border-accent ring-4 ring-accent/10" : "border-line hover:border-ink-3",
                    )}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        {p.key === "lifetime" && <Crown size={15} className="text-amber-500" />}
                        <span className="font-semibold text-ink">{p.title}</span>
                        {p.tag && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-bold text-accent">{p.tag}</span>}
                      </div>
                      <p className="mt-0.5 text-xs text-ink-3">
                        {p.duration} · {p.description}
                      </p>
                    </div>
                    <div className="text-right">
                      {p.originalPrice && <p className="num text-xs text-ink-3 line-through">{formatPrice(p.originalPrice, p.currency)}</p>}
                      <p className="num text-lg font-bold text-ink">{formatPrice(p.price, p.currency)}</p>
                    </div>
                  </button>
                ))}
                {india && (
                  <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-line px-4 py-3 text-sm text-ink-2">
                    <input type="checkbox" checked={withPrinter} onChange={(e) => setWithPrinter(e.target.checked)} className="h-4 w-4 accent-[var(--color-accent)]" />
                    <span>
                      <b className="text-ink">Add 58mm Thermal Printer</b>
                      <span className="block text-xs text-ink-3">Wireless receipt printer for monthly/yearly</span>
                    </span>
                  </label>
                )}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-line bg-surface p-5">
            {plan && india ? (
              <div className="text-center">
                <h2 className="text-sm font-semibold text-ink">Pay {formatPrice(plan.price, "INR")} via UPI</h2>
                <p className="mt-0.5 text-xs text-ink-3">Scan with any UPI app (GPay, PhonePe, Paytm…)</p>
                {qr ? <img src={qr} alt="UPI QR code" className="mx-auto mt-4 h-52 w-52 rounded-lg border border-line bg-white p-2" /> : <div className="mx-auto mt-4 h-52 w-52 animate-pulse rounded-lg bg-muted" />}
                <button
                  type="button"
                  className="mx-auto mt-3 inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1 font-mono text-xs text-ink-2 hover:bg-muted"
                  onClick={() => navigator.clipboard.writeText(upiId).then(() => notify.success("UPI ID copied", upiId))}
                >
                  {upiId} <Copy size={12} />
                </button>
              </div>
            ) : plan ? (
              <div className="text-center">
                <h2 className="text-sm font-semibold text-ink">Pay {formatPrice(plan.price, "USD")} via PayPal</h2>
                <Button
                  variant="primary"
                  size="lg"
                  icon={ExternalLink}
                  className="mt-4 w-full"
                  onClick={() => {
                    const handle = (appControl?.paypal_me_handle || "").trim().replace(/^https?:\/\//, "").replace(/^paypal\.me\//, "").replace(/\//g, "") || "printigopos";
                    open(`https://paypal.me/${handle}/${plan.price.toFixed(0)}USD`);
                  }}
                >
                  Open PayPal
                </Button>
              </div>
            ) : null}

            <div className="mt-5 border-t border-line pt-4">
              <p className="text-xs font-semibold text-ink">Already Paid? Submit Transaction ID</p>
              <div className="mt-2 flex gap-2">
                <Input value={txn} onChange={(e) => setTxn(e.target.value)} placeholder={india ? "UPI / UTR reference" : "PayPal transaction ID"} className="num" />
                <Button variant="primary" loading={busy} disabled={!plan} onClick={submit}>
                  Submit
                </Button>
              </div>
              <Button variant="ghost" icon={MessageCircle} className="mt-3 w-full" disabled={!plan} onClick={whatsapp}>
                Share screenshot on WhatsApp
              </Button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

/** Dismissible admin announcement from app-control. */
export function AnnouncementBanner() {
  const { appControl, announcementDismissed, dismissAnnouncement } = useSystemStore();
  if (!appControl?.is_announcement_active || announcementDismissed || !appControl.announcement_message) return null;
  return (
    <div className="flex items-center gap-3 border-b border-line bg-accent-soft px-4 py-2 text-xs text-ink">
      <span className="font-semibold text-accent">{appControl.announcement_title || "Announcement"}</span>
      <span className="min-w-0 flex-1 truncate" title={appControl.announcement_message}>
        {appControl.announcement_message}
      </span>
      <button type="button" className="text-ink-3 hover:text-ink" onClick={dismissAnnouncement}>
        Dismiss
      </button>
    </div>
  );
}
