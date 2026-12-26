// Cloud backups (mobile: backup_restore_screen) on the existing /backup API.
// Snapshots are mobile-compatible Printigo_Full_Backup files of the cloud data,
// so a backup made on the phone can be restored here and the other way round.
import { useCallback, useEffect, useState } from "react";
import { CloudUpload, Download, HardDriveDownload, Pin, PinOff, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { Badge, Button, Card, EmptyState } from "../ui";
import { api } from "../../services/api";
import { confirmAction } from "../../services/confirm";
import { printigoApi } from "../../services/printigoApi";
import { useNetStore } from "../../stores/useNetStore";
import { useSyncStore } from "../../stores/useSyncStore";
import { notify } from "../../stores/useToastStore";
import type { BackupSnapshot } from "../../types/server";

function blobToBase64(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}

function size(bytes: number) {
  return bytes > 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function CloudBackups() {
  const online = useNetStore((s) => s.online);
  const [items, setItems] = useState<BackupSnapshot[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await printigoApi.backup.snapshots());
    } catch (e) {
      setItems((s) => s ?? []);
      notify.error(e, "Could not load cloud backups");
    }
  }, []);

  useEffect(() => {
    if (online) void load();
  }, [online, load]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      notify.error(e);
    } finally {
      setBusy(null);
    }
  };

  const createNow = () =>
    run("create", async () => {
      // Upload pending changes first so the snapshot has everything.
      await useSyncStore.getState().syncNow();
      const file = await printigoApi.backup.export(true);
      const res = await printigoApi.backup.upload(file, { gzip: true, pin: false });
      notify.success(res.skipped ? "Nothing changed since the last backup" : "Cloud backup created");
      await load();
    });

  const download = (s: BackupSnapshot) =>
    run(`dl:${s.id}`, async () => {
      const blob = await printigoApi.backup.download(s.id);
      const stamp = s.createdAt.slice(0, 10);
      const path = await api.saveDownload(`Printigo-Backup-${stamp}.printigobackup`, await blobToBase64(blob));
      notify.success("Backup saved", path);
    });

  const restore = (s: BackupSnapshot) =>
    run(`restore:${s.id}`, async () => {
      const when = new Date(s.createdAt).toLocaleString();
      if (
        !(await confirmAction(
          `Restore the backup from ${when}? Your cloud data (and every device) goes back to that point. A safety backup of the current data is made first.`,
          { danger: true, okLabel: "Restore", title: "Restore backup" },
        ))
      )
        return;
      await printigoApi.backup.restore(s.id);
      await useSyncStore.getState().rebuildFromCloud();
      notify.success("Backup restored", "This computer now has the restored data.");
      await load();
    });

  const togglePin = (s: BackupSnapshot) =>
    run(`pin:${s.id}`, async () => {
      await printigoApi.backup.pin(s.id, !s.isPinned);
      await load();
    });

  const remove = (s: BackupSnapshot) =>
    run(`rm:${s.id}`, async () => {
      if (!(await confirmAction(`Delete the backup "${s.name}"?`, { danger: true, okLabel: "Delete" }))) return;
      await printigoApi.backup.remove(s.id);
      await load();
    });

  return (
    <Card
      title="Cloud backups"
      subtitle="Point-in-time copies of your cloud data, shared with the mobile app"
      actions={
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" icon={RefreshCw} disabled={!online || busy !== null} onClick={() => void load()}>
            Refresh
          </Button>
          <Button size="sm" variant="primary" icon={CloudUpload} loading={busy === "create"} disabled={!online || busy !== null} onClick={createNow}>
            Back up now
          </Button>
        </div>
      }
    >
      {!online ? (
        <p className="text-sm text-ink-3">Connect to the internet to see cloud backups.</p>
      ) : items === null ? (
        <p className="text-sm text-ink-3">Loading…</p>
      ) : items.length === 0 ? (
        <EmptyState icon={HardDriveDownload} title="No cloud backups yet">
          Make one now, or turn on auto backup in the mobile app.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((s) => (
            <li key={s.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 truncate text-sm font-medium text-ink">
                  {new Date(s.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
                  <Badge tone={s.kind === "safety" ? "amber" : s.kind === "auto" ? "blue" : "neutral"}>{s.kind}</Badge>
                  {s.isPinned && <Pin size={12} className="text-accent" />}
                </p>
                <p className="truncate text-xs text-ink-3">
                  {s.platform || "—"} · {s.productCount} products · {s.salesCount} bills · {s.khataCount} khata · {size(s.sizeBytes)}
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button size="sm" variant="ghost" title={s.isPinned ? "Unpin" : "Pin (kept forever)"} disabled={busy !== null} onClick={() => togglePin(s)}>
                  {s.isPinned ? <PinOff size={13} /> : <Pin size={13} />}
                </Button>
                <Button size="sm" variant="ghost" title="Save file to Downloads" loading={busy === `dl:${s.id}`} disabled={busy !== null} onClick={() => download(s)}>
                  <Download size={13} />
                </Button>
                <Button size="sm" icon={RotateCcw} loading={busy === `restore:${s.id}`} disabled={busy !== null} onClick={() => restore(s)}>
                  Restore
                </Button>
                <Button size="sm" variant="ghost" title="Delete" disabled={busy !== null || s.isPinned} onClick={() => remove(s)}>
                  <Trash2 size={13} />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
