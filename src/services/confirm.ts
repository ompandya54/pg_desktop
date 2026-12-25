// Native confirmation dialog (window.confirm is not reliable inside Tauri webviews).
import { confirm } from "@tauri-apps/plugin-dialog";

export async function confirmAction(message: string, opts: { title?: string; okLabel?: string; danger?: boolean } = {}): Promise<boolean> {
  try {
    return await confirm(message, {
      title: opts.title ?? "Please confirm",
      kind: opts.danger ? "warning" : "info",
      okLabel: opts.okLabel ?? "OK",
      cancelLabel: "Cancel",
    });
  } catch {
    return window.confirm(message);
  }
}
