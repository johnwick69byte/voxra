import { Platform } from "react-native";

/**
 * Android notification channels.
 *
 * The backend pins `channel_id` on every FCM notification message. If the
 * channel does not exist on the device, Android routes the message to a
 * fallback channel with the launcher icon instead of our white silhouette, so
 * it has to exist before the first push.
 *
 * The incoming-call channel is not created here. The native code creates it at
 * process start (plugins/incoming-call/java/IncomingCallNotifier.kt), because a
 * ring can arrive before any JS runs and Notifee cannot put a channel on the
 * ringtone volume.
 */

export const CHANNEL_DEFAULT = "app_notifications";

let ready: Promise<void> | null = null;

export function ensureNotificationChannels(): Promise<void> {
  if (Platform.OS !== "android") return Promise.resolve();
  if (ready) return ready;

  ready = (async () => {
    try {
      // Required lazily so this module is safe to import on iOS.
      const notifee = (await import("@notifee/react-native")).default;
      const { AndroidImportance } = require("@notifee/react-native");

      await notifee.createChannel({
        id: CHANNEL_DEFAULT,
        name: "Notifications",
        importance: AndroidImportance.DEFAULT,
        sound: "default",
      });

      console.log("[notif] notification channels ready");
    } catch (e) {
      // Never block startup on notifications, but allow a later retry.
      console.warn("[notif] channel setup failed", e);
      ready = null;
    }
  })();

  return ready;
}
