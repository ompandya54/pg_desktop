// Account & plan + cloud sync (mobile: account_screen / subscription_screen).
import { useEffect, useState } from "react";
import { CheckCircle2, Cloud, CloudUpload, Crown, KeyRound, LogOut, RefreshCw, Trash2 } from "lucide-react";
import { Badge, Button, Card, Field, Input, Modal } from "../ui";
import { confirmAction } from "../../services/confirm";
import { formatPrice, getPlans, isIndia } from "../../services/plans";
import { viewLicense } from "../../services/license";
import { useAuthStore } from "../../stores/useAuthStore";
import { useNetStore } from "../../stores/useNetStore";
import { useShopStore } from "../../stores/useShopStore";
import { useSyncStore } from "../../stores/useSyncStore";
import { useSystemStore } from "../../stores/useSystemStore";
import { notify } from "../../stores/useToastStore";

const PLAN_LABEL: Record<string, string> = { trial: "Free Trial", monthly: "Monthly Pass", yearly: "Annual Pro", lifetime: "Lifetime Pass" };

function fmtDate(iso: string | null | undefined) {
  return iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—";
}

export function AccountSection() {
  const { user, signOut, deleteAccount } = useAuthStore();
  const { license, appControl, refreshLicense } = useSystemStore();
  const shop = useShopStore((s) => s.profile);
  const view = viewLicense(license);
  const [pwOpen, setPwOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  useEffect(() => {
    void refreshLicense();
  }, [refreshLicense]);

  const plans = getPlans(appControl, isIndia(license?.country_code || shop?.countryCode));
  const planLabel = view.plan ? PLAN_LABEL[view.plan] ?? view.plan : "—";

  return (
    <div className="space-y-4">
      <Card title="Account">
        <div className="flex items-center gap-4">
          {user?.avatar ? (
            <img src={user.avatar} alt="" className="h-12 w-12 rounded-full object-cover" referrerPolicy="no-referrer" />
          ) : (
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-accent-soft text-lg font-bold text-accent">
              {(user?.displayName || user?.email || "?").slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold text-ink">{user?.displayName || "Printigo user"}</p>
            <p className="truncate text-sm text-ink-2">{user?.email}</p>
            <p className="mt-0.5 text-xs text-ink-3">Signed in with {user?.provider === "google" ? "Google" : "email & password"}</p>
          </div>
          <div className="flex shrink-0 flex-col gap-2">
            {user?.providerIds.includes("password") && (
              <Button size="sm" icon={KeyRound} onClick={() => setPwOpen(true)}>
                Change password
              </Button>
            )}
            <Button
              size="sm"
              icon={LogOut}
              onClick={async () => {
                const pending = useSyncStore.getState().pendingCount;
                const msg =
                  pending > 0
                    ? `${pending} change(s) haven't reached the cloud yet. They stay on this computer and upload when you sign in again with this account.`
                    : "You can sign back in any time; your data stays on this computer and in the cloud.";
                if (await confirmAction(`Sign out? ${msg}`, { okLabel: "Sign out" })) await signOut();
              }}
            >
              Sign out
            </Button>
          </div>
        </div>
      </Card>

      <Card
        title="Plan"
        actions={
          <Button size="sm" variant="ghost" icon={RefreshCw} onClick={() => void refreshLicense()}>
            Refresh
          </Button>
        }
      >
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Crown size={20} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 font-semibold text-ink">
              {planLabel}
              <Badge tone={view.active ? "green" : "red"}>{view.active ? "Active" : "Expired"}</Badge>
            </p>
            <p className="text-sm text-ink-2">
              {view.isLifetime
                ? "Lifetime access, no renewals."
                : view.expiresAt
                  ? `${view.active ? "Valid till" : "Expired on"} ${fmtDate(view.expiresAt)}${view.active && view.daysLeft !== null ? ` · ${view.daysLeft} day${view.daysLeft === 1 ? "" : "s"} left` : ""}`
                  : "Sign in online once to load your plan."}
            </p>
          </div>
        </div>
        {!view.isLifetime && plans.length > 0 && (
          <div className="mt-4 grid gap-2 border-t border-line pt-4 sm:grid-cols-3">
            {plans.map((p) => (
              <div key={p.key} className="rounded-lg border border-line p-3">
                <p className="text-xs font-semibold text-ink">{p.title}</p>
                <p className="num mt-1 text-lg font-bold text-ink">{formatPrice(p.price, p.currency)}</p>
                <p className="text-[11px] text-ink-3">{p.duration}</p>
              </div>
            ))}
            <p className="text-xs text-ink-3 sm:col-span-3">
              Renewal works the same as on mobile: pay by UPI / PayPal and submit the transaction ID. When the plan ends, the renewal screen opens on its own; one plan covers your phone and this computer.
            </p>
          </div>
        )}
      </Card>

      <SyncCard />

      <Card title="Delete account">
        <p className="text-sm text-ink-2">Schedules your account and its cloud data for deletion in 30 days. You can reactivate any time before that by signing in.</p>
        <Button className="mt-3" variant="danger" icon={Trash2} onClick={() => setDeleteOpen(true)}>
          Delete account…
        </Button>
      </Card>

      {pwOpen && <ChangePasswordModal onClose={() => setPwOpen(false)} />}
      {deleteOpen && (
        <Modal open title="Delete account?" onClose={() => setDeleteOpen(false)}>
          <p className="text-sm text-ink-2">
            Your account will be scheduled for deletion. Billing stops on all devices, and after 30 days your cloud data is removed for good. Data on this computer is not deleted.
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <Button onClick={() => setDeleteOpen(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={async () => {
                try {
                  await deleteAccount();
                  setDeleteOpen(false);
                  notify.success("Deletion scheduled", "Sign in again within 30 days to keep your account.");
                } catch (e) {
                  notify.error(e, "Could not delete account");
                }
              }}
            >
              Schedule deletion
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function SyncCard() {
  const { status, pendingCount, lastSyncAt, lastError, lastReport, syncNow, reuploadAll, rebuildFromCloud, refreshPending } = useSyncStore();
  const online = useNetStore((s) => s.online);
  const [busy, setBusy] = useState<"reupload" | "rebuild" | null>(null);

  useEffect(() => {
    void refreshPending();
  }, [refreshPending]);

  return (
    <Card
      title="Cloud sync"
      subtitle="Bills, products, stock, khata, tables and held orders stay in step with Printigo on your phone."
      actions={
        <Button size="sm" variant="primary" icon={RefreshCw} loading={status === "syncing"} disabled={!online} onClick={() => void syncNow({ manual: true })}>
          Sync now
        </Button>
      }
    >
      <div className="grid grid-cols-3 gap-3 text-sm">
        <div className="rounded-lg bg-muted px-3 py-2">
          <p className="text-[11px] text-ink-3">Status</p>
          <p className="mt-0.5 flex items-center gap-1.5 font-medium text-ink">
            {!online ? (
              "Offline"
            ) : status === "syncing" ? (
              "Syncing…"
            ) : status === "error" ? (
              <span className="text-danger">Failed</span>
            ) : (
              <>
                <CheckCircle2 size={14} className="text-emerald-600" /> Ready
              </>
            )}
          </p>
        </div>
        <div className="rounded-lg bg-muted px-3 py-2">
          <p className="text-[11px] text-ink-3">Waiting to upload</p>
          <p className="num mt-0.5 font-medium text-ink">{pendingCount}</p>
        </div>
        <div className="rounded-lg bg-muted px-3 py-2">
          <p className="text-[11px] text-ink-3">Last synced</p>
          <p className="mt-0.5 font-medium text-ink">{lastSyncAt ? new Date(lastSyncAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "Never"}</p>
        </div>
      </div>
      {lastError && <p className="mt-3 text-xs text-danger">{lastError}</p>}
      {lastReport && lastReport.rejected > 0 && (
        <p className="mt-3 text-xs text-amber-700 dark:text-amber-300">{lastReport.rejected} record(s) were refused by the server last time (invalid data). Edit and save them again to retry.</p>
      )}
      <p className="mt-3 text-xs text-ink-3">
        Billing never waits for the internet. Changes are saved here first and upload a few seconds later, or as soon as you're back online.
      </p>
      <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
        <Button
          size="sm"
          icon={CloudUpload}
          loading={busy === "reupload"}
          disabled={!online || busy !== null}
          onClick={async () => {
            if (!(await confirmAction("Upload everything on this computer to the cloud again? Use this if your phone is missing data from this computer.", { okLabel: "Re-upload" }))) return;
            setBusy("reupload");
            await reuploadAll().finally(() => setBusy(null));
          }}
        >
          Re-upload all data
        </Button>
        <Button
          size="sm"
          icon={Cloud}
          loading={busy === "rebuild"}
          disabled={!online || busy !== null}
          onClick={async () => {
            const warn = pendingCount > 0 ? ` ${pendingCount} change(s) that haven't uploaded yet will be lost.` : "";
            if (!(await confirmAction(`Replace the data on this computer with the cloud copy?${warn}`, { danger: true, okLabel: "Replace" }))) return;
            setBusy("rebuild");
            await rebuildFromCloud().finally(() => setBusy(null));
          }}
        >
          Download fresh copy from cloud
        </Button>
      </div>
    </Card>
  );
}

function ChangePasswordModal({ onClose }: { onClose: () => void }) {
  const changePassword = useAuthStore((s) => s.changePassword);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal open title="Change password" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (next.length < 6) return setErr("The new password must be at least 6 characters.");
          setBusy(true);
          setErr(null);
          try {
            await changePassword(current, next);
            notify.success("Password changed", "Other devices will need to sign in again.");
            onClose();
          } catch {
            setErr(useAuthStore.getState().error ?? "Could not change password");
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Current password">
          <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus />
        </Field>
        <Field label="New password">
          <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} placeholder="At least 6 characters" />
        </Field>
        {err && <p className="text-xs text-danger">{err}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy}>
            Update password
          </Button>
        </div>
      </form>
    </Modal>
  );
}

