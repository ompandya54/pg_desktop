// Sign-in with the Printigo backend (email + OTP verification, or Google).
// The session (JWT, user, last license) lives in SQLite, so the app opens
// signed in and keeps billing offline; it only signs out on a real 401.
import { create } from "zustand";
import { api } from "../services/api";
import { getGoogleIdToken } from "../services/googleAuth";
import { apiErrorMessage, ApiError, printigoApi } from "../services/printigoApi";
import { clearSession, loadSession, saveLicense, saveSession, saveToken, saveUser, SESSION_KEYS } from "../services/session";
import { bindSyncOwner } from "../services/syncEngine";
import type { ApiUser, AuthResult } from "../types/server";
import { useSystemStore } from "./useSystemStore";

export type AuthStatus = "loading" | "unauthenticated" | "signed_in";
export type Provider = "password" | "google";

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  avatar: string | null;
  isVerified: boolean;
  provider: Provider;
  /** Kept for screens that check `providerIds.includes("password")`. */
  providerIds: string[];
}

export const OTP_RESEND_SECONDS = 60;

interface AuthState {
  status: AuthStatus;
  user: AuthUser | null;
  shopSetupCompleted: boolean;
  isPendingDeletion: boolean;
  purgeDate: string | null;
  /** Email waiting for its OTP (after register, or a login of an unverified account). */
  pendingVerification: string | null;
  /** Epoch ms when "Resend code" unlocks. */
  otpResendAt: number;
  busy: boolean;
  error: string | null;
  /** Set when sign-in replaced another account's local data. */
  switchedAccount: boolean;

  init: () => Promise<void>;
  signInEmail: (email: string, password: string) => Promise<void>;
  signUpEmail: (name: string, email: string, password: string, shopName?: string) => Promise<void>;
  verifyOtp: (otp: string) => Promise<void>;
  resendOtp: () => Promise<void>;
  cancelVerification: () => void;
  requestPasswordReset: (email: string) => Promise<void>;
  resetPassword: (email: string, otp: string, newPassword: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  signInGoogle: () => Promise<void>;
  markShopSetupCompleted: () => Promise<void>;
  signOut: (reason?: string) => Promise<void>;
  /** Default: schedule deletion in 30 days. `permanent`: delete now (needs re-auth). */
  deleteAccount: (opts?: { password?: string; permanent?: boolean }) => Promise<void>;
  permanentlyDeleteAccount: (password?: string) => Promise<void>;
  reactivateAccount: () => Promise<void>;
  clearError: () => void;
}

function toAuthUser(u: ApiUser, provider: Provider): AuthUser {
  return {
    uid: u.id,
    email: u.email,
    displayName: u.name || u.email.split("@")[0] || "Owner",
    avatar: u.avatar ?? null,
    isVerified: u.isVerified,
    provider,
    providerIds: [provider],
  };
}

export function friendlyAuthError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.isNetwork) return "No internet connection. Connect once to sign in; billing then works offline.";
    if (e.isTimeout) return "The server is waking up. Please try again in a moment.";
    switch (e.code) {
      case "INVALID_CREDENTIALS":
        return "Invalid email or password.";
      case "DUPLICATE_ENTRY":
        return "An account with this email already exists. Sign in instead.";
      case "USE_GOOGLE_AUTH":
        return "This account uses Google. Continue with Google instead.";
      case "INVALID_GOOGLE_TOKEN":
      case "GOOGLE_NOT_CONFIGURED":
        return "Google sign-in is not available right now. Use email and password.";
      case "INVALID_OTP":
        return "That code is not correct. Check the email and try again.";
      case "OTP_EXPIRED":
        return "That code has expired. Request a new one.";
      case "OTP_RECENTLY_SENT":
        return "A code was just sent. Please wait a minute before asking again.";
    }
  }
  return apiErrorMessage(e, "Sign-in failed. Please try again.");
}

