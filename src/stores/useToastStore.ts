// Mirrors top_notification_banner.dart / snackbar_utils.dart: non-blocking toasts.
import { create } from "zustand";
import { toAppError } from "../services/api";

export type ToastKind = "success" | "error" | "info" | "warning";
export interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  message?: string;
  action?: { label: string; run: () => void };
  /** ms; 0 = sticky */
  duration: number;
}

interface ToastState {
  toasts: Toast[];
  push: (t: Omit<Toast, "id" | "duration"> & { duration?: number }) => number;
  dismiss: (id: number) => void;
}

let nextId = 1;

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  push: (t) => {
    const id = nextId++;
    const duration = t.duration ?? (t.kind === "error" ? 6000 : 3000);
    set({ toasts: [...get().toasts.slice(-3), { ...t, id, duration }] });
    if (duration > 0) setTimeout(() => get().dismiss(id), duration);
    return id;
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

export const notify = {
  success: (title: string, message?: string) => useToastStore.getState().push({ kind: "success", title, message }),
  info: (title: string, message?: string, action?: Toast["action"]) =>
    useToastStore.getState().push({ kind: "info", title, message, action, duration: action ? 6000 : undefined }),
  warning: (title: string, message?: string) => useToastStore.getState().push({ kind: "warning", title, message }),
  /** Accepts an AppError, Error or string. */
  error: (e: unknown, title?: string) => {
    const err = toAppError(e);
    console.error("[AppError]", err);
    return useToastStore.getState().push({
      kind: "error",
      title: title ?? err.message,
      message: title ? err.message : undefined,
    });
  },
};
