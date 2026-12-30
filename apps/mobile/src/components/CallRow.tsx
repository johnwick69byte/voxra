import { StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { AppText, Avatar, ListRow } from "./ui";
import { callClock, describeCall, type CallRecord } from "../utils/callLog";
import { rupees } from "../utils/money";
import { theme } from "../theme/tokens";

const MISSED = "#F87171";

/** One call in a list: who, what happened, when, and the money. */
export function CallRow({
  call,
  outgoing,
  onPress,
  actions,
}: {
  call: CallRecord;
  outgoing: boolean;
  onPress?: () => void;
  actions?: React.ReactNode;
}) {
  const { icon, connected, missed, text } = describeCall(call, outgoing);
  const name = call.peer_name || (outgoing ? "Creator" : "Fan");
  const money = outgoing ? call.total_amount : call.model_earnings;
  return (
    <ListRow
      left={
        <View>
          <Avatar uri={call.peer_picture} name={name} size={52} style={{ borderRadius: 26 }} />
          <View style={styles.type}>
            <Ionicons name={icon} size={12} color={missed ? MISSED : theme.colors.brandLight} />
          </View>
        </View>
      }
      title={name}
      titleColor={missed ? MISSED : undefined}
      subtitle={`${text} · ${callClock(call)}`}
      onPress={onPress}
      right={
        <View style={styles.right}>
          {connected && money ? (
            <AppText style={[styles.money, !outgoing && { color: theme.colors.brandLight }]}>
              {outgoing ? "" : "+"}
              {rupees(money)}
            </AppText>
          ) : null}
          {actions}
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  type: {
    position: "absolute",
    right: -3,
    bottom: -3,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.background,
  },
  right: { flexDirection: "row", alignItems: "center", gap: 10 },
  money: { fontFamily: theme.font.bodySemi, fontSize: 14, color: theme.colors.textSecondary },
});
