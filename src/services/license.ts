// License & app-control rules, evaluated the same way online (server answer)
// and offline (cached license + last server time), mirroring the backend's
// licenseMiddleware: suspended → expired → clock check.
import { APP_VERSION, compareVersions } from "./printigoApi";
import type { AppControl, License } from "../types/server";

export const CLOCK_TOLERANCE_MS = 24 * 60 * 60 * 1000;
const DAY = 86_400_000;

export type Gate = "maintenance" | "force_update" | "clock" | "suspended" | "paywall";

export interface LicenseView {
  plan: License["plan_type"] | null;
  isTrial: boolean;
  isLifetime: boolean;
  active: boolean;
  expiresAt: string | null;
  /** Whole days left (0 on the last day); null for lifetime / unknown. */
  daysLeft: number | null;
}

export function viewLicense(l: License | null, now = Date.now()): LicenseView {
  if (!l) return { plan: null, isTrial: false, isLifetime: false, active: false, expiresAt: null, daysLeft: null };
  const isLifetime = l.plan_type === "lifetime";
  const exp = l.subscription_expires_at ? Date.parse(l.subscription_expires_at) : NaN;
  const expired = !isLifetime && (!Number.isFinite(exp) || now > exp);
  return {
    plan: l.plan_type,
    isTrial: l.plan_type === "trial",
    isLifetime,
    active: l.is_active && !expired,
    expiresAt: l.subscription_expires_at,
    daysLeft: isLifetime || !Number.isFinite(exp) ? null : Math.max(0, Math.floor((exp - now) / DAY)),
  };
}

/** The device clock went back before a time the server already confirmed. */
export function clockTampered(lastServerTime: string | null, now = Date.now()): boolean {
  if (!lastServerTime) return false;
  const seen = Date.parse(lastServerTime);
  return Number.isFinite(seen) && now < seen - CLOCK_TOLERANCE_MS;
}

export function needsUpdate(c: AppControl | null, version = APP_VERSION): boolean {
  return Boolean(c?.min_app_version) && compareVersions(version, c!.min_app_version) < 0;
}

export function updateAvailable(c: AppControl | null, version = APP_VERSION): boolean {
  return Boolean(c?.latest_app_version) && compareVersions(version, c!.latest_app_version) < 0;
}

/** Highest-priority blocking screen, if any. */
export function evaluateGate(opts: {
  appControl: AppControl | null;
  license: License | null;
  lastServerTime: string | null;
  signedIn: boolean;
  now?: number;
}): Gate | null {
  const now = opts.now ?? Date.now();
  if (opts.appControl?.is_maintenance_mode) return "maintenance";
  if (needsUpdate(opts.appControl)) return "force_update";
  if (!opts.signedIn) return null;
  if (clockTampered(opts.lastServerTime, now)) return "clock";
  if (opts.license && !opts.license.is_active) return "suspended";
  if (opts.license && !viewLicense(opts.license, now).active) return "paywall";
  return null;
}
