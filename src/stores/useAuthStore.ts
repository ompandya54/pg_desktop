import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";
import {
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  GoogleAuthProvider,
  OAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  updateProfile,
  type AuthCredential,
  type User,
} from "firebase/auth";
import { api } from "../services/api";
import {
  APPLE_CALLBACK_URL,
  APPLE_SERVICES_ID,
  getFirebaseAuth,
  getFirebaseDb,
  GOOGLE_OAUTH_CLIENT_ID,
  GOOGLE_OAUTH_CLIENT_SECRET,
} from "../services/firebase";
import { doc, getDoc } from "firebase/firestore";
import {
  cancelDesktopAccountDeletion,
  deleteDesktopUserData,
  getDesktopAccountDeletionStatus,
  scheduleDesktopAccountDeletion,
  syncDesktopUserOverview,
} from "../services/sync";
import { useShopStore } from "./useShopStore";
import { useSubscriptionStore } from "./useSubscriptionStore";

export type AuthStatus = "loading" | "unauthenticated" | "guest" | "signed_in";

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  providerIds: string[];
}

interface AuthState {
  status: AuthStatus;
  user: AuthUser | null;
  terminalSessionId: string | null;
  shopSetupCompleted: boolean;
  isPendingDeletion: boolean;
  purgeDate: string | null;
  busy: boolean;
  error: string | null;
  init: () => Promise<void>;
  signInEmail: (email: string, password: string) => Promise<void>;
  signUpEmail: (name: string, email: string, password: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  signInGoogle: () => Promise<void>;
  signInApple: () => Promise<void>;
  continueAsGuest: () => Promise<void>;
  markShopSetupCompleted: () => Promise<void>;
  signOut: () => Promise<void>;
  deleteAccount: (opts?: { password?: string; permanent?: boolean; graceDays?: number }) => Promise<void>;
  permanentlyDeleteAccount: (password?: string) => Promise<void>;
  reactivateAccount: () => Promise<void>;
  clearError: () => void;
}

const SETTING_KEYS = [
  "auth_mode",
  "auth_uid",
  "auth_email",
  "auth_display_name",
  "shop_setup_completed",
  "terminal_session_id",
];

async function persistAuthSettings(
  mode: "guest" | "signed_in" | "none",
  user: AuthUser | null,
  terminalSessionId?: string | null,
) {
  await api.setSettingsBatch({
    auth_mode: mode,
    auth_uid: user?.uid ?? "",
    auth_email: user?.email ?? "",
    auth_display_name: user?.displayName ?? "",
    ...(terminalSessionId !== undefined ? { terminal_session_id: terminalSessionId ?? "" } : {}),
  });
}

async function restoreShopProfileFromCloud(uid: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(getFirebaseDb(), "desktop_users", uid, "profile", "shop"));
    if (!snap.exists()) return false;
    const applied = await api.applySyncPull({
      products: [],
      customers: [],
      sales: [],
      categories: [],
      shop: snap.data() as Record<string, unknown>,
    });
    if (applied > 0) {
      await useShopStore.getState().load();
      await api.setSetting("shop_setup_completed", "true");
      return true;
    }
  } catch {
    // Offline or no cloud profile yet.
  }
  return false;
}

function friendlyAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? "";
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Invalid email or password.";
    case "auth/email-already-in-use":
      return "An account with this email already exists.";
    case "auth/weak-password":
      return "Password must be at least 6 characters.";
    case "auth/invalid-email":
      return "Please enter a valid email address.";
    case "auth/network-request-failed":
      return "Network unavailable. You can continue offline as Guest.";
    default:
      return (err as { message?: string })?.message || "Authentication failed.";
  }
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function createPkcePair(): Promise<{ verifier: string; challenge: string }> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const base64Url = (arr: Uint8Array) =>
    btoa(String.fromCharCode(...arr)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const verifier = base64Url(bytes);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = base64Url(new Uint8Array(digest));
  return { verifier, challenge };
}

async function runLoopbackOAuth(
  buildUrl: (redirectUri: string, nonce: string) => string,
  timeoutMsg: string,
): Promise<{ params: URLSearchParams; nonce: string }> {
  const unlistenRef: { current: (() => void) | null } = { current: null };
  try {
    const port = await api.startOauthListener();
    const redirectUri = `http://127.0.0.1:${port}/callback`;
    const nonce = crypto.randomUUID();
    const url = buildUrl(redirectUri, nonce);

    const queryPromise = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(timeoutMsg)), 180_000);
      void listen<string>("oauth-callback", (event) => {
        clearTimeout(timer);
        resolve(event.payload || "");
      }).then((fn) => {
        unlistenRef.current = fn;
      });
    });

    await api.openExternalUrl(url);
    const rawQuery = await queryPromise;
    return { params: new URLSearchParams(rawQuery), nonce };
  } finally {
    unlistenRef.current?.();
  }
}

