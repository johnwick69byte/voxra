import { Alert } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallStore } from "../store/callStore";
import {
  getCallAlertStatus,
  type CallAlertSetting,
  type CallAlertStatus,
} from "./incomingCallLaunch";

const ASKED_KEY = "call_alerts_asked_at";
const ASK_AGAIN_MS = 3 * 24 * 60 * 60 * 1000;

export type AlertStep = {
  title: string;
  help: string;
  /** "check" when the phone does not tell apps how the switch is set. */
  state: "on" | "off" | "check";
  setting: CallAlertSetting;
};

const known = (value: boolean | undefined): AlertStep["state"] =>
  value === undefined ? "check" : value ? "on" : "off";

/** What this phone needs, most important first. */
export function alertSteps(s: CallAlertStatus): AlertStep[] {
  const steps: AlertStep[] = [
    {
      title: "Call notifications",
      help: "Allow notifications, including Incoming Calls, with sound.",
      state: known(s.notifications),
      setting: "notifications",
    },
  ];
  if (!s.fullScreen) {
    steps.push({
      title: "Full-screen calls",
      help: "Lets a call fill the screen when the phone is locked.",
      state: "off",
      setting: "full_screen",
    });
  }
  if (s.needsAutostart) {
    steps.push({
      title: "Autostart",
      help: "Turn it on for Simple Talk. Without it, calls may not arrive when the app is closed.",
      state: "check",
      setting: "autostart",
    });
  }
  if (s.xiaomi) {
    steps.push(
      {
        title: "Show on Lock screen",
        help: "Under Other permissions, set it to Always allow.",
        state: known(s.lockScreen),
        setting: "xiaomi_permissions",
      },
      {
        title: "Background pop-ups",
        help: "Under Other permissions, set Display pop-up windows while running in the background to Always allow.",
        state: known(s.popups),
        setting: "xiaomi_permissions",
      }
    );
  }
  if (s.needsAutostart || s.backgroundRestricted) {
    steps.push({
      title: "Battery",
      help: "Open Battery and choose No restrictions, or allow background use.",
      state: s.backgroundRestricted ? "off" : "check",
      setting: "app",
    });
  }
  return steps;
}

/**
 * Send creators to the call alerts page while something may block their calls.
 * Settings the phone cannot report are only raised the first time.
 */
export async function promptCallAlerts(openPage: () => void): Promise<void> {
  const status = await getCallAlertStatus();
  if (!status) return;
  const steps = alertSteps(status);
  const askedAt = Number((await AsyncStorage.getItem(ASKED_KEY)) || 0);
  const blocked = steps.some((s) => s.state === "off");
  const unsure = !askedAt && steps.some((s) => s.state === "check");
  if (!blocked && !unsure) return;
  if (Date.now() - askedAt < ASK_AGAIN_MS) return;
  const { incomingOpen, activeCallId } = useCallStore.getState();
  if (incomingOpen || activeCallId) return;

  await AsyncStorage.setItem(ASKED_KEY, String(Date.now()));
  Alert.alert(
    "Don't miss calls",
    "This phone may block incoming calls when Simple Talk is closed or the screen is locked. It takes a minute to fix.",
    [
      { text: "Not now", style: "cancel" },
      { text: "Set up", onPress: openPage },
    ]
  );
}
