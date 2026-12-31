import { NativeModules, Platform } from "react-native";

export type IncomingLaunch = {
  action?: string;
  call_id?: string;
  caller_id?: string;
  caller_name?: string;
  caller_picture?: string;
  call_type?: string;
  channel_name?: string;
  decline_token?: string;
  api_base?: string;
};

let inflight: Promise<IncomingLaunch | null> | null = null;

/** Read the lock-screen Accept action once. A second overlapping read gets nothing. */
export function consumeIncomingLaunch(): Promise<IncomingLaunch | null> {
  if (Platform.OS !== "android") return Promise.resolve(null);
  if (inflight) return Promise.resolve(null);
  const mod = NativeModules.IncomingCallLaunch;
  if (!mod?.consume) return Promise.resolve(null);
  inflight = (async () => {
    try {
      const raw = await mod.consume();
      if (!raw) return null;
      return JSON.parse(raw) as IncomingLaunch;
    } catch {
      return null;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

function callNative(run: (mod: any) => void) {
  if (Platform.OS !== "android") return;
  try {
    const mod = NativeModules.IncomingCallLaunch;
    if (mod) run(mod);
  } catch (e) {
    console.warn("[incomingCall] native call failed", e);
  }
}

/** Close the native ring once the in-app screen owns the call, or it ended. */
export function dismissIncomingCallUi(callId?: string) {
  callNative((mod) => mod.dismiss(callId || null));
}

/**
 * Tell the native side whether the in-app screen can take a ring. Until this
 * is true, Android rings natively even with the app open.
 */
export function setIncomingCallReady(ready: boolean) {
  callNative((mod) => mod.setReady(ready));
}

/**
 * Keep the app above the lock screen while a received call is on screen. Must
 * be turned off when the call ends, or a locked phone would show the app.
 */
export function setReceivedCallOnScreen(onScreen: boolean) {
  callNative((mod) => mod.setInCall(onScreen));
}

/**
 * Ring natively for a call the socket delivered while the app is not visible.
 * A push normally does this too; the native side shows whichever is first.
 */
export function ringNatively(call: Record<string, unknown>) {
  const data: Record<string, string> = { type: "incoming_call" };
  for (const [key, value] of Object.entries(call)) {
    if (value != null) data[key] = String(value);
  }
  callNative((mod) => mod.ring(data));
}

export type CallAlertStatus = {
  notifications: boolean;
  fullScreen: boolean;
  backgroundRestricted: boolean;
  xiaomi: boolean;
  vivo: boolean;
  needsAutostart: boolean;
  /** Xiaomi switches. Missing when the phone does not report them. */
  lockScreen?: boolean;
  popups?: boolean;
};

export type CallAlertSetting =
  | "notifications"
  | "full_screen"
  | "brand_permissions"
  | "autostart"
  | "app";

/** Null where there is nothing to check (iPhone, Expo Go). */
export async function getCallAlertStatus(): Promise<CallAlertStatus | null> {
  if (Platform.OS !== "android") return null;
  try {
    return (await NativeModules.IncomingCallLaunch?.getAlertStatus?.()) ?? null;
  } catch {
    return null;
  }
}

export function openCallAlertSetting(setting: CallAlertSetting) {
  callNative((mod) => mod.openAlertSetting(setting));
}
