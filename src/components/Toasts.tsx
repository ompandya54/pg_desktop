import { AlertCircle, CheckCircle2, Info, TriangleAlert, X } from "lucide-react";
import { useToastStore } from "../stores/useToastStore";
import { cx } from "./ui";

const icons = {
  success: <CheckCircle2 size={16} className="text-emerald-600" />,
  error: <AlertCircle size={16} className="text-red-600" />,
  warning: <TriangleAlert size={16} className="text-amber-600" />,
  info: <Info size={16} className="text-accent" />,
};

export function Toasts() {
  const { toasts, dismiss } = useToastStore();
  return (
    <div className="pointer-events-none fixed right-4 bottom-10 z-50 flex w-80 flex-col gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cx("pointer-events-auto flex gap-2.5 rounded-lg border border-line bg-surface p-3 shadow-lg", t.kind === "error" && "border-red-200 dark:border-red-900")}>
          <span className="mt-0.5">{icons[t.kind]}</span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-ink">{t.title}</p>
            {t.message && <p className="mt-0.5 text-xs text-ink-2">{t.message}</p>}
            {t.action && (
              <button
                className="mt-1.5 text-xs font-semibold text-accent hover:underline"
                onClick={() => {
                  t.action!.run();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
          <button aria-label="Dismiss" className="h-5 w-5 shrink-0 text-ink-3 hover:text-ink" onClick={() => dismiss(t.id)}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
