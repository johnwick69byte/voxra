/**
 * Keeps a call running while the app is in the background (Android).
 *
 * The service runs as phoneCall + microphone. Notifee's default type is stopped
 * by Android 14+ after about three minutes; withIncomingCallScreen.js replaces
 * it in the manifest. No-ops in Expo Go.
 */
import { Platform } from "react-native";
import { hasNotifeeNative } from "./nativeAvailability";

const FGS_ID = "simpletalk_call_fgs";
export const END_CALL_ACTION = "end_call";

let finishTask: (() => void) | null = null;

function getNotifee(): any | null {
  if (!hasNotifeeNative()) return null;
  try {
    const mod = require("@notifee/react-native");
    return mod.default || mod;
  } catch {
    return null;
  }
}

/**
 * Must run at startup. While the returned promise is pending React Native keeps
 * JS timers running in the background, which reconnecting relies on.
 */
export function registerCallForegroundTask() {
  if (Platform.OS !== "android") return;
  getNotifee()?.registerForegroundService(
    () =>
      new Promise<void>((resolve) => {
        finishTask?.();
        finishTask = resolve;
      })
  );
}

export async function startCallForegroundService(opts: {
  callId: string;
  peerName: string;
  callType: string;
  /** When set, the notification shows a running clock from this time. */
  since?: number | null;
}) {
  if (Platform.OS !== "android") return;
  const notifee = getNotifee();
  if (!notifee) return;
  try {
    const {
      AndroidImportance,
      AndroidCategory,
      AndroidForegroundServiceType,
    } = require("@notifee/react-native");
    const channelId = await notifee.createChannel({
      id: "ongoing_calls",
      name: "Ongoing Calls",
      importance: AndroidImportance.LOW,
    });
    await notifee.displayNotification({
      id: FGS_ID,
      title: opts.peerName,
      body: `${opts.since ? "Ongoing" : "Starting"} ${opts.callType === "VIDEO" ? "video" : "audio"} call`,
      data: { type: "ongoing_call", call_id: opts.callId },
      android: {
        channelId,
        smallIcon: "ic_notification",
        asForegroundService: true,
        foregroundServiceTypes: [
          AndroidForegroundServiceType.FOREGROUND_SERVICE_TYPE_PHONE_CALL,
          AndroidForegroundServiceType.FOREGROUND_SERVICE_TYPE_MICROPHONE,
        ],
        category: AndroidCategory.CALL,
        ongoing: true,
        onlyAlertOnce: true,
        showChronometer: !!opts.since,
        timestamp: opts.since || undefined,
        pressAction: { id: "default", launchActivity: "default" },
        actions: [{ title: "End call", pressAction: { id: END_CALL_ACTION } }],
      },
    });
  } catch (e) {
    console.warn("[FGS] start failed", e);
  }
}

export async function stopCallForegroundService() {
  if (Platform.OS !== "android") return;
  finishTask?.();
  finishTask = null;
  const notifee = getNotifee();
  if (!notifee) return;
  try {
    await notifee.stopForegroundService();
    await notifee.cancelNotification(FGS_ID);
  } catch (e) {
    console.warn("[FGS] stop failed", e);
  }
}
