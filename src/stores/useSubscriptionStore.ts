import { create } from "zustand";
import { deleteField, doc, getDoc, onSnapshot, serverTimestamp, setDoc, type Unsubscribe } from "firebase/firestore";
import { api } from "../services/api";
import { getFirebaseDb } from "../services/firebase";
import { isIndiaRegion, isMacPlatform } from "../services/locale";
import { useAuthStore } from "./useAuthStore";
import { notify } from "./useToastStore";

export const FREE_PRODUCT_LIMIT = 15;

export interface DesktopPlan {
  id: "desktop_pro_yearly";
  name: string;
  priceInr: number;
  priceUsd: number;
  durationDays: number;
  badge?: string;
}

export function getDesktopPlan(): DesktopPlan {
  const mac = isMacPlatform();
  return {
    id: "desktop_pro_yearly",
    name: mac ? "Desktop Pro Yearly (macOS)" : "Desktop Pro Yearly",
    priceInr: mac ? 2499 : 2299,
    priceUsd: mac ? 59 : 49,
    durationDays: 365,
    badge: "Yearly Plan",
  };
}

export const DESKTOP_PLANS: DesktopPlan[] = [getDesktopPlan()];

export function getPlanDisplayPrice(plan: DesktopPlan = getDesktopPlan()): {
  amount: number;
  currency: "INR" | "USD";
  formatted: string;
} {
  const india = isIndiaRegion();
  const amount = india ? plan.priceInr : plan.priceUsd;
  const currency = india ? "INR" : "USD";
  const formatted = india ? `₹${amount.toLocaleString("en-IN")}` : `$${amount}`;
  return { amount, currency, formatted };
}

interface SubscriptionState {
  isDesktopPro: boolean;
  planId: string | null;
  expiresAt: string | null;
  paymentId: string | null;
  trialUsed: boolean;
  loading: boolean;
  load: () => Promise<void>;
  refreshFromCloud: (uid: string) => Promise<void>;
  subscribeToCloud: (uid: string) => void;
  unsubscribeCloud: () => void;
  activateDesktopPro: (params: {
    planId: string;
    paymentId: string;
    expiresAt: string;
    amountPaid?: number;
    currency?: "INR" | "USD";
    gateway?: "razorpay" | "apple_iap";
  }) => Promise<void>;
  startFreeTrial: (days?: number) => Promise<void>;
  canAddProduct: (currentProductCount: number) => boolean;
}

const KEYS = [
  "desktop_is_pro",
  "desktop_plan_id",
  "desktop_plan_expiry",
  "desktop_payment_id",
  "desktop_trial_used",
];

function isNotExpired(expiresAt: string | null): boolean {
  if (!expiresAt) return true;
  const t = Date.parse(expiresAt);
  return Number.isNaN(t) || t > Date.now();
}

let cloudUnsub: Unsubscribe | null = null;
let cloudSubscribedUid: string | null = null;

type CloudSubData =
  | {
      isDesktopPro?: boolean;
      planId?: string;
      expiresAt?: string;
      paymentId?: string;
      trialUsed?: boolean;
      active_plan?: string;
    }
  | undefined;

const PRO_PLANS = new Set(["PRO", "PRO_YEARLY", "PREMIUM"]);
const TRIAL_PLANS = new Set(["TRIAL", "7_DAYS_TRIAL", "15_DAYS_TRIAL", "FREE_TRIAL"]);
const DOWNGRADE_PLANS = new Set(["FREE", "PAUSED", "CANCELLED", "EXPIRED", "TRIAL_EXPIRED"]);

