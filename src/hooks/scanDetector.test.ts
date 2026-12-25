import { describe, expect, it } from "vitest";
import { createScanDetector } from "./scanDetector";

function type(d: ReturnType<typeof createScanDetector>, keys: string[], start: number, gap: number) {
  let out: string | null = null;
  keys.forEach((k, i) => {
    out = d.feed(k, start + i * gap) ?? out;
  });
  return out;
}

describe("scan detector", () => {
  it("detects fast keystrokes ending in Enter", () => {
    const d = createScanDetector();
    expect(type(d, [..."8901234567890", "Enter"], 0, 8)).toBe("8901234567890");
  });

  it("ignores human typing", () => {
    const d = createScanDetector();
    expect(type(d, [..."chai", "Enter"], 0, 140)).toBeNull();
  });

  it("drops slow prefix typed before a scan", () => {
    const d = createScanDetector();
    d.feed("x", 0);
    expect(type(d, [..."ABC123", "Enter"], 1000, 10)).toBe("ABC123");
  });

  it("ignores too-short bursts and modifier keys", () => {
    const d = createScanDetector();
    expect(type(d, ["a", "b", "Enter"], 0, 5)).toBeNull();
    expect(type(d, ["Shift", "A", "B", "C", "D", "Enter"], 100, 5)).toBe("ABCD");
  });
});
