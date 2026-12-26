// Session state kept in SQLite app_settings so the app opens signed-in and
// keeps working offline (token, user, last known license, app-control).
import { api } from "./api";
import { setAuthToken } from "./printigoApi";
import type { ApiUser, AppControl, License } from "../types/server";

export const SESSION_KEYS = {
  token: "auth.token",
  user: "auth.user",
  provider: "auth.provider",
  license: "license.cache",
  /** Server time of the last license answer: the clock can't go back past it. */
  serverTime: "license.server_time",
  appControl: "config.app_control",
  shopSetup: "shop_setup_completed",
} as const;

export interface StoredSession {
  token: string | null;
  user: ApiUser | null;
  provider: "password" | "google" | null;
  license: License | null;
  serverTime: string | null;
  appControl: AppControl | null;
  shopSetupCompleted: boolean;
}

const parse = <T>(raw: string | undefined): T | null => {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
};

export async function loadSession(): Promise<StoredSession> {
  const v = await api.getSettingsBatch(Object.values(SESSION_KEYS));
  const token = v[SESSION_KEYS.token] || null;
  setAuthToken(token);
  const provider = v[SESSION_KEYS.provider];
  return {
    token,
    user: parse<ApiUser>(v[SESSION_KEYS.user]),
    provider: provider === "google" || provider === "password" ? provider : null,
    license: parse<License>(v[SESSION_KEYS.license]),
    serverTime: v[SESSION_KEYS.serverTime] || null,
    appControl: parse<AppControl>(v[SESSION_KEYS.appControl]),
    shopSetupCompleted: v[SESSION_KEYS.shopSetup] === "true",
  };
}

export async function saveSession(token: string, user: ApiUser, provider: "password" | "google"): Promise<void> {
  setAuthToken(token);
  await api.setSettingsBatch({
    [SESSION_KEYS.token]: token,
    [SESSION_KEYS.user]: JSON.stringify(user),
    [SESSION_KEYS.provider]: provider,
  });
}

export async function saveToken(token: string): Promise<void> {
  setAuthToken(token);
  await api.setSetting(SESSION_KEYS.token, token);
}

export async function saveUser(user: ApiUser): Promise<void> {
  await api.setSetting(SESSION_KEYS.user, JSON.stringify(user));
}

export async function saveLicense(license: License): Promise<void> {
  await api.setSettingsBatch({
    [SESSION_KEYS.license]: JSON.stringify(license),
    [SESSION_KEYS.serverTime]: license.serverTime || new Date().toISOString(),
  });
}

export async function saveAppControl(c: AppControl): Promise<void> {
  await api.setSetting(SESSION_KEYS.appControl, JSON.stringify(c));
}

/** Signs out locally. Business data stays (it belongs to this account and is synced). */
export async function clearSession(): Promise<void> {
  setAuthToken(null);
  await api.setSettingsBatch({
    [SESSION_KEYS.token]: "",
    [SESSION_KEYS.user]: "",
    [SESSION_KEYS.provider]: "",
    [SESSION_KEYS.license]: "",
    [SESSION_KEYS.serverTime]: "",
  });
}
