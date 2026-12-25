import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { attachConsole } from "@tauri-apps/plugin-log";
import "./index.css";
import { App } from "./app/App";
import { ErrorBoundary } from "./app/ErrorBoundary";
import { applyTheme, useThemeStore } from "./stores/useThemeStore";

const themeState = useThemeStore.getState();
applyTheme(themeState.mode, themeState.preset);
void attachConsole().catch(() => {});

// Don't let the webview's default context menu / reload shortcuts get in the cashier's way.
if (import.meta.env.PROD) {
  window.addEventListener("contextmenu", (e) => {
    const t = e.target as HTMLElement;
    if (!(t.tagName === "INPUT" || t.tagName === "TEXTAREA")) e.preventDefault();
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