export const useAuthStore = create<AuthState>((set, get) => {
  /** Shared tail of every successful sign-in. */
  async function finishSignIn(res: AuthResult, provider: Provider) {
    if (!res.token || !res.user) throw new Error("The server did not return a session.");
    await saveSession(res.token, res.user, provider);
    const user = toAuthUser(res.user, provider);
    const sys = useSystemStore.getState();
    sys.setSignedIn(true);
    const license = await sys.refreshLicense();
    const { switched } = await bindSyncOwner(user.uid);
    const setup = await api.getSetting(SESSION_KEYS.shopSetup);
    set({
      status: "signed_in",
      user,
      pendingVerification: null,
      busy: false,
      error: null,
      switchedAccount: switched,
      shopSetupCompleted: setup === "true" && !switched,
      isPendingDeletion: Boolean(license?.deletion_scheduled_for),
      purgeDate: license?.deletion_scheduled_for ?? null,
    });
  }

  async function run(fn: () => Promise<void>) {
    set({ busy: true, error: null });
    try {
      await fn();
    } catch (e) {
      set({ busy: false, error: friendlyAuthError(e) });
      throw e;
    }
    set({ busy: false });
  }

  return {
    status: "loading",
    user: null,
    shopSetupCompleted: false,
    isPendingDeletion: false,
    purgeDate: null,
    pendingVerification: null,
    otpResendAt: 0,
    busy: false,
    error: null,
    switchedAccount: false,

    init: async () => {
      const s = await loadSession();
      useSystemStore.getState().hydrate({
        appControl: s.appControl,
        license: s.license,
        lastServerTime: s.serverTime,
        signedIn: Boolean(s.token && s.user),
      });
      if (!s.token || !s.user) {
        set({ status: "unauthenticated", user: null, shopSetupCompleted: s.shopSetupCompleted });
        return;
      }
      set({
        status: "signed_in",
        user: toAuthUser(s.user, s.provider ?? "password"),
        shopSetupCompleted: s.shopSetupCompleted,
        isPendingDeletion: Boolean(s.license?.deletion_scheduled_for),
        purgeDate: s.license?.deletion_scheduled_for ?? null,
      });
      // Refresh in the background; a revoked token signs out via the gate listener.
      void printigoApi.auth
        .me()
        .then((u) => {
          void saveUser(u);
          set({ user: toAuthUser(u, s.provider ?? "password") });
        })
        .catch(() => {});
    },

    signInEmail: (email, password) =>
      run(async () => {
        const res = await printigoApi.auth.login(email.trim(), password);
        if (res.requiresVerification) {
          set({ pendingVerification: res.email ?? email.trim(), otpResendAt: Date.now() + OTP_RESEND_SECONDS * 1000 });
          return;
        }
        await finishSignIn(res, "password");
      }),

    signUpEmail: (name, email, password, shopName) =>
      run(async () => {
        const res = await printigoApi.auth.register({ name: name.trim(), email: email.trim(), password, ...(shopName ? { shopName } : {}) });
        if (res.token && res.user) {
          await finishSignIn(res, "password");
          return;
        }
        set({ pendingVerification: res.email ?? email.trim(), otpResendAt: Date.now() + OTP_RESEND_SECONDS * 1000 });
      }),

    verifyOtp: (otp) =>
      run(async () => {
        const email = get().pendingVerification;
        if (!email) throw new Error("Nothing to verify.");
        await finishSignIn(await printigoApi.auth.verifyOtp(email, otp.trim()), "password");
      }),

    resendOtp: () =>
      run(async () => {
        const email = get().pendingVerification;
        if (!email || Date.now() < get().otpResendAt) return;
        await printigoApi.auth.resendOtp(email);
        set({ otpResendAt: Date.now() + OTP_RESEND_SECONDS * 1000 });
      }),

    cancelVerification: () => set({ pendingVerification: null, error: null }),

    requestPasswordReset: (email) =>
      run(async () => {
        await printigoApi.auth.forgotPassword(email.trim());
        set({ otpResendAt: Date.now() + OTP_RESEND_SECONDS * 1000 });
      }),

    resetPassword: (email, otp, newPassword) =>
      run(async () => {
        await printigoApi.auth.resetPassword(email.trim(), otp.trim(), newPassword);
      }),

    changePassword: (currentPassword, newPassword) =>
      run(async () => {
        // Other sessions are revoked; this device gets the fresh token.
        const { token } = await printigoApi.auth.changePassword(currentPassword, newPassword);
        await saveToken(token);
      }),

    signInGoogle: () =>
      run(async () => {
        const idToken = await getGoogleIdToken();
        await finishSignIn(await printigoApi.auth.google(idToken), "google");
      }),

    markShopSetupCompleted: async () => {
      await api.setSetting(SESSION_KEYS.shopSetup, "true");
      set({ shopSetupCompleted: true });
    },

    signOut: async (reason) => {
      await clearSession();
      useSystemStore.getState().setSignedIn(false);
      set({
        status: "unauthenticated",
        user: null,
        isPendingDeletion: false,
        purgeDate: null,
        pendingVerification: null,
        busy: false,
        error: reason ?? null,
      });
    },

    deleteAccount: (opts = {}) =>
      run(async () => {
        if (opts.permanent) {
          await get().permanentlyDeleteAccount(opts.password);
          return;
        }
        const license = await printigoApi.license.requestDeletion("Requested from Printigo Desktop");
        await saveLicense(license);
        set({ isPendingDeletion: true, purgeDate: license.deletion_scheduled_for ?? null });
      }),

    permanentlyDeleteAccount: async (password) => {
      const user = get().user;
      if (!user) return;
      const reauth = user.provider === "google" ? { credential: await getGoogleIdToken() } : { password: password ?? "" };
      await printigoApi.auth.deleteAccount(reauth);
      await api.wipeBusinessData();
      await get().signOut("Your account and its cloud data were deleted.");
    },

    reactivateAccount: () =>
      run(async () => {
        const license = await printigoApi.license.cancelDeletion();
        await saveLicense(license);
        set({ isPendingDeletion: false, purgeDate: null });
      }),

    clearError: () => set({ error: null }),
  };
});
