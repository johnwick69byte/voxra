import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { PrimaryButton } from "../src/components/PrimaryButton";
import { AppText, Card, ListRow, ScreenHeader } from "../src/components/ui";
import { callsAPI } from "../src/services/api";
import { confirmStep, loadAlertSteps, type AlertStep } from "../src/services/callAlerts";
import { openCallAlertSetting } from "../src/services/incomingCallLaunch";
import { registerDevicePushToken } from "../src/services/pushRegistration";
import { theme } from "../src/theme/tokens";

// The server waits 8 seconds before ringing, then the push has to arrive.
const RESULT_AFTER_MS = 20_000;

type Test = { phase: "idle" | "waiting" | "done"; text: string };

function resultText(r: { sent?: boolean | null; received?: boolean; screen?: boolean }) {
  if (r.screen) return "It works. The call reached this phone and the full screen opened.";
  if (r.received)
    return "The call reached this phone as a notification, but the full screen didn't open. That is normal if the phone was unlocked. If it was locked, tap a step above to check its settings again.";
  if (r.sent === false)
    return "Our server could not send the call. This is not a setting on your phone. Please contact support.";
  if (r.sent)
    return "The call was sent, but this phone never got it. Check the steps above, set Battery to No restrictions in the app's settings, then test again.";
  return "No result yet. Check your internet connection and test again.";
}

export default function CallAlerts() {
  const [steps, setSteps] = useState<AlertStep[]>([]);
  const [ready, setReady] = useState(false);
  const [opened, setOpened] = useState<string | null>(null);
  const [test, setTest] = useState<Test>({ phase: "idle", text: "" });
  const resultAt = useRef(0);

  const refresh = useCallback(() => {
    loadAlertSteps().then((next) => {
      setSteps(next || []);
      setReady(true);
    });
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

  const open = (step: AlertStep) => {
    setOpened(step.id);
    openCallAlertSetting(step.setting);
  };

  const current = steps.find((s) => !s.done);
  const finished = steps.filter((s) => s.done);

  return (
    <View style={styles.wrap}>
      <ScreenHeader title="Call alerts" />
      <ScrollView contentContainerStyle={styles.body}>
        {current ? (
          <Card style={styles.card}>
            <AppText style={styles.count}>
              Step {finished.length + 1} of {steps.length}
            </AppText>
            <AppText style={styles.title} accessibilityRole="header">
              {current.title}
            </AppText>
            {current.todo.map((line, i) => (
              <AppText key={line} style={styles.line}>
                {current.todo.length > 1 ? `${i + 1}. ` : ""}
                {line}
              </AppText>
            ))}
            <PrimaryButton label="Open settings" onPress={() => open(current)} />
            {current.confirm && opened === current.id ? (
              <PrimaryButton
                label="Done, it's on"
                variant="ghost"
                onPress={() => confirmStep(current.id).then(refresh)}
              />
            ) : null}
          </Card>
        ) : ready ? (
          <View style={styles.card}>
            <AppText style={styles.title} accessibilityRole="header">
              {steps.length ? "You're all set" : "Your phone needs no extra setup"}
            </AppText>
            <AppText style={styles.line}>
              Send yourself a test call to be sure. Lock your phone right after you tap the button.
            </AppText>
          </View>
        ) : null}

        {finished.map((step) => (
          <ListRow
            key={step.id}
            left={<Ionicons name="checkmark-circle" size={24} color={theme.colors.success} />}
            title={step.title}
            onPress={() => open(step)}
            accessibilityLabel={`${step.title}, done. Opens settings.`}
          />
        ))}

        <View style={styles.test}>
          <PrimaryButton
            label="Send a test call"
            variant={current ? "ghost" : "primary"}
            onPress={runTest}
            loading={test.phase === "waiting"}
          />
          {test.text ? (
            <AppText style={styles.line} accessibilityLiveRegion="polite">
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
  card: { margin: 20, gap: 12 },
  count: { color: theme.colors.brand, fontFamily: theme.font.bodySemi },
  title: { fontSize: 20, lineHeight: 28, fontFamily: theme.font.bodySemi },
  line: { color: theme.colors.textSecondary, lineHeight: 22 },
  test: { padding: 20, gap: 16 },
});
