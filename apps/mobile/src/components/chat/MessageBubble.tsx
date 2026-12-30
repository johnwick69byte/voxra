import { memo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { AppText } from "../ui";
import { theme } from "../../theme/tokens";

export type BubbleRow = {
  kind: "message";
  key: string;
  text: string;
  mine: boolean;
  clock: string;
  /** First and last of a run of messages from one person. */
  first: boolean;
  last: boolean;
  state: "sent" | "sending" | "failed";
  clientId?: string;
  error?: string;
  rejected?: boolean;
};

export type DayRow = { kind: "day"; key: string; label: string };

export function DayLabel({ label }: { label: string }) {
  return (
    <View style={styles.day}>
      <AppText style={styles.dayText}>{label}</AppText>
    </View>
  );
}

export const MessageBubble = memo(function MessageBubble({
  row,
  onRetry,
  onEdit,
  onDiscard,
}: {
  row: BubbleRow;
  onRetry: (clientId: string) => void;
  onEdit: (clientId: string) => void;
  onDiscard: (clientId: string) => void;
}) {
  const { mine, state, clientId } = row;
  return (
    <View style={[styles.row, mine ? styles.rowMine : styles.rowTheirs, row.first && styles.firstRow]}>
      <View
        style={[
          styles.bubble,
          mine ? styles.mine : styles.theirs,
          row.last && (mine ? styles.tailMine : styles.tailTheirs),
          state === "failed" && styles.failed,
        ]}
      >
        <AppText style={[styles.text, mine && styles.textMine]} selectable>
          {row.text}
        </AppText>
        <View style={styles.meta}>
          <AppText style={[styles.clock, mine && styles.clockMine]}>{row.clock}</AppText>
          {mine ? (
            <Ionicons
              name={state === "sent" ? "checkmark" : state === "sending" ? "time-outline" : "alert-circle"}
              size={13}
              color={state === "failed" ? theme.colors.error : "rgba(243,239,232,0.75)"}
              accessibilityLabel={state === "sent" ? "Sent" : state === "sending" ? "Sending" : "Not sent"}
            />
          ) : null}
        </View>
      </View>

      {state === "failed" && clientId ? (
        <View style={styles.problem}>
          <AppText style={styles.problemText}>{row.error}</AppText>
          <View style={styles.actions}>
            <Pressable
              hitSlop={10}
              onPress={() => (row.rejected ? onEdit(clientId) : onRetry(clientId))}
              accessibilityRole="button"
            >
              <AppText style={styles.action}>{row.rejected ? "Edit" : "Try again"}</AppText>
            </Pressable>
            <Pressable hitSlop={10} onPress={() => onDiscard(clientId)} accessibilityRole="button">
              <AppText style={[styles.action, styles.actionQuiet]}>Delete</AppText>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { marginTop: 3, maxWidth: "82%" },
  firstRow: { marginTop: 12 },
  rowMine: { alignSelf: "flex-end", alignItems: "flex-end" },
  rowTheirs: { alignSelf: "flex-start", alignItems: "flex-start" },
  bubble: {
    // Wrapping lets the time sit beside a short message and below a long one.
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    alignItems: "flex-end",
    columnGap: 10,
    paddingLeft: 13,
    paddingRight: 10,
    paddingVertical: 8,
    borderRadius: 18,
  },
  mine: { backgroundColor: theme.colors.brand },
  theirs: { backgroundColor: theme.colors.surface },
  tailMine: { borderBottomRightRadius: 5 },
  tailTheirs: { borderBottomLeftRadius: 5 },
  failed: { backgroundColor: theme.colors.brandDark },
  text: { flexGrow: 1, flexShrink: 1, fontSize: 15.5, lineHeight: 22 },
  textMine: { color: theme.colors.onBrand },
  meta: { flexDirection: "row", alignItems: "center", gap: 3, height: 18 },
  clock: { fontSize: 11, lineHeight: 15, color: theme.colors.textMuted },
  clockMine: { color: "rgba(243,239,232,0.75)" },
  problem: { marginTop: 5, marginRight: 4, alignItems: "flex-end" },
  problemText: { fontSize: 12.5, lineHeight: 17, color: theme.colors.textSecondary, textAlign: "right" },
  actions: { flexDirection: "row", gap: 20, marginTop: 5 },
  action: { fontFamily: theme.font.bodyBold, fontSize: 13, color: theme.colors.brandLight },
  actionQuiet: { color: theme.colors.textSecondary },
  day: {
    alignSelf: "center",
    marginTop: 18,
    marginBottom: 2,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: theme.colors.backgroundElevated,
  },
  dayText: { fontFamily: theme.font.bodySemi, fontSize: 12, color: theme.colors.textSecondary },
});
