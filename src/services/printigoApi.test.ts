import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, API_BASE, compareVersions, onApiError, printigoApi, request, setAuthToken } from "./printigoApi";
import { useNetStore } from "../stores/useNetStore";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("printigoApi", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    setAuthToken(null);
    onApiError(null);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("unwraps the success envelope and sends platform + auth + device-time headers", async () => {
    setAuthToken("jwt123");
    fetchMock.mockResolvedValue(json(200, { success: true, message: "ok", data: { id: "u1", name: "A" } }));
    const me = await printigoApi.auth.me();
    expect(me).toEqual({ id: "u1", name: "A" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API_BASE}/auth/me`);
    expect(init.headers.Authorization).toBe("Bearer jwt123");
    expect(init.headers["x-platform"]).toBe("desktop");
    expect(Date.parse(init.headers["x-device-time"])).not.toBeNaN();
  });

  it("public calls send no token and no device time", async () => {
    setAuthToken("jwt123");
    fetchMock.mockResolvedValue(json(200, { success: true, data: { requiresVerification: true, email: "a@b.c" } }));
    await printigoApi.auth.login("a@b.c", "secret1");
    const init = fetchMock.mock.calls[0][1];
    expect(init.headers.Authorization).toBeUndefined();
    expect(init.headers["x-device-time"]).toBeUndefined();
    expect(JSON.parse(init.body)).toEqual({ email: "a@b.c", password: "secret1" });
  });

  it("throws ApiError with the server code and broadcasts gate codes", async () => {
    const seen: string[] = [];
    onApiError((e) => seen.push(e.code));
    fetchMock.mockResolvedValueOnce(json(402, { success: false, code: "LICENSE_EXPIRED", message: "Plan expired", details: null }));
    await expect(printigoApi.shop.get()).rejects.toMatchObject({ status: 402, code: "LICENSE_EXPIRED", message: "Plan expired" });
    fetchMock.mockResolvedValueOnce(json(409, { success: false, code: "TOTAL_MISMATCH", message: "x", details: { grandTotal: 1 } }));
    await expect(printigoApi.sales.create({})).rejects.toMatchObject({ code: "TOTAL_MISMATCH", details: { grandTotal: 1 } });
    expect(seen).toEqual(["LICENSE_EXPIRED"]); // business errors are not gates
  });

  it("a network failure becomes a retryable NETWORK_ERROR", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const err = await printigoApi.health().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.isNetwork).toBe(true);
    expect(err.code).toBe("NETWORK_ERROR");
    expect(useNetStore.getState().inflight).toBe(0);
  });

  it("times out and flags the waking-server state on slow responses", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation((_url: string, init: RequestInit) =>
      new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))));
    const p = request("GET", "/health", { timeoutMs: 10_000 }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(4_500);
    expect(useNetStore.getState().waking).toBe(true);
    await vi.advanceTimersByTimeAsync(6_000);
    const err = (await p) as { code: string };
    expect(err.code).toBe("TIMEOUT");
    expect(useNetStore.getState().waking).toBe(false);
  });

  it("encodes query strings and path ids", async () => {
    fetchMock.mockResolvedValue(json(200, { success: true, data: { productsAffected: 2 } }));
    await printigoApi.categories.remove("Tea & Snacks", true);
    expect(fetchMock.mock.calls[0][0]).toBe(`${API_BASE}/categories/Tea%20%26%20Snacks?deactivate=true`);
  });

  it("compares app versions", () => {
    expect(compareVersions("1.0.10", "1.0.9")).toBe(1);
    expect(compareVersions("1.0.4+10", "1.0.4")).toBe(0);
    expect(compareVersions("0.9.0", "1.0.0")).toBe(-1);
  });
});
