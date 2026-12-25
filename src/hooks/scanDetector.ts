// Distinguishes a hardware barcode scanner (keyboard wedge) from a human:
// scanners "type" every character < ~50 ms apart and finish with Enter.

export interface ScanDetector {
  /** Feed a key; returns the scanned code when `key` is the terminating Enter. */
  feed: (key: string, timeMs: number) => string | null;
  reset: () => void;
}

export function createScanDetector(maxGapMs = 50, minLength = 4): ScanDetector {
  let buffer = "";
  let last = -Infinity;
  return {
    feed(key, t) {
      const gap = t - last;
      last = t;
      if (key === "Enter") {
        const code = gap <= maxGapMs * 2 && buffer.length >= minLength ? buffer : null;
        buffer = "";
        return code;
      }
      if (key.length !== 1) return null; // Shift etc.
      buffer = gap <= maxGapMs ? buffer + key : key;
      return null;
    },
    reset() {
      buffer = "";
      last = -Infinity;
    },
  };
}