function toAuthUser(fbUser: User, fallbackName = "Owner"): AuthUser {
  return {
    uid: fbUser.uid,
    email: fbUser.email || "",
    displayName: fbUser.displayName || fbUser.email?.split("@")[0] || fallbackName,
    providerIds: fbUser.providerData.map((p) => p.providerId),
  };
}

async function fetchGoogleCredential(): Promise<AuthCredential> {
  if (!GOOGLE_OAUTH_CLIENT_ID) {
    throw new Error(
      "Google Desktop Client ID is not set. Add VITE_GOOGLE_CLIENT_ID (Desktop app OAuth client) to .env.",
    );
  }
  const { verifier, challenge } = await createPkcePair();
  let usedRedirectUri = "";
  const { params } = await runLoopbackOAuth((redirectUri) => {
    usedRedirectUri = redirectUri;
    const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authUrl.searchParams.set("client_id", GOOGLE_OAUTH_CLIENT_ID);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid email profile");
    authUrl.searchParams.set("code_challenge", challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("prompt", "select_account");
    return authUrl.toString();
  }, "Google sign-in timed out");

  const code = params.get("code");
  if (!code) {
    throw new Error(params.get("error_description") || params.get("error") || "Google sign-in was cancelled.");
  }

  const tokenBody = new URLSearchParams({
    client_id: GOOGLE_OAUTH_CLIENT_ID,
    code,
    code_verifier: verifier,
    grant_type: "authorization_code",
    redirect_uri: usedRedirectUri,
  });
  if (GOOGLE_OAUTH_CLIENT_SECRET) {
    tokenBody.set("client_secret", GOOGLE_OAUTH_CLIENT_SECRET);
  }
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenBody.toString(),
  });
  const tokenJson = (await tokenRes.json()) as { id_token?: string; error_description?: string; error?: string };
  if (!tokenRes.ok || !tokenJson.id_token) {
    throw new Error(tokenJson.error_description || tokenJson.error || "Failed to exchange Google auth code.");
  }
  return GoogleAuthProvider.credential(tokenJson.id_token);
}

async function fetchAppleCredential(): Promise<AuthCredential> {
  if (!APPLE_CALLBACK_URL) {
    throw new Error(
      "Set VITE_APPLE_CALLBACK_URL to your deployed Worker /apple-callback URL in .env.",
    );
  }
  const rawNonce = crypto.randomUUID();
  const hashedNonce = await sha256Hex(rawNonce);
  const { params } = await runLoopbackOAuth((redirectUri) => {
    const port = new URL(redirectUri).port;
    const authUrl = new URL("https://appleid.apple.com/auth/authorize");
    authUrl.searchParams.set("client_id", APPLE_SERVICES_ID);
    authUrl.searchParams.set("redirect_uri", APPLE_CALLBACK_URL);
    authUrl.searchParams.set("response_type", "code id_token");
    authUrl.searchParams.set("response_mode", "form_post");
    authUrl.searchParams.set("scope", "name email");
    authUrl.searchParams.set("state", JSON.stringify({ port }));
    authUrl.searchParams.set("nonce", hashedNonce);
    return authUrl.toString();
  }, "Apple sign-in timed out");

  const idToken = params.get("id_token");
  if (!idToken) {
    throw new Error(params.get("error_description") || params.get("error") || "Apple sign-in was cancelled.");
  }
  return new OAuthProvider("apple.com").credential({ idToken, rawNonce });
}

async function reauthenticateCurrentUser(fbUser: User, password?: string): Promise<void> {
  const providerIds = fbUser.providerData.map((p) => p.providerId);
  if (providerIds.includes("google.com")) {
    const credential = await fetchGoogleCredential();
    await reauthenticateWithCredential(fbUser, credential);
    return;
  }
  if (providerIds.includes("apple.com")) {
    const credential = await fetchAppleCredential();
    await reauthenticateWithCredential(fbUser, credential);
    return;
  }
  if (password && password.trim() && fbUser.email) {
    const credential = EmailAuthProvider.credential(fbUser.email, password.trim());
    await reauthenticateWithCredential(fbUser, credential);
    return;
  }
  throw new Error("Recent sign-in is required. Please enter your password or sign in again to delete your account.");
}

