import { useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { appAPI } from "../src/services/api";
import { notificationTarget } from "../src/services/notificationTarget";
import { useNotificationsStore } from "../src/store/notificationsStore";
import { AppText, CreatorRowSkeleton, EmptyState, ErrorState, ScreenHeader } from "../src/components/ui";
import { formatWhenFull } from "../src/utils/chatTime";
import { theme } from "../src/theme/tokens";

export default function NotificationsScreen() {
  const router = useRouter();
  const [items, setItems] = useState<any[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const setUnread = useNotificationsStore((s) => s.setUnread);
  const refreshCount = useNotificationsStore((s) => s.refresh);

  const load = useCallback(async () => {
    try {
      const res = await appAPI.notifications();
      setItems(res.data.notifications || []);
      setFailed(false);
    } catch {
      setFailed(true);
      return;
    }
    // Only what was actually shown counts as read.
    await appAPI.markNotificationsRead().catch(() => {});
    setUnread(0);
  }, [setUnread]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const pull = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const remove = async (id: string) => {
    setItems((prev) => (prev || []).filter((n) => n.notification_id !== id));
    await appAPI.deleteNotification(id).catch(() => {});
    refreshCount();
  };

  return (
    <View style={styles.wrap}>
      <ScreenHeader title="Notifications" />
      <FlatList
        data={items || []}
        keyExtractor={(item, i) => String(item.notification_id || i)}
        contentContainerStyle={{ paddingVertical: 6, paddingBottom: 120 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pull} tintColor={theme.colors.brandLight} />}
        ListEmptyComponent={
          items ? (
            <EmptyState title="Nothing new" subtitle="Creators coming online, approvals and payouts show here." />
          ) : failed ? (
            <ErrorState message="Check your connection and try again." onRetry={load} />
          ) : (
            <View style={{ padding: 16 }}>
              <CreatorRowSkeleton />
              <CreatorRowSkeleton />
            </View>
          )
        }
        renderItem={({ item }) => {
          const target = notificationTarget({ ...(item.data || {}), type: item.type });
          return (
            <Pressable
              disabled={!target}
              onPress={() => target && router.push(target as never)}
              accessibilityRole={target ? "button" : undefined}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: theme.colors.backgroundElevated }]}
            >
              <View style={[styles.dot, item.read && { opacity: 0 }]} />
              <View style={{ flex: 1 }}>
                <AppText style={styles.title}>{item.title}</AppText>
                <AppText style={styles.text}>{item.body}</AppText>
                <AppText style={styles.when}>{formatWhenFull(item.created_at)}</AppText>
              </View>
              {target ? <Ionicons name="chevron-forward" size={18} color={theme.colors.textMuted} /> : null}
              <Pressable
                onPress={() => remove(item.notification_id)}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel={`Delete notification: ${item.title}`}
              >
                <Ionicons name="close" size={20} color={theme.colors.textMuted} />
              </Pressable>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: theme.colors.background },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14, paddingRight: 20, paddingLeft: 14 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.colors.brandLight },
  title: { fontFamily: theme.font.bodySemi, fontSize: 15, lineHeight: 21 },
  text: { marginTop: 2, fontSize: 14, lineHeight: 20, color: theme.colors.textSecondary },
  when: { marginTop: 4, fontSize: 12, lineHeight: 17, color: theme.colors.textMuted },
});
