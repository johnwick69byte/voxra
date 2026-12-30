import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText, Avatar } from "../ui";
import type { CallType } from "../../hooks/useStartCall";
import { theme } from "../../theme/tokens";

const STATUS: Record<string, { label: string; color: string }> = {
  ACTIVE: { label: "Online", color: theme.colors.online },
  ONLINE: { label: "Online", color: theme.colors.online },
  BUSY: { label: "On another call", color: theme.colors.busy },
  DND: { label: "Do not disturb", color: theme.colors.dnd },
  OFFLINE: { label: "Offline", color: theme.colors.offline },
};

export function ChatHeader({
  name,
  picture,
  status,
  onOpenProfile,
  onCall,
  callBusy,
  callDisabled,
}: {
  name: string;
  picture?: string | null;
  status?: string | null;
  onOpenProfile?: () => void;
  onCall?: (type: CallType) => void;
  callBusy?: boolean;
  callDisabled?: boolean;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const state = status ? STATUS[status] : undefined;

  return (
    <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
      <Pressable
        onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/chat"))}
        style={styles.icon}
        accessibilityRole="button"
        accessibilityLabel="Back"
      >
        <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
      </Pressable>

      <Pressable
        style={({ pressed }) => [styles.peer, pressed && styles.pressed]}
        onPress={onOpenProfile}
        disabled={!onOpenProfile}
        accessibilityRole={onOpenProfile ? "button" : undefined}
        accessibilityLabel={onOpenProfile ? `Open ${name}'s profile` : name}
      >
        <View>
          <Avatar uri={picture} name={name} size={42} style={styles.avatar} />
          {state ? <View style={[styles.dot, { backgroundColor: state.color }]} /> : null}
        </View>
        <View style={styles.names}>
          <AppText style={styles.name} numberOfLines={1}>
            {name}
          </AppText>
          {state ? (
            <AppText style={styles.status} numberOfLines={1}>
              {state.label}
            </AppText>
          ) : null}
        </View>
      </Pressable>

      {onCall ? (
        callBusy ? (
          <View style={styles.busy}>
            <ActivityIndicator color={theme.colors.brandLight} />
          </View>
        ) : (
          <>
            <Pressable
              style={({ pressed }) => [styles.icon, callDisabled && styles.off, pressed && styles.pressed]}
              onPress={() => onCall("AUDIO")}
              accessibilityRole="button"
              accessibilityLabel={`Audio call ${name}`}
            >
              <Ionicons name="call" size={21} color={theme.colors.brandLight} />
            </Pressable>
            <Pressable
              style={({ pressed }) => [styles.icon, callDisabled && styles.off, pressed && styles.pressed]}
              onPress={() => onCall("VIDEO")}
              accessibilityRole="button"
              accessibilityLabel={`Video call ${name}`}
            >
              <Ionicons name="videocam" size={23} color={theme.colors.brandLight} />
            </Pressable>
          </>
        )
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // The outline keeps the placeholder visible on a surface of its own colour.
  avatar: { borderRadius: 21, borderWidth: 1, borderColor: "rgba(255,255,255,0.14)" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 6,
    paddingBottom: 10,
    backgroundColor: theme.colors.backgroundElevated,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  off: { opacity: 0.4 },
  pressed: { opacity: 0.6 },
  busy: { width: 88, alignItems: "center" },
  peer: { flex: 1, flexDirection: "row", alignItems: "center", minHeight: 44 },
  names: { flex: 1, marginLeft: 11, marginRight: 6 },
  name: { fontFamily: theme.font.bodyBold, fontSize: 17, lineHeight: 22 },
  status: { fontSize: 12.5, lineHeight: 17, color: theme.colors.textSecondary },
  dot: {
    position: "absolute",
    right: 0,
    bottom: 0,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: theme.colors.backgroundElevated,
  },
});
