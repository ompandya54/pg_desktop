import { listen } from "@tauri-apps/api/event";
import { api } from "./api";
import { useAuthStore } from "../stores/useAuthStore";
import { useShopStore } from "../stores/useShopStore";
import { type DesktopPlan, useSubscriptionStore } from "../stores/useSubscriptionStore";
import { isIndiaRegion } from "./locale";

const RAZORPAY_KEY_ID = import.meta.env.VITE_RAZORPAY_KEY_ID || "";
const PAYMENT_WORKER_URL = import.meta.env.VITE_PAYMENT_WORKER_URL || "";

interface RazorpayResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

async function openRazorpayInSystemBrowser(params: {
  workerBase: string;
  key: string;
  orderId: string;
  amount: number;
  currency: string;
  planName: string;
  planId: string;
  uid: string;
  ownerName: string;
  email: string;
  phone: string;
}): Promise<RazorpayResponse> {
  const unlistenRef: { current: (() => void) | null } = { current: null };
  try {
    const port = await api.startOauthListener();
    const callbackPromise = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Payment timed out.")), 300_000);
      void listen<string>("oauth-callback", (event) => {
        clearTimeout(timer);
        resolve(event.payload || "");
      }).then((fn) => {
        unlistenRef.current = fn;
      });
    });

    const checkoutUrl = new URL(`${params.workerBase}/checkout`);
    checkoutUrl.searchParams.set("key", params.key);
    checkoutUrl.searchParams.set("order_id", params.orderId);
    checkoutUrl.searchParams.set("amount", String(params.amount));
    checkoutUrl.searchParams.set("currency", params.currency);
    checkoutUrl.searchParams.set("name", "ReceiptPrint - POS");
    checkoutUrl.searchParams.set("description", params.planName);
    checkoutUrl.searchParams.set("plan_id", params.planId);
    checkoutUrl.searchParams.set("uid", params.uid);
    checkoutUrl.searchParams.set("prefill_name", params.ownerName);
    checkoutUrl.searchParams.set("prefill_email", params.email);
    checkoutUrl.searchParams.set("prefill_contact", params.phone);
    checkoutUrl.searchParams.set("port", String(port));

    await api.openExternalUrl(checkoutUrl.toString());
    const rawQuery = await callbackPromise;
    const qp = new URLSearchParams(rawQuery);
    const err = qp.get("error");
    if (err) {
      throw new Error(err === "cancelled" ? "Payment cancelled." : err);
    }
    const razorpay_payment_id = qp.get("razorpay_payment_id") || "";
    const razorpay_order_id = qp.get("razorpay_order_id") || "";
    const razorpay_signature = qp.get("razorpay_signature") || "";
    if (!razorpay_payment_id || !razorpay_order_id || !razorpay_signature) {
      throw new Error("Incomplete payment callback received.");
    }
    return { razorpay_payment_id, razorpay_order_id, razorpay_signature };
  } finally {
    unlistenRef.current?.();
  }
}

export async function startDesktopRazorpayCheckout(plan: DesktopPlan): Promise<void> {
  const user = useAuthStore.getState().user;
  if (!user) {
    throw new Error("Please sign in first before purchasing Desktop Pro.");
  }
  const india = isIndiaRegion();
  const billingCurrency: "INR" | "USD" = india ? "INR" : "USD";
  const amountValue = india ? plan.priceInr : plan.priceUsd;

  if (!RAZORPAY_KEY_ID) {
    if (import.meta.env.DEV) {
      const expiresAt = new Date(Date.now() + plan.durationDays * 86_400_000).toISOString();
      await useSubscriptionStore.getState().activateDesktopPro({
        planId: plan.id,
        paymentId: `dev_test_${Date.now()}`,
        expiresAt,
        amountPaid: amountValue,
        currency: billingCurrency,
      });
      return;
    }
    throw new Error(
      "Razorpay is not configured yet (set VITE_RAZORPAY_KEY_ID and VITE_PAYMENT_WORKER_URL).",
    );
  }
  if (!PAYMENT_WORKER_URL) {
    throw new Error(
      "Payment worker URL is not configured (set VITE_PAYMENT_WORKER_URL).",
    );
  }

  const workerBase = PAYMENT_WORKER_URL.replace(/\/$/, "");
  const orderRes = await fetch(`${workerBase}/create-order`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      uid: user.uid,
      planId: plan.id,
      amount: amountValue,
      currency: billingCurrency,
      platform: "desktop",
    }),
  });
  if (!orderRes.ok) {
    throw new Error("Failed to create Razorpay order.");
  }
  const { orderId, amount, currency } = (await orderRes.json()) as {
    orderId: string;
    amount: number;
    currency: string;
  };

  const shop = useShopStore.getState().profile;

  const payment = await openRazorpayInSystemBrowser({
    workerBase,
    key: RAZORPAY_KEY_ID,
    orderId,
    amount,
    currency: currency || "INR",
    planName: plan.name,
    planId: plan.id,
    uid: user.uid,
    ownerName: shop?.ownerName || user.displayName,
    email: user.email,
    phone: shop?.phone || "",
  });

  const verifyRes = await fetch(`${workerBase}/verify-payment`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      uid: user.uid,
      planId: plan.id,
      durationDays: plan.durationDays,
      ...payment,
    }),
  });
  if (!verifyRes.ok) {
    throw new Error("Payment verification failed.");
  }
  const verified = (await verifyRes.json()) as { expiresAt: string };
  await useSubscriptionStore.getState().activateDesktopPro({
    planId: plan.id,
    paymentId: payment.razorpay_payment_id,
    expiresAt: verified.expiresAt,
    amountPaid: amountValue,
    currency: billingCurrency,
    gateway: "razorpay",
  });
}
