import { api } from "./api";
import { useAuthStore } from "../stores/useAuthStore";
import { useSubscriptionStore } from "../stores/useSubscriptionStore";

export const MAC_APP_STORE_PRODUCT_ID = "receipt_print_desktop_pro_yearly";

export async function purchaseWithAppleStoreKit(): Promise<void> {
  const user = useAuthStore.getState().user;
  if (!user) {
    throw new Error("Please sign in first before subscribing.");
  }
  const res = await api.storekitPurchase(MAC_APP_STORE_PRODUCT_ID);
  await useSubscriptionStore.getState().activateDesktopPro({
    planId: res.productId,
    paymentId: `apple_mas_${res.transactionId}`,
    expiresAt: new Date(res.expiresAtMs).toISOString(),
  });
}

export async function restoreAppleStoreKitPurchases(): Promise<boolean> {
  const res = await api.storekitRestore(MAC_APP_STORE_PRODUCT_ID);
  if (!res) return false;
  await useSubscriptionStore.getState().activateDesktopPro({
    planId: res.productId,
    paymentId: `apple_mas_${res.transactionId}`,
    expiresAt: new Date(res.expiresAtMs).toISOString(),
  });
  return true;
}
