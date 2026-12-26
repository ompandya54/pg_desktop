import { describe, expect, it } from "vitest";
import { clockTampered, evaluateGate, viewLicense } from "./license";
import { getPlans, upiPayLink } from "./plans";
import { presetForCountry } from "./regions";
import type { AppControl, License } from "../types/server";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const DAY = 86_400_000;
const lic = (over: Partial<License> = {}): License =>
  ({ uid: "u", email: "", owner_name: "", shop_name: "", phone_number: "", plan_type: "trial", is_active: true, trial_days: 7,
     subscription_expires_at: new Date(NOW + 3 * DAY).toISOString(), country_code: "IN", serverTime: new Date(NOW).toISOString(), ...over }) as License;
const control = (over: Partial<AppControl> = {}) =>
  ({ min_app_version: "", latest_app_version: "", is_maintenance_mode: false, maintenance_message: "", monthly_price: 199, monthly_original_price: 399,
     yearly_price: 999, yearly_original_price: 2399, lifetime_price: 4999, lifetime_original_price: 0, printer_price: 1500,
     monthly_price_usd: 5, monthly_original_price_usd: 0, yearly_price_usd: 29, yearly_original_price_usd: 0, lifetime_price_usd: 99,
     lifetime_original_price_usd: 0, ...over }) as AppControl;

describe("gates (same order as the backend middleware)", () => {
  const g = (o: Partial<Parameters<typeof evaluateGate>[0]>) =>
    evaluateGate({ appControl: control(), license: lic(), lastServerTime: new Date(NOW).toISOString(), signedIn: true, now: NOW, ...o });
  it("active trial is open", () => expect(g({})).toBeNull());
  it("maintenance beats everything", () => expect(g({ appControl: control({ is_maintenance_mode: true }), license: lic({ is_active: false }) })).toBe("maintenance"));
  it("force update", () => expect(g({ appControl: control({ min_app_version: "99.0.0" }) })).toBe("force_update"));
  it("clock set back more than a day", () => expect(g({ lastServerTime: new Date(NOW + 2 * DAY).toISOString() })).toBe("clock"));
  it("suspended before expired", () => expect(g({ license: lic({ is_active: false, subscription_expires_at: new Date(NOW - DAY).toISOString() }) })).toBe("suspended"));
  it("expired → paywall", () => expect(g({ license: lic({ subscription_expires_at: new Date(NOW - 1000).toISOString() }) })).toBe("paywall"));
  it("lifetime never expires", () => expect(g({ license: lic({ plan_type: "lifetime", subscription_expires_at: null }) })).toBeNull());
  it("signed out only sees app-wide gates", () => expect(g({ signedIn: false, license: lic({ is_active: false }) })).toBeNull());
  it("clock tolerance is 24h", () => {
    expect(clockTampered(new Date(NOW + 23 * 3_600_000).toISOString(), NOW)).toBe(false);
    expect(clockTampered(new Date(NOW + 25 * 3_600_000).toISOString(), NOW)).toBe(true);
  });
  it("days left", () => expect(viewLicense(lic(), NOW).daysLeft).toBe(3));
});

describe("plans & UPI (mobile parity)", () => {
  it("INR plans with printer add-on", () => {
    const p = getPlans(control(), true, true);
    expect(p.map((x) => x.title)).toEqual(["Monthly Pass + Printer", "Annual Pro + Printer", "Lifetime Pass"]);
    expect(p[0].price).toBe(1699);
    expect(p[2].price).toBe(4999);
  });
  it("USD plans", () => {
    const p = getPlans(control(), false);
    expect(p.map((x) => [x.currency, x.price])).toEqual([["USD", 5], ["USD", 29], ["USD", 99]]);
  });
  it("UPI deep link", () => {
    expect(upiPayLink("growoora@postbank", 999, "Subscription - Annual Pro")).toBe(
      "upi://pay?pa=growoora@postbank&pn=Printigo&am=999.00&cu=INR&tn=Subscription%20-%20Annual%20Pro",
    );
  });
});

describe("region presets", () => {
  it("india uses IST, GST split and Rs. on the printer", () => {
    const p = presetForCountry("in");
    expect([p.currencyCode, p.printerCurrencySymbol, p.splitGstCgstSgst, p.useLocalTimezone]).toEqual(["INR", "Rs.", true, false]);
  });
  it("euro zone and unknown fall back like mobile", () => {
    expect(presetForCountry("DE").currencyCode).toBe("EUR");
    expect(presetForCountry("ZZ").currencyCode).toBe("USD");
    expect(presetForCountry("KE").taxIdLabel).toBe("KRA PIN");
  });
});
