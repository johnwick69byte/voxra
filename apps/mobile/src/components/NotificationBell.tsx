import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { AppText, IconButton } from "./ui";
import { useNotificationsStore } from "../store/notificationsStore";
import { theme } from "../theme/tokens";

export function NotificationBell() {
  const router = useRouter();
  const unread = useNotificationsStore((s) => s.unread);
  return (
    <View>
      <IconButton
        icon="notifications-outline"
        label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        onPress={() => router.push("/notifications")}
      />
      {unread > 0 ? (
        <View style={styles.badge} pointerEvents="none">
          <AppText style={styles.text}>{unread > 9 ? "9+" : unread}</AppText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    position: "absolute",
    top: -2,
    right: -2,
    minWidth: 19,
    height: 19,
    paddingHorizontal: 4,
    borderRadius: 10,
    backgroundColor: theme.colors.error,
    alignItems: "center",
    justifyContent: "center",
  },
  text: { color: "#fff", fontSize: 10, lineHeight: 14, fontFamily: theme.font.bodyBold },
});
