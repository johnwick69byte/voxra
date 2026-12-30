import AsyncStorage from "@react-native-async-storage/async-storage";
import * as WebBrowser from "expo-web-browser";
import { walletAPI } from "./api";
import { updateCallBalance, withoutPip } from "./callSession";
import { APP_SCHEME } from "../theme/brand";

const PENDING_KEY = "pending_recharge";
// A payment not confirmed after a day needs support, not another check.
const PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type RechargeResult = { status: "credited" | "review" | "failed" | "pending" | "none"; credited: number };

async function pendingOrder(): Promise<string | null> {
  try {
    const saved = JSON.parse((await AsyncStorage.getItem(PENDING_KEY)) || "null");
    if (saved?.orderId && Date.now() - saved.at < PENDING_MAX_AGE_MS) return saved.orderId;
  } catch {
    /* treat unreadable data as nothing pending */
  }
  return null;
}

let checking: Promise<RechargeResult> | null = null;

/**
 * Ask the server to settle any payment that has not been credited yet. The
 * browser closing, the app link and the screen opening can all ask at once, so
 * they share one request and one answer.
 */
export function checkRecharge(): Promise<RechargeResult> {
  if (!checking) {
    checking = settle().finally(() => {
      checking = null;
    });
  }
  return checking;
}

async function settle(): Promise<RechargeResult> {
  const orderId = await pendingOrder();
  try {
    const { data } = await walletAPI.verifyPending(orderId || undefined);
    const credited = Number(data?.credited || 0);
    const status = String(data?.status || "");
    const result: RechargeResult =
      status === "SUCCESS" || data?.recovered_count > 0 || credited > 0
        ? { status: "credited", credited }
        : status === "REVIEW" || Number(data?.review_count || 0) > 0
          ? { status: "review", credited: 0 }
          : status === "FAILED"
            ? { status: "failed", credited: 0 }
            : { status: orderId ? "pending" : "none", credited: 0 };
    if (result.status !== "pending") await AsyncStorage.removeItem(PENDING_KEY);
    if (result.status === "credited") {
      walletAPI
        .balance()
        .then((r) => updateCallBalance(Number(r.data?.balance || 0)))
        .catch(() => {});
    }
    return result;
  } catch (e: any) {
    if (orderId && e?.response?.status === 404) {
      // Started by another account on this phone.
      await AsyncStorage.removeItem(PENDING_KEY);
      return { status: "none", credited: 0 };
    }
    return { status: orderId ? "pending" : "none", credited: 0 };
  }
}

/** Open the payment page for this amount and settle it when it closes. */
export async function startRecharge(amount: number, packageId?: string): Promise<RechargeResult> {
  const { data } = await walletAPI.initiate(amount, packageId);
  const url = String(data?.payment_url || "");
  if (!url) throw new Error("Could not open the payment page.");
  if (data.order_id) {
    await AsyncStorage.setItem(PENDING_KEY, JSON.stringify({ orderId: data.order_id, at: Date.now() }));
  }
  await withoutPip(() => WebBrowser.openAuthSessionAsync(url, `${APP_SCHEME}://wallet`));
  return checkRecharge();
}
