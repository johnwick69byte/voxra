import { StyleSheet, View } from "react-native";
import { AppText, Avatar, Sheet } from "../ui";
import { PrimaryButton } from "../PrimaryButton";
import type { CallType } from "../../hooks/useStartCall";
import { rupees } from "../../utils/money";
import { theme } from "../../theme/tokens";

/**
 * Confirms a call. Call icons are easy to touch by accident and calls cost
 * money, so the rate is shown before anything rings.
 */
export function CallSheet({
  type,
  name,
  picture,
  rate,
  balance,
  status,
  onClose,
  onConfirm,
  onAddMoney,
}: {
  type: CallType | null;
  name: string;
  picture?: string | null;
  rate?: number | null;
  balance?: number | null;
  status?: string | null;
  onClose: () => void;
  onConfirm: (type: CallType) => void;
  onAddMoney: () => void;
}) {
  const unavailable = status === "DND" || status === "BUSY";
  // The server asks for one full minute before it will ring.
  const short = rate != null && balance != null && balance < rate;
  const note =
    status === "BUSY"
      ? `${name} is on another call. Try again in a while.`
      : status === "DND"
        ? `${name} isn't taking calls right now.`
        : short
          ? "You need enough for one minute to start this call."
          : status === "OFFLINE"
            ? `${name} is offline. We'll still ring their phone.`
            : null;

  return (
    <Sheet visible={!!type} onClose={onClose}>
      <View style={styles.body}>
        <Avatar uri={picture} name={name} size={72} style={styles.avatar} />
        <AppText style={styles.title}>
          {type === "VIDEO" ? "Video call" : "Audio call"} {name}?
        </AppText>
        <AppText variant="caption" style={styles.center}>
          {[
            rate != null ? `${rupees(rate)} per minute` : null,
            balance != null ? `${rupees(Math.floor(balance))} in your wallet` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </AppText>
        {note ? <AppText style={styles.note}>{note}</AppText> : null}
        <View style={styles.actions}>
          <PrimaryButton
            label={unavailable ? "Close" : "Not now"}
            variant="ghost"
            onPress={onClose}
            style={{ flex: 1 }}
          />
          {unavailable ? null : short ? (
            <PrimaryButton label="Add money" onPress={onAddMoney} style={{ flex: 1 }} />
          ) : (
            <PrimaryButton label="Call" onPress={() => type && onConfirm(type)} style={{ flex: 1 }} />
          )}
        </View>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { alignItems: "center" },
  // The outline keeps the placeholder visible on a surface of its own colour.
  avatar: { borderRadius: 36, borderWidth: 1, borderColor: "rgba(255,255,255,0.14)" },
  title: {
    marginTop: 14,
    marginBottom: 6,
    fontFamily: theme.font.displayMedium,
    fontSize: 21,
    lineHeight: 28,
    textAlign: "center",
  },
  center: { textAlign: "center" },
  note: { marginTop: 12, fontSize: 14, lineHeight: 20, color: theme.colors.accent, textAlign: "center" },
  actions: { flexDirection: "row", gap: 10, marginTop: 24, alignSelf: "stretch" },
});
