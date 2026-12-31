import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { PrimaryButton } from "../src/components/PrimaryButton";
import { AppText, ListRow, ScreenHeader } from "../src/components/ui";
import { callsAPI } from "../src/services/api";
import { alertSteps, type AlertStep } from "../src/services/callAlerts";
import {
  getCallAlertStatus,
  openCallAlertSetting,
  type CallAlertStatus,
} from "../src/services/incomingCallLaunch";
import { registerDevicePushToken } from "../src/services/pushRegistration";
import { theme } from "../src/theme/tokens";

// The server waits 8 seconds before ringing, then the push has to arrive.
const RESULT_AFTER_MS = 20_000;

const STATE = {
  on: { icon: "checkmark-circle", color: theme.colors.success, label: "On" },
  off: { icon: "close-circle", color: theme.colors.error, label: "Off" },
  check: { icon: "help-circle", color: theme.colors.warning, label: "Check" },
} as const;

type Test = { phase: "idle" | "waiting" | "done"; text: string };

function resultText(r: { sent?: boolean | null; received?: boolean; screen?: boolean }) {
  if (r.screen) return "It works. The call reached this phone and the full screen opened.";
  if (r.received)
    return "The call reached this phone as a notification, but the full screen didn't open. That is normal if the phone was unlocked. If it was locked, turn on the settings above.";
  if (r.sent === false)
    return "Our server could not send the call. This is not a setting on your phone. Please contact support.";
  if (r.sent)
    return "The call was sent, but this phone never got it. Turn on Autostart and set Battery to No restrictions, then test again.";
  return "No result yet. Check your internet connection and test again.";
}

export default function CallAlerts() {
  const [status, setStatus] = useState<CallAlertStatus | null>(null);
  const [test, setTest] = useState<Test>({ phase: "idle", text: "" });
  const resultAt = useRef(0);

  const refresh = useCallback(() => {
    getCallAlertStatus().then(setStatus);
  }, []);

  // Timers stop while the phone is locked, so the result is also read when the
  // app comes back.
  const readResult = useCallback(async () => {
    if (!resultAt.current || Date.now() < resultAt.current) return;
    resultAt.current = 0;
    try {
      const res = await callsAPI.testRingResult();
      setTest({ phase: "done", text: resultText(res.data) });
    } catch {
      setTest({ phase: "done", text: resultText({}) });
    }
  }, []);

  useFocusEffect(refresh);
  useEffect(() => {
    const tick = setInterval(readResult, 1000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      clearInterval(tick);
      sub.remove();
    };
  }, [readResult, refresh]);

  const runTest = async () => {
    setTest({ phase: "waiting", text: "Lock your phone now. A test call will ring in a few seconds." });
    try {
      await registerDevicePushToken();
      await callsAPI.testRing();
      resultAt.current = Date.now() + RESULT_AFTER_MS;
    } catch (e: any) {
      setTest({
        phase: "done",
        text: e?.response?.data?.detail || "Could not start the test. Check your internet connection.",
      });
    }
  };

  const row = (step: AlertStep) => {
    const s = STATE[step.state];
    return (
      <ListRow
        key={step.title}
        left={<Ionicons name={s.icon} size={24} color={s.color} />}
        title={step.title}
        subtitle={step.help}
        right={<AppText style={{ color: s.color, fontFamily: theme.font.bodySemi }}>{s.label}</AppText>}
        onPress={() => openCallAlertSetting(step.setting)}
        accessibilityLabel={`${step.title}, ${s.label}. Opens settings.`}
      />
    );
  };

  return (
    <View style={styles.wrap}>
      <ScreenHeader title="Call alerts" />
      <ScrollView contentContainerStyle={styles.body}>
        <AppText style={styles.intro}>
          These phone settings decide if a call can ring when Simple Talk is closed or your phone is
          locked. Tap one to open it.
        </AppText>
        {status ? alertSteps(status).map(row) : null}
        <View style={styles.test}>
          <PrimaryButton
            label="Send a test call"
            onPress={runTest}
            loading={test.phase === "waiting"}
          />
          {test.text ? (
            <AppText style={styles.result} accessibilityLiveRegion="polite">
              {test.text}
            </AppText>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: theme.colors.background },
  body: { paddingBottom: 40 },
  intro: { padding: 20, color: theme.colors.textSecondary },
  test: { padding: 20, gap: 16 },
  result: { color: theme.colors.text, lineHeight: 22 },
});
