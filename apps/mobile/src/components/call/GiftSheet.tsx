import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Toast from "react-native-toast-message";
import { AppText, Input, Sheet } from "../ui";
import { PrimaryButton } from "../PrimaryButton";
import { sendGift } from "../../services/callSession";
import { useCallStore } from "../../store/callStore";
import { successFeedback } from "../../utils/haptics";
import { rupees } from "../../utils/money";
import { theme } from "../../theme/tokens";

const GIFTS = [
  { amount: 10, icon: "🎁" },
  { amount: 25, icon: "🌹" },
  { amount: 50, icon: "⭐" },
  { amount: 100, icon: "💎" },
  { amount: 250, icon: "👑" },
];

export function GiftSheet({
  visible,
  onClose,
  onAddMoney,
}: {
  visible: boolean;
  onClose: () => void;
  onAddMoney: () => void;
}) {
  const balance = useCallStore((s) => s.balance);
  const [picked, setPicked] = useState<number | null>(null);
  const [custom, setCustom] = useState("");
  const [sending, setSending] = useState(false);

  const amount = picked ?? (parseInt(custom, 10) || 0);
  const short = amount > balance;

  const submit = async () => {
    if (short) {
      onClose();
      onAddMoney();
      return;
    }
    setSending(true);
    try {
      await sendGift(amount);
      successFeedback();
      setPicked(null);
      setCustom("");
      onClose();
    } catch (e: any) {
      if (e?.response?.status === 402) {
        onClose();
        onAddMoney();
      } else {
        // A toast would be hidden behind the open sheet.
        onClose();
        Toast.show({
          type: "error",
          text1: "Gift not sent",
          text2: e?.response?.data?.detail || "Please try again.",
        });
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Send a gift"
      subtitle={`${rupees(balance)} in your wallet`}
    >
      <View style={styles.grid}>
        {GIFTS.map((g) => (
          <Pressable
            key={g.amount}
            onPress={() => {
              setPicked(g.amount);
              setCustom("");
            }}
            style={[styles.gift, picked === g.amount && styles.giftOn]}
            accessibilityRole="button"
            accessibilityLabel={`Gift ${rupees(g.amount)}`}
            accessibilityState={{ selected: picked === g.amount }}
          >
            <AppText style={styles.icon}>{g.icon}</AppText>
            <AppText style={styles.amount}>{rupees(g.amount)}</AppText>
          </Pressable>
        ))}
      </View>
      <Input
        label="Other amount"
        placeholder="₹"
        keyboardType="number-pad"
        value={custom}
        onChangeText={(t) => {
          setCustom(t.replace(/\D/g, "").slice(0, 6));
          setPicked(null);
        }}
      />
      <PrimaryButton
        label={!amount ? "Choose an amount" : short ? "Add money to send this" : `Send ${rupees(amount)}`}
        onPress={submit}
        loading={sending}
        disabled={!amount}
        style={{ marginTop: 18 }}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", gap: 8, marginTop: 18, marginBottom: 6 },
  gift: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 12,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  giftOn: { borderColor: theme.colors.brandLight, backgroundColor: "rgba(45,212,191,0.14)" },
  icon: { fontSize: 24, lineHeight: 32 },
  amount: { fontSize: 14, fontFamily: theme.font.bodyBold },
});
