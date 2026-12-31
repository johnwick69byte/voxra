import { StyleSheet, View } from "react-native";
import { AppText } from "./Text";
import { theme } from "../../theme/tokens";

const TONES = {
  good: { color: theme.colors.success, backgroundColor: "rgba(34,197,94,0.14)" },
  waiting: { color: theme.colors.accent, backgroundColor: "rgba(232,168,124,0.14)" },
  bad: { color: "#F87171", backgroundColor: "rgba(239,68,68,0.14)" },
} as const;

export type Tone = keyof typeof TONES;

export function StatusBadge({ label, tone }: { label: string; tone: Tone }) {
  const { color, backgroundColor } = TONES[tone];
  return (
    <View style={[styles.badge, { backgroundColor }]}>
      <AppText style={[styles.text, { color }]}>{label}</AppText>
    </View>
  );
}

/** Withdrawal states from the server, in plain words. */
export function payoutBadge(status?: string): { label: string; tone: Tone } {
  if (status === "PAID") return { label: "Paid", tone: "good" };
  if (status === "REJECTED") return { label: "Returned", tone: "bad" };
  return { label: "In review", tone: "waiting" };
}

const styles = StyleSheet.create({
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: theme.radius.full },
  text: { fontFamily: theme.font.bodySemi, fontSize: 12, lineHeight: 16 },
});
