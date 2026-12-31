import { Alert } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallStore } from "../store/callStore";
import {
  getCallAlertStatus,
  type CallAlertSetting,
  type CallAlertStatus,
} from "./incomingCallLaunch";

const ASKED_KEY = "call_alerts_asked_at";
const CONFIRMED_KEY = "call_alerts_confirmed";
const ASK_AGAIN_MS = 3 * 24 * 60 * 60 * 1000;

export type AlertStep = {
  id: string;
  title: string;
  /** What to tap once the settings page is open. */
  todo: string[];
  done: boolean;
  /** The phone does not tell apps about this one, so the creator confirms it. */
  confirm: boolean;
  setting: CallAlertSetting;
};

/** What this phone needs. Empty on phones without extra switches. */
function alertSteps(s: CallAlertStatus, confirmed: string[]): AlertStep[] {
  const steps: AlertStep[] = [];
  const add = (
    id: string,
    title: string,
    todo: string[],
    setting: CallAlertSetting,
    /** Undefined when the phone does not say. */
    on?: boolean
  ) =>
    steps.push({
      id,
      title,
      todo,
      setting,
      done: on ?? confirmed.includes(id),
      confirm: on === undefined,
    });

  if (!s.notifications) {
    add("notifications", "Allow call notifications", ["Turn on notifications", "Open Incoming Calls and allow sound"], "notifications", false);
  }
  if (!s.fullScreen) {
    add("full_screen", "Allow full-screen calls", ["Turn on the switch for Simple Talk"], "full_screen", false);
  }
  if (s.xiaomi) {
    const on =
      s.lockScreen === undefined || s.popups === undefined ? undefined : s.lockScreen && s.popups;
    add(
      "lock_screen",
      "Show calls on the lock screen",
      [
        "Open Other permissions if you see it",
        "Allow Show on Lock screen",
        "Allow Display pop-up windows while running in the background",
      ],
      "brand_permissions",
      on
    );
  } else if (s.vivo) {
    add(
      "lock_screen",
      "Show calls on the lock screen",
      ["Allow Display on lock screen", "Allow Background pop-ups"],
      "brand_permissions"
    );
  }
  if (s.needsAutostart) {
    add(
      "autostart",
      "Ring when the app is closed",
      s.xiaomi
        ? [
            "Turn on Autostart for Simple Talk",
            "If you can't see it, go to Settings, Apps, Permissions, Background autostart",
          ]
        : ["Turn on Autostart or Auto launch for Simple Talk"],
      "autostart"
    );
  }
  if (s.backgroundRestricted) {
    add("battery", "Allow calls in the background", ["Open Battery", "Choose Unrestricted or No restrictions"], "app", false);
  }
  return steps;
}

async function confirmedSteps(): Promise<string[]> {
  try {
    return JSON.parse((await AsyncStorage.getItem(CONFIRMED_KEY)) || "[]");
  } catch {
    return [];
  }
}

export async function confirmStep(id: string): Promise<void> {
  const ids = await confirmedSteps();
  if (!ids.includes(id)) await AsyncStorage.setItem(CONFIRMED_KEY, JSON.stringify([...ids, id]));
}

/** Null where there is nothing to check (iPhone, Expo Go). */
export async function loadAlertSteps(): Promise<AlertStep[] | null> {
  const status = await getCallAlertStatus();
  return status && alertSteps(status, await confirmedSteps());
}

/** Send creators to the setup until every step is done, at most every 3 days. */
export async function promptCallAlerts(openPage: () => void): Promise<void> {
  const left = ((await loadAlertSteps()) || []).filter((s) => !s.done).length;
  if (!left) return;
  const askedAt = Number((await AsyncStorage.getItem(ASKED_KEY)) || 0);
  if (Date.now() - askedAt < ASK_AGAIN_MS) return;
  const { incomingOpen, activeCallId } = useCallStore.getState();
  if (incomingOpen || activeCallId) return;

  await AsyncStorage.setItem(ASKED_KEY, String(Date.now()));
  Alert.alert(
    "Don't miss calls",
    `Your phone may block calls when it is locked. ${left === 1 ? "One quick step fixes it" : `${left} quick steps fix it`}, and you only do this once.`,
    [
      { text: "Not now", style: "cancel" },
      { text: "Set up", onPress: openPage },
    ]
  );
}