function buildSubscriptionFirestorePayload(params: {
  isPro: boolean;
  isTrial: boolean;
  trialUsed: boolean;
  isPaused?: boolean;
  planName?: string;
  planId: string | null;
  expiresAt: string | null;
  paymentId?: string | null;
  amountPaid?: number;
  currency?: "INR" | "USD";
  gateway?: "razorpay" | "apple_iap";
}): Record<string, unknown> {
  const { isPro, isTrial, trialUsed, isPaused, planName, planId, expiresAt, paymentId, amountPaid, currency, gateway } = params;
  const resolvedGateway = gateway ?? (paymentId?.startsWith("pay_") ? "razorpay" : isMacPlatform() ? "apple_iap" : "razorpay");

  let activePlan: string;
  let planStatus: string;
  let adminBadge: string;
  let freePlanField: unknown;
  let trialPlanField: unknown;
  let proPlanField: unknown;

  if (isPro) {
    if (isTrial) {
      activePlan = "15_DAYS_TRIAL";
      planStatus = "ACTIVE_TRIAL";
      adminBadge = "🟡 15-DAY TRIAL (ACTIVE)";
      const daysRemaining = expiresAt
        ? Math.min(15, Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 86_400_000)))
        : 15;
      trialPlanField = {
        is_active: true,
        status: "ACTIVE",
        duration_days: 15,
        days_remaining: daysRemaining,
        ...(expiresAt ? { expires_at: expiresAt } : {}),
      };
      freePlanField = deleteField();
      proPlanField = deleteField();
    } else {
      activePlan = planName === "PRO" ? "PRO" : "PRO_YEARLY";
      planStatus = "ACTIVE_PRO";
      adminBadge = "🟢 PRO YEARLY (PAID ACTIVE)";
      proPlanField = {
        is_active: true,
        status: "ACTIVE",
        plan_type: "yearly",
        payment_gateway: paymentId ? resolvedGateway : "manual_or_in_app",
        ...(paymentId ? { payment_id: paymentId } : {}),
        ...(expiresAt ? { expires_at: expiresAt } : {}),
      };
      freePlanField = deleteField();
      trialPlanField = deleteField();
    }
  } else if (isPaused) {
    activePlan = "PAUSED";
    planStatus = "PAUSED";
    adminBadge = "⏸️ PLAN PAUSED (FREE)";
    freePlanField = {
      is_active: false,
      status: "PAUSED_BY_ADMIN",
      offline_billing: true,
      cloud_backup: false,
    };
    trialPlanField = deleteField();
    proPlanField = deleteField();
  } else if (trialUsed) {
    activePlan = "FREE";
    planStatus = "TRIAL_EXPIRED";
    adminBadge = "🔴 TRIAL EXPIRED (FREE)";
    freePlanField = {
      is_active: true,
      status: "ACTIVE (POST-TRIAL)",
      offline_billing: true,
      cloud_backup: false,
    };
    trialPlanField = deleteField();
    proPlanField = deleteField();
  } else {
    activePlan = "FREE";
    planStatus = "FREE_TIER";
    adminBadge = "⚪ FREE TIER (NEVER SUBSCRIBED)";
    freePlanField = {
      is_active: true,
      status: "ACTIVE",
      offline_billing: true,
      cloud_backup: false,
    };
    trialPlanField = deleteField();
    proPlanField = deleteField();
  }

  const payload: Record<string, unknown> = {
    isDesktopPro: isPro,
    plan_type: isPro ? (isTrial ? "trial_15_days" : "pro_yearly") : trialUsed ? "trial_expired" : "free",
    active_plan: activePlan,
    plan_status: planStatus,
    admin_badge: adminBadge,
    is_pro_active: isPro && !isTrial,
    is_trial_active: isPro && isTrial,
    isTrial,
    trialUsed,
    subscriptionExpiry: expiresAt ?? null,
    subscriptionUpdatedAt: serverTimestamp(),
    free_plan: freePlanField,
    trial_plan: trialPlanField,
    pro_plan: proPlanField,
    desktopSubscription: {
      isDesktopPro: isPro,
      planId: planId || (isPro ? (isTrial ? "desktop_pro_trial" : "desktop_pro_yearly") : ""),
      ...(paymentId ? { paymentId } : {}),
      ...(expiresAt ? { expiresAt } : {}),
      ...(amountPaid !== undefined ? { amountPaid } : {}),
      ...(currency ? { currency } : {}),
      trialUsed,
      updatedAt: new Date().toISOString(),
    },
  };

  if (paymentId) {
    if (resolvedGateway === "apple_iap") {
      payload.appleTransactionId = paymentId;
      payload.paymentMethod = "apple_iap";
    } else {
      payload.razorpayPaymentId = paymentId;
      payload.paymentMethod = "razorpay";
    }
  }
  return payload;
}

