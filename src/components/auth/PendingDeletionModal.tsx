import { useState } from "react";
import { AlertTriangle, RotateCcw, Trash2 } from "lucide-react";
import { Button, Field, Input, Modal } from "../ui";
import { confirmAction } from "../../services/confirm";
import { useAuthStore } from "../../stores/useAuthStore";
import { notify } from "../../stores/useToastStore";

export function PendingDeletionModal() {
  const { isPendingDeletion, purgeDate, user, busy, reactivateAccount, permanentlyDeleteAccount, signOut } =
    useAuthStore();
  const [password, setPassword] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const isEmailPassword = user?.providerIds.includes("password") ?? false;

  if (!isPendingDeletion) return null;

  const formattedPurge = purgeDate ? new Date(purgeDate).toLocaleDateString() : "30 days";
  const daysLeft = purgeDate
    ? Math.max(0, Math.ceil((Date.parse(purgeDate) - Date.now()) / (1000 * 60 * 60 * 24)))
    : 30;

  const handleReactivate = async () => {
    setLocalError(null);
    try {
      await reactivateAccount();
      notify.success("Account reactivated! Your cloud data has been restored.");
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : "Could not reactivate account.");
    }
  };

  const handlePermanentDelete = async () => {
    if (isEmailPassword && !password.trim()) {
      setLocalError("Please enter your password to permanently delete your account.");
      return;
    }
    const ok = await confirmAction(
      "Are you sure you want to permanently delete your account and all Desktop cloud data right now? This cannot be undone.",
      { danger: true, okLabel: "Delete Permanently" },
    );
    if (!ok) return;
    setLocalError(null);
    try {
      await permanentlyDeleteAccount(password.trim() || undefined);
      setPassword("");
      notify.success("Account permanently deleted.");
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : "Failed to permanently delete account.");
    }
  };

  return (
    <Modal
      open={isPendingDeletion}
      onClose={() => void signOut()}
      title={
        <span className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
          <AlertTriangle size={18} />
          Account Pending Deletion
        </span>
      }
      width="max-w-lg"
      footer={
        <>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void signOut()}>
            Sign out
          </Button>
          <Button variant="danger" size="sm" disabled={busy} onClick={() => void handlePermanentDelete()}>
            <Trash2 size={14} />
            Delete Permanently
          </Button>
          <Button variant="primary" size="sm" disabled={busy} onClick={() => void handleReactivate()}>
            <RotateCcw size={14} />
            {busy ? "Working..." : "Reactivate Account"}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-ink-2">
        <p>
          Your account (<span className="font-medium text-ink">{user?.email || "Signed-in user"}</span>) is scheduled for
          permanent deletion on <span className="font-semibold text-ink">{formattedPurge}</span> ({daysLeft} day(s)
          remaining).
        </p>
        <p>
          You can reactivate your account right now to keep your Desktop Pro subscription and cloud backups, or
          permanently erase your account immediately.
        </p>
        {isEmailPassword && (
          <Field label="Password (required only for permanent deletion)">
            <Input
              type="password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
            />
          </Field>
        )}
        {localError && <p className="text-xs text-red-600">{localError}</p>}
      </div>
    </Modal>
  );
}
