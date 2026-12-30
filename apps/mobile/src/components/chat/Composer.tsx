import { forwardRef } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { AppText } from "../ui";
import { tapFeedback } from "../../utils/haptics";
import { theme } from "../../theme/tokens";

const MAX_LENGTH = 1000;

export const Composer = forwardRef<
  TextInput,
  {
    value: string;
    onChange: (text: string) => void;
    onSend: () => void;
    canSend: boolean;
    /** Price and balance line. Only fans pay, so only they get one. */
    hint?: string | null;
    lowBalance?: boolean;
    onAddMoney: () => void;
    bottomInset: number;
  }
>(function Composer(
  { value, onChange, onSend, canSend, hint, lowBalance, onAddMoney, bottomInset },
  ref
) {
  const left = MAX_LENGTH - value.length;
  return (
    <View style={[styles.wrap, { paddingBottom: bottomInset + 8 }]}>
      {lowBalance ? (
        <Pressable style={styles.low} onPress={onAddMoney} accessibilityRole="button">
          <Ionicons name="wallet-outline" size={18} color={theme.colors.accent} />
          <AppText style={styles.lowText}>Your balance is too low to send a message.</AppText>
          <AppText style={styles.lowAction}>Add money</AppText>
        </Pressable>
      ) : null}
      <View style={styles.row}>
        <TextInput
          ref={ref}
          style={styles.input}
          value={value}
          onChangeText={onChange}
          placeholder="Message"
          placeholderTextColor={theme.colors.textMuted}
          selectionColor={theme.colors.brandLight}
          multiline
          maxLength={MAX_LENGTH}
          accessibilityLabel="Message"
        />
        <Pressable
          onPress={() => {
            tapFeedback();
            onSend();
          }}
          disabled={!canSend}
          style={({ pressed }) => [styles.send, !canSend && styles.sendOff, pressed && { opacity: 0.7 }]}
          accessibilityRole="button"
          accessibilityLabel="Send"
          accessibilityState={{ disabled: !canSend }}
        >
          <Ionicons
            name="arrow-up"
            size={23}
            color={canSend ? theme.colors.onBrand : theme.colors.textMuted}
          />
        </Pressable>
      </View>
      {left <= 100 ? (
        <AppText style={styles.hint}>{left} characters left</AppText>
      ) : hint && !lowBalance ? (
        <AppText style={styles.hint}>{hint}</AppText>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: 10,
    paddingTop: 8,
    backgroundColor: theme.colors.background,
  },
  row: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  input: {
    flex: 1,
    minHeight: 46,
    maxHeight: 132,
    borderRadius: 23,
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 12,
    backgroundColor: theme.colors.surface,
    color: theme.colors.text,
    fontFamily: theme.font.body,
    fontSize: 16,
    textAlignVertical: "center",
  },
  send: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: theme.colors.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  sendOff: { backgroundColor: theme.colors.surface },
  hint: {
    marginTop: 6,
    fontSize: 12,
    lineHeight: 16,
    color: theme.colors.textMuted,
    textAlign: "center",
  },
  low: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    marginBottom: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: "rgba(232,168,124,0.12)",
  },
  lowText: { flex: 1, fontSize: 13, lineHeight: 18 },
  lowAction: { fontFamily: theme.font.bodyBold, fontSize: 13, color: theme.colors.accent },
});