export const useAuthStore = create<AuthState>((set, get) => ({
  status: "loading",
  user: null,
  terminalSessionId: null,
  shopSetupCompleted: false,
  isPendingDeletion: false,
  purgeDate: null,
  busy: false,
  error: null,

  init: async () => {
    try {
      const saved = await api.getSettingsBatch(SETTING_KEYS);
      const setupDone = saved.shop_setup_completed === "true";
      const mode = saved.auth_mode;
      if (mode === "signed_in" && saved.auth_uid) {
        const sid = saved.terminal_session_id || crypto.randomUUID();
        if (!saved.terminal_session_id) {
          void api.setSetting("terminal_session_id", sid);
        }
        set({
          status: "signed_in",
          user: {
            uid: saved.auth_uid,
            email: saved.auth_email || "",
            displayName: saved.auth_display_name || "",
            providerIds: [],
          },
          terminalSessionId: sid,
          shopSetupCompleted: setupDone,
        });
      } else if (mode === "guest") {
        set({ status: "guest", user: null, shopSetupCompleted: setupDone });
      } else {
        set({ status: "unauthenticated", user: null, shopSetupCompleted: setupDone });
      }

      const auth = getFirebaseAuth();
      onAuthStateChanged(auth, (fbUser) => {
        if (!fbUser || get().busy) return;
        const user = toAuthUser(fbUser);
        void getDesktopAccountDeletionStatus(fbUser.uid).then(async (delStatus) => {
          if (get().busy) return;
          if (delStatus?.accountStatus === "pending_deletion") {
            if (delStatus.purgeDateIso && Date.now() >= Date.parse(delStatus.purgeDateIso)) {
              await deleteDesktopUserData(fbUser.uid);
              await deleteUser(fbUser).catch(() => {});
              await firebaseSignOut(auth).catch(() => {});
              await persistAuthSettings("none", null, "");
              set({ status: "unauthenticated", user: null, terminalSessionId: null, isPendingDeletion: false, purgeDate: null });
              return;
            }
            set({
              status: "signed_in",
              user,
              isPendingDeletion: true,
              purgeDate: delStatus.purgeDateIso ?? null,
            });
            return;
          }
          const sid = get().terminalSessionId || crypto.randomUUID();
          await persistAuthSettings("signed_in", user, sid);
          await syncDesktopUserOverview({
            uid: user.uid,
            email: user.email,
            displayName: user.displayName,
            authProvider: user.providerIds[0] ?? "password",
            activeSessionId: sid,
            shop: useShopStore.getState().profile,
          });
          set({ status: "signed_in", user, terminalSessionId: sid, isPendingDeletion: false, purgeDate: null });
          useSubscriptionStore.getState().subscribeToCloud(user.uid);
        });
      });
    } catch {
      set({ status: "unauthenticated", user: null });
    }
  },

  signInEmail: async (email, password) => {
    set({ busy: true, error: null });
    try {
      const cred = await signInWithEmailAndPassword(getFirebaseAuth(), email.trim(), password);
      const user = toAuthUser(cred.user, email.trim().split("@")[0]);
      const delStatus = await getDesktopAccountDeletionStatus(user.uid);
      if (delStatus?.accountStatus === "pending_deletion") {
        if (delStatus.purgeDateIso && Date.now() >= Date.parse(delStatus.purgeDateIso)) {
          await deleteDesktopUserData(user.uid);
          await deleteUser(cred.user).catch(() => {});
          await firebaseSignOut(getFirebaseAuth()).catch(() => {});
          await persistAuthSettings("none", null);
          set({ status: "unauthenticated", user: null, isPendingDeletion: false, purgeDate: null, busy: false });
          throw new Error("This account's 30-day deletion period has expired and its data was removed.");
        }
        set({ status: "signed_in", user, isPendingDeletion: true, purgeDate: delStatus.purgeDateIso ?? null, busy: false });
        return;
      }
      const sid = crypto.randomUUID();
      await persistAuthSettings("signed_in", user, sid);
      set({ terminalSessionId: sid });
      await syncDesktopUserOverview({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        authProvider: user.providerIds[0] ?? "password",
        activeSessionId: sid,
        shop: useShopStore.getState().profile,
      });
      const restored = await restoreShopProfileFromCloud(user.uid);
      await useSubscriptionStore.getState().refreshFromCloud(user.uid);
      useSubscriptionStore.getState().subscribeToCloud(user.uid);
      set((s) => ({
        status: "signed_in",
        user,
        isPendingDeletion: false,
        purgeDate: null,
        busy: false,
        shopSetupCompleted: s.shopSetupCompleted || restored,
      }));
    } catch (e) {
      set({ busy: false, error: friendlyAuthError(e) });
      throw e;
    }
  },

  signUpEmail: async (name, email, password) => {
    set({ busy: true, error: null });
    try {
      const cred = await createUserWithEmailAndPassword(getFirebaseAuth(), email.trim(), password);
      if (name.trim()) {
        await updateProfile(cred.user, { displayName: name.trim() });
      }
      const user = toAuthUser(cred.user, name.trim() || email.trim().split("@")[0]);
      const sid = crypto.randomUUID();
      await persistAuthSettings("signed_in", user, sid);
      set({ terminalSessionId: sid });
      await syncDesktopUserOverview({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        authProvider: user.providerIds[0] ?? "password",
        activeSessionId: sid,
        shop: useShopStore.getState().profile,
      });
      const restored = await restoreShopProfileFromCloud(user.uid);
      await useSubscriptionStore.getState().refreshFromCloud(user.uid);
      useSubscriptionStore.getState().subscribeToCloud(user.uid);
      set((s) => ({
        status: "signed_in",
        user,
        isPendingDeletion: false,
        purgeDate: null,
        busy: false,
        shopSetupCompleted: s.shopSetupCompleted || restored,
      }));
    } catch (e) {
      set({ busy: false, error: friendlyAuthError(e) });
      throw e;
    }
  },

  resetPassword: async (email) => {
    set({ busy: true, error: null });
    try {
      await sendPasswordResetEmail(getFirebaseAuth(), email.trim());
      set({ busy: false });
    } catch (e) {
      set({ busy: false, error: friendlyAuthError(e) });
      throw e;
    }
  },

  signInGoogle: async () => {
    set({ busy: true, error: null });
    try {
      const credential = await fetchGoogleCredential();
      const cred = await signInWithCredential(getFirebaseAuth(), credential);
      const user = toAuthUser(cred.user);
      const delStatus = await getDesktopAccountDeletionStatus(user.uid);
      if (delStatus?.accountStatus === "pending_deletion") {
        if (delStatus.purgeDateIso && Date.now() >= Date.parse(delStatus.purgeDateIso)) {
          await deleteDesktopUserData(user.uid);
          await deleteUser(cred.user).catch(() => {});
          await firebaseSignOut(getFirebaseAuth()).catch(() => {});
          await persistAuthSettings("none", null);
          set({ status: "unauthenticated", user: null, isPendingDeletion: false, purgeDate: null, busy: false });
          throw new Error("This account's 30-day deletion period has expired and its data was removed.");
        }
        set({ status: "signed_in", user, isPendingDeletion: true, purgeDate: delStatus.purgeDateIso ?? null, busy: false });
        return;
      }
      const sid = crypto.randomUUID();
      await persistAuthSettings("signed_in", user, sid);
      set({ terminalSessionId: sid });
      await syncDesktopUserOverview({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        authProvider: user.providerIds[0] ?? "password",
        activeSessionId: sid,
        shop: useShopStore.getState().profile,
      });
      const restored = await restoreShopProfileFromCloud(user.uid);
      await useSubscriptionStore.getState().refreshFromCloud(user.uid);
      useSubscriptionStore.getState().subscribeToCloud(user.uid);
      set((s) => ({
        status: "signed_in",
        user,
        isPendingDeletion: false,
        purgeDate: null,
        busy: false,
        shopSetupCompleted: s.shopSetupCompleted || restored,
      }));
    } catch (e) {
      set({ busy: false, error: friendlyAuthError(e) });
      throw e;
    }
  },

  signInApple: async () => {
    set({ busy: true, error: null });
    try {
      const credential = await fetchAppleCredential();
      const cred = await signInWithCredential(getFirebaseAuth(), credential);
      const user = toAuthUser(cred.user);
      const delStatus = await getDesktopAccountDeletionStatus(user.uid);
      if (delStatus?.accountStatus === "pending_deletion") {
        if (delStatus.purgeDateIso && Date.now() >= Date.parse(delStatus.purgeDateIso)) {
          await deleteDesktopUserData(user.uid);
          await deleteUser(cred.user).catch(() => {});
          await firebaseSignOut(getFirebaseAuth()).catch(() => {});
          await persistAuthSettings("none", null);
          set({ status: "unauthenticated", user: null, isPendingDeletion: false, purgeDate: null, busy: false });
          throw new Error("This account's 30-day deletion period has expired and its data was removed.");
        }
        set({ status: "signed_in", user, isPendingDeletion: true, purgeDate: delStatus.purgeDateIso ?? null, busy: false });
        return;
      }
      const sid = crypto.randomUUID();
      await persistAuthSettings("signed_in", user, sid);
      set({ terminalSessionId: sid });
      await syncDesktopUserOverview({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        authProvider: user.providerIds[0] ?? "password",
        activeSessionId: sid,
        shop: useShopStore.getState().profile,
      });
      const restored = await restoreShopProfileFromCloud(user.uid);
      await useSubscriptionStore.getState().refreshFromCloud(user.uid);
      useSubscriptionStore.getState().subscribeToCloud(user.uid);
      set((s) => ({
        status: "signed_in",
        user,
        isPendingDeletion: false,
        purgeDate: null,
        busy: false,
        shopSetupCompleted: s.shopSetupCompleted || restored,
      }));
    } catch (e) {
      set({ busy: false, error: friendlyAuthError(e) });
      throw e;
    }
  },

  continueAsGuest: async () => {
    await persistAuthSettings("guest", null);
    set({ status: "guest", user: null, isPendingDeletion: false, purgeDate: null, error: null });
  },

  markShopSetupCompleted: async () => {
    await api.setSetting("shop_setup_completed", "true");
    set({ shopSetupCompleted: true });
  },

  signOut: async () => {
    useSubscriptionStore.getState().unsubscribeCloud();
    try {
      await firebaseSignOut(getFirebaseAuth());
    } catch {
      // Offline sign-out still clears local session.
    }
    await persistAuthSettings("none", null, "");
    set({ status: "unauthenticated", user: null, terminalSessionId: null, isPendingDeletion: false, purgeDate: null, error: null });
  },

  deleteAccount: async ({ password, permanent = false, graceDays = 30 } = {}) => {
    if (permanent) {
      return get().permanentlyDeleteAccount(password);
    }
    const uid = get().user?.uid ?? getFirebaseAuth().currentUser?.uid;
    if (!uid) throw new Error("No signed-in account found.");
    set({ busy: true, error: null });
    try {
      useSubscriptionStore.getState().unsubscribeCloud();
      await scheduleDesktopAccountDeletion(uid, graceDays);
      await firebaseSignOut(getFirebaseAuth()).catch(() => {});
      await persistAuthSettings("none", null);
      set({ status: "unauthenticated", user: null, isPendingDeletion: false, purgeDate: null, busy: false });
    } catch (e) {
      set({ busy: false, error: friendlyAuthError(e) });
      throw e;
    }
  },

  permanentlyDeleteAccount: async (password) => {
    const auth = getFirebaseAuth();
    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new Error("Please sign in again before permanently deleting your account.");
    }
    set({ busy: true, error: null });
    try {
      useSubscriptionStore.getState().unsubscribeCloud();
      await deleteDesktopUserData(fbUser.uid);
      try {
        await deleteUser(fbUser);
      } catch (err) {
        const code = (err as { code?: string })?.code ?? "";
        if (code === "auth/requires-recent-login") {
          await reauthenticateCurrentUser(fbUser, password);
          await deleteUser(fbUser);
        } else {
          throw err;
        }
      }
      await persistAuthSettings("none", null);
      set({ status: "unauthenticated", user: null, isPendingDeletion: false, purgeDate: null, busy: false });
    } catch (e) {
      set({ busy: false, error: friendlyAuthError(e) });
      throw e;
    }
  },

  reactivateAccount: async () => {
    const fbUser = getFirebaseAuth().currentUser;
    if (!fbUser) return;
    set({ busy: true, error: null });
    try {
      await cancelDesktopAccountDeletion(fbUser.uid);
      const user = toAuthUser(fbUser);
      const sid = crypto.randomUUID();
      await persistAuthSettings("signed_in", user, sid);
      set({ terminalSessionId: sid });
      await syncDesktopUserOverview({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        authProvider: user.providerIds[0] ?? "password",
        activeSessionId: sid,
        shop: useShopStore.getState().profile,
      });
      const restored = await restoreShopProfileFromCloud(user.uid);
      await useSubscriptionStore.getState().refreshFromCloud(user.uid);
      useSubscriptionStore.getState().subscribeToCloud(user.uid);
      set((s) => ({
        status: "signed_in",
        user,
        isPendingDeletion: false,
        purgeDate: null,
        busy: false,
        shopSetupCompleted: s.shopSetupCompleted || restored,
      }));
    } catch (e) {
      set({ busy: false, error: friendlyAuthError(e) });
      throw e;
    }
  },

  clearError: () => set({ error: null }),
}));
