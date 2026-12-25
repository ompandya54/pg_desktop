// Global hardware barcode scanner listener. Ignores keystrokes aimed at text
// fields (the POS search box handles scans typed into it itself).
import { useEffect, useRef } from "react";
import { createScanDetector } from "./scanDetector";

export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT";
}

export function useBarcodeScanner(onScan: (code: string) => void, enabled = true) {
  const cb = useRef(onScan);
  cb.current = onScan;

  useEffect(() => {
    if (!enabled) return;
    const detector = createScanDetector();
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) {
        detector.reset();
        return;
      }
      const code = detector.feed(e.key, e.timeStamp || performance.now());
      if (code) {
        e.preventDefault();
        cb.current(code);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [enabled]);
}