async function applyCloudDoc(
  uid: string,
  docData: Record<string, unknown> | undefined,
  set: (partial: Partial<SubscriptionState>) => void,
) {
  const localSessionId = useAuthStore.getState().terminalSessionId;
  const remoteSessionId = typeof docData?.active_session_id === "string" ? docData.active_session_id : null;
  if (localSessionId && remoteSessionId && remoteSessionId !== localSessionId) {
    notify.warning("Signed out", "This account was signed in on another computer.");
    void useAuthStore.getState().signOut();
    return;
  }
  const sub = docData?.desktopSubscription as CloudSubData;
  const rawPlan =
    (typeof docData?.active_plan === "string" && docData.active_plan) ||
    (typeof sub?.active_plan === "string" && sub.active_plan) ||
    "";
  const planUpper = rawPlan.trim().toUpperCase();

  let isPro = false;
  let isTrial = false;
  let isPaused = false;
  let planId: string | null = sub?.planId ?? null;
  let expiresAt: string | null =
    (typeof docData?.subscriptionExpiry === "string" ? docData.subscriptionExpiry : null) ??
    sub?.expiresAt ??
    null;
  let trialUsed = Boolean(docData?.trialUsed ?? sub?.trialUsed);

  if (PRO_PLANS.has(planUpper)) {
    isPro = true;
    isTrial = false;
    planId = planId && planId !== "desktop_pro_trial" ? planId : "desktop_pro_yearly";
    const msRemaining = expiresAt ? Date.parse(expiresAt) - Date.now() : -1;
    if (!expiresAt || Number.isNaN(msRemaining) || msRemaining <= 30 * 86_400_000) {
      expiresAt = new Date(Date.now() + 365 * 86_400_000).toISOString();
    }
  } else if (TRIAL_PLANS.has(planUpper)) {
    isPro = true;
    isTrial = true;
    planId = "desktop_pro_trial";
    trialUsed = true;
    const msRemaining = expiresAt ? Date.parse(expiresAt) - Date.now() : -1;
    if (!expiresAt || Number.isNaN(msRemaining) || msRemaining <= 0) {
      expiresAt = new Date(Date.now() + 15 * 86_400_000).toISOString();
    }
  } else if (DOWNGRADE_PLANS.has(planUpper)) {
    isPro = false;
    isTrial = false;
    isPaused = planUpper === "PAUSED";
  } else if (sub) {
    isPro = Boolean(sub.isDesktopPro) && isNotExpired(expiresAt);
    isTrial = isPro && sub.planId === "desktop_pro_trial";
  }

  await api.setSettingsBatch({
    desktop_is_pro: isPro ? "true" : "false",
    desktop_plan_id: planId || "",
    desktop_plan_expiry: expiresAt || "",
    desktop_payment_id: sub?.paymentId || "",
    desktop_trial_used: trialUsed ? "true" : "false",
  });
  set({
    isDesktopPro: isPro,
    planId,
    expiresAt,
    paymentId: sub?.paymentId ?? null,
    trialUsed,
  });

  if (uid) {
    const expectedPayload = buildSubscriptionFirestorePayload({
      isPro,
      isTrial,
      trialUsed,
      isPaused,
      planName: planUpper === "PRO" ? "PRO" : undefined,
      planId,
      expiresAt,
      paymentId: sub?.paymentId ?? null,
    });
    const needsSync =
      docData?.active_plan !== expectedPayload.active_plan ||
      docData?.plan_status !== expectedPayload.plan_status ||
      docData?.admin_badge !== expectedPayload.admin_badge ||
      docData?.isDesktopPro !== expectedPayload.isDesktopPro ||
      (docData?.subscriptionExpiry ?? null) !== (expectedPayload.subscriptionExpiry ?? null);

    if (needsSync) {
      void setDoc(doc(getFirebaseDb(), "desktop_users", uid), expectedPayload, { merge: true }).catch(() => {});
    }
  }
}

