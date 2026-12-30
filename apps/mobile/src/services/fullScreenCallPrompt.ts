import { Alert } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallStore } from "../store/callStore";
import { canShowFullScreenCalls, openFullScreenCallSettings } from "./incomingCallLaunch";

const ASKED_KEY = "full_screen_calls_asked_at";
const ASK_AGAIN_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Ask creators to allow full-screen calls.
 *
 * Android 14+ can withhold this, and then a locked phone shows a call as a
 * notification only. There is no system dialog for it, just a settings page.
 */
export async function promptFullScreenCalls(): Promise<void> {
  if (await canShowFullScreenCalls()) return;
  const askedAt = Number((await AsyncStorage.getItem(ASKED_KEY)) || 0);
  if (Date.now() - askedAt < ASK_AGAIN_MS) return;
  const { incomingOpen, activeCallId } = useCallStore.getState();
  if (incomingOpen || activeCallId) return;

  await AsyncStorage.setItem(ASKED_KEY, String(Date.now()));
  Alert.alert(
    "Show calls on your lock screen",
    "Allow full-screen notifications so an incoming call fills the screen when your phone is locked.",
    [
      { text: "Not now", style: "cancel" },
      { text: "Open settings", onPress: openFullScreenCallSettings },
    ]
  );
}
