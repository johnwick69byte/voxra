import { StyleSheet, View } from "react-native";
import { AppText } from "./ui/Text";
import { theme } from "../theme/tokens";

const STATUS: Record<string, { label: string; color: string }> = {
  ACTIVE: { label: "Available", color: theme.colors.online },
  ONLINE: { label: "Available", color: theme.colors.online },
  BUSY: { label: "On a call", color: theme.colors.accent },
  DND: { label: "Not taking calls", color: "#F87171" },
  OFFLINE: { label: "Offline", color: theme.colors.textMuted },
};

/** Whether a creator can talk now, in plain words. */
export function StatusDot({ status }: { status?: string }) {
  const { label, color } = STATUS[status || "OFFLINE"] || STATUS.OFFLINE;
  return (
    <View style={styles.row}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <AppText style={[styles.text, { color }]}>{label}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  text: { fontFamily: theme.font.bodySemi, fontSize: 13, lineHeight: 18 },
});