export const useSubscriptionStore = create<SubscriptionState>((set, get) => ({
  isDesktopPro: false,
  planId: null,
  expiresAt: null,
  paymentId: null,
  trialUsed: false,
  loading: false,

  load: async () => {
    set({ loading: true });
    try {
      const saved = await api.getSettingsBatch(KEYS);
      const expiresAt = saved.desktop_plan_expiry || null;
      const isPro = saved.desktop_is_pro === "true" && isNotExpired(expiresAt);
      set({
        isDesktopPro: isPro,
        planId: saved.desktop_plan_id || null,
        expiresAt,
        paymentId: saved.desktop_payment_id || null,
        trialUsed: saved.desktop_trial_used === "true",
        loading: false,
      });

      const uid = useAuthStore.getState().user?.uid;
      if (uid) {
        get().subscribeToCloud(uid);
      }
    } catch {
      set({ loading: false });
    }
  },

  refreshFromCloud: async (uid: string) => {
    try {
      const snap = await getDoc(doc(getFirebaseDb(), "desktop_users", uid));
      // IMPORTANT: Only read desktopSubscription / desktop_users active_plan — never read mobile's users/{uid}.
      const docData = snap.exists() ? (snap.data() as Record<string, unknown>) : undefined;
      await applyCloudDoc(uid, docData, set);
    } catch {
      // Offline: keep cached SQLite subscription state.
    }
  },

  subscribeToCloud: (uid: string) => {
    if (!uid) return;
    if (cloudSubscribedUid === uid && cloudUnsub) return;
    cloudUnsub?.();
    cloudSubscribedUid = uid;
    try {
      cloudUnsub = onSnapshot(
        doc(getFirebaseDb(), "desktop_users", uid),
        (snap) => {
          const docData = snap.exists() ? (snap.data() as Record<string, unknown>) : undefined;
          void applyCloudDoc(uid, docData, set);
        },
        () => {
          // Offline / permission error: keep cached SQLite state.
        },
      );
    } catch {
      // Ignore if Firestore is not initialized.
    }
  },

  unsubscribeCloud: () => {
    cloudUnsub?.();
    cloudUnsub = null;
    cloudSubscribedUid = null;
  },

  activateDesktopPro: async ({ planId, paymentId, expiresAt, amountPaid, currency, gateway }) => {
    await api.setSettingsBatch({
      desktop_is_pro: "true",
      desktop_plan_id: planId,
      desktop_plan_expiry: expiresAt,
      desktop_payment_id: paymentId,
    });
    set({ isDesktopPro: true, planId, expiresAt, paymentId });

    const uid = useAuthStore.getState().user?.uid;
    if (uid) {
      const payload = buildSubscriptionFirestorePayload({
        isPro: true,
        isTrial: false,
        trialUsed: get().trialUsed,
        planId,
        expiresAt,
        paymentId,
        amountPaid,
        currency,
        gateway,
      });
      try {
        await setDoc(doc(getFirebaseDb(), "desktop_users", uid), payload, { merge: true });
      } catch (err) {
        console.error("[Subscription] Failed to sync Pro to Firestore:", err);
        notify.warning("Local Pro active", "Could not sync subscription to Firebase yet.");
      }
    }
  },

  startFreeTrial: async (days = 15) => {
    if (get().trialUsed) {
      throw new Error("Free Desktop Pro trial has already been used.");
    }
    const expiresAt = new Date(Date.now() + days * 86_400_000).toISOString();
    await api.setSettingsBatch({
      desktop_is_pro: "true",
      desktop_plan_id: "desktop_pro_trial",
      desktop_plan_expiry: expiresAt,
      desktop_trial_used: "true",
    });
    set({
      isDesktopPro: true,
      planId: "desktop_pro_trial",
      expiresAt,
      trialUsed: true,
    });

    const uid = useAuthStore.getState().user?.uid;
    if (uid) {
      const payload = buildSubscriptionFirestorePayload({
        isPro: true,
        isTrial: true,
        trialUsed: true,
        planId: "desktop_pro_trial",
        expiresAt,
      });
      await setDoc(doc(getFirebaseDb(), "desktop_users", uid), payload, { merge: true }).catch(() => {});
    }
  },

  canAddProduct: (currentProductCount: number) => {
    return get().isDesktopPro || currentProductCount < FREE_PRODUCT_LIMIT;
  },
}));
