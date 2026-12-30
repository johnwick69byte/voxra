import { Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText, Avatar } from "../ui";
import { PrimaryButton } from "../PrimaryButton";
import type { CallType } from "../../hooks/useStartCall";
import { theme } from "../../theme/tokens";

/**
 * Confirms a call from chat. The icons in the header are easy to touch by
 * accident and calls cost money, so the rate is shown before anything rings.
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
  const insets = useSafeAreaInsets();
  const unavailable = status === "DND" || status === "BUSY";
  // The server needs enough for 30 seconds before it will ring.
  const short = rate != null && balance != null && balance < rate / 2;
  const note =
    status === "BUSY"
      ? `${name} is on another call. Try again in a while.`
      : status === "DND"
        ? `${name} isn't taking calls right now.`
        : short
          ? "Your wallet balance is too low for this call."
          : status === "OFFLINE"
            ? `${name} is offline. We'll still ring their phone.`
            : null;

  return (
    <Modal
      visible={!!type}
      transparent
      animationType="slide"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close">
        <Pressable style={[styles.sheet, { paddingBottom: insets.bottom + 20 }]}>
          <Avatar uri={picture} name={name} size={72} style={styles.avatar} />
          <AppText style={styles.title}>
            {type === "VIDEO" ? "Video call" : "Audio call"} {name}?
          </AppText>
          <AppText variant="caption" style={styles.center}>
            {[
              rate != null ? `₹${rate} per minute` : null,
              balance != null ? `₹${Math.floor(balance)} in your wallet` : null,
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
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // The outline keeps the placeholder visible on a surface of its own colour.
  avatar: { borderRadius: 36, borderWidth: 1, borderColor: "rgba(255,255,255,0.14)" },
  backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.6)" },
  sheet: {
    alignItems: "center",
    paddingTop: 28,
    paddingHorizontal: 20,
    backgroundColor: theme.colors.backgroundElevated,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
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
