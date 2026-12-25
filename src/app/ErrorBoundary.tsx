import { Component, type ErrorInfo, type ReactNode } from "react";
import { error as logError } from "@tauri-apps/plugin-log";

interface State {
  error: Error | null;
}

/** Last line of defence: a render crash shows a recoverable screen, and is logged to disk. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    void logError(`UI crash: ${error.message}\n${info.componentStack ?? ""}`).catch(() => {});
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-md rounded-lg border border-line bg-surface p-6">
          <h1 className="text-base font-semibold">Something went wrong on this screen</h1>
          <p className="mt-2 text-sm text-ink-2">Your data is safe — the current bill is kept. Reload the window to continue.</p>
          <pre className="mt-3 max-h-32 overflow-auto rounded bg-muted p-2 text-xs text-ink-2 selectable">{this.state.error.message}</pre>
          <button className="mt-4 h-9 rounded-md bg-accent px-4 text-sm font-medium text-white" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}
