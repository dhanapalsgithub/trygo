import * as WebBrowser from "expo-web-browser";
import { Platform } from "react-native";

import { api, BASE } from "@/src/api";

export type Purpose = "BOOKING_ADVANCE" | "FULL_FREIGHT" | "WALLET_TOPUP";
export type PayResult = "PAID" | "PENDING" | "FAILED";

type Order = { order_id: string; key_id: string; amount: number; amount_paise: number; currency: string; name: string; contact: string; email?: string; description: string };

function loadCheckoutScript(): Promise<void> {
  const w = globalThis as any;
  if (w.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const el = w.document.createElement("script");
    el.src = "https://checkout.razorpay.com/v1/checkout.js";
    el.onload = () => resolve();
    el.onerror = () => reject(new Error("Could not load Razorpay"));
    w.document.body.appendChild(el);
  });
}

/** Web: Razorpay Checkout.js in page. Native (Expo Go): hosted checkout in the in-app browser, then confirm status. */
export async function startPayment(purpose: Purpose, opts: { loadId?: string; amount?: number } = {}): Promise<PayResult> {
  const order = await api<Order>("/payments/razorpay/order", { body: { purpose, load_id: opts.loadId, amount: opts.amount } });
  if (Platform.OS === "web") {
    await loadCheckoutScript();
    return new Promise<PayResult>((resolve) => {
      const rz = new (globalThis as any).Razorpay({
        key: order.key_id, amount: order.amount_paise, currency: order.currency, order_id: order.order_id, name: "TryGo",
        description: order.description, prefill: { name: order.name, contact: order.contact, email: order.email || undefined },
        theme: { color: "#EA580C" },
        handler: async (resp: any) => {
          try {
            await api("/payments/razorpay/verify", { body: resp });
            resolve("PAID");
          } catch {
            resolve("FAILED");
          }
        },
        modal: { ondismiss: () => resolve("PENDING") },
      });
      rz.on("payment.failed", () => resolve("FAILED"));
      rz.open();
    });
  }
  await WebBrowser.openBrowserAsync(`${BASE}/api/payments/razorpay/checkout/${order.order_id}`);
  const st = await api<{ status: string }>(`/payments/razorpay/order/${order.order_id}/status`);
  return st.status === "SUCCESS" ? "PAID" : st.status === "FAILED" ? "FAILED" : "PENDING";
}
