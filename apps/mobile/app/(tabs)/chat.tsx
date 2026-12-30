import { useCallback, useEffect, useState } from "react";
import { View, FlatList, StyleSheet, Pressable, RefreshControl } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { chatAPI } from "../../src/services/api";
import { useAuthStore } from "../../src/store/authStore";
import { useChatStore } from "../../src/store/chatStore";
import { socketService } from "../../src/services/socket";
import { AppText, Avatar, CreatorRowSkeleton, EmptyState, ErrorState } from "../../src/components/ui";
import { formatWhen } from "../../src/utils/chatTime";
import { theme } from "../../src/theme/tokens";

export default function ChatInboxScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  const isCreator = user?.user_type === "creator";
  const setUnread = useChatStore((s) => s.setUnread);
  const [items, setItems] = useState<any[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await chatAPI.conversations();
      setItems(res.data.conversations || []);
      setUnread(Number(res.data?.unread_total || 0));
      setLoaded(true);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [setUnread]);

  // The spinner is for a pull only. A new message updates the list quietly.
  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const openChat = (item: any) =>
    router.push({
      pathname: "/chat/[conversationId]",
      params: {
        conversationId: item.conversation_id,
        peerId: item.peer_id || "",
        peerName: item.peer_name || "",
        peerPicture: item.peer_picture || "",
      },
    });

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  useEffect(() => {
    const onMessage = () => {
      load();
    };
    socketService.on("chat_message", onMessage);
    socketService.on("connect", onMessage);
    return () => {
      socketService.off("chat_message", onMessage);
      socketService.off("connect", onMessage);
    };
  }, [load]);

  return (
    <View style={[styles.wrap, { paddingTop: insets.top + 12 }]}>
      <AppText style={styles.title}>Chat</AppText>
      <AppText variant="caption" style={styles.sub}>
        {isCreator ? "Replies are free" : "₹1 per message you send"}
      </AppText>
      <FlatList
        data={items}
        keyExtractor={(item) => item.conversation_id}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.colors.brandLight} />
        }
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          !loaded ? (
            failed ? (
              <ErrorState message="Check your connection and try again." onRetry={load} />
            ) : (
              <View style={{ paddingHorizontal: 16 }}>
                <CreatorRowSkeleton />
                <CreatorRowSkeleton />
                <CreatorRowSkeleton />
              </View>
            )
          ) : isCreator ? (
            <EmptyState
              title="No chats yet"
              subtitle="Fans who message you will show up here. Replies are free."
            />
          ) : (
            <EmptyState
              title="No chats yet"
              subtitle="Open a creator and start a chat. Each message you send costs ₹1."
              actionLabel="Discover creators"
              onAction={() => router.push("/(tabs)/browse")}
            />
          )
        }
        renderItem={({ item }) => {
          const unread = item.unread > 0;
          const mine = !!item.last_sender_id && item.last_sender_id === user?.user_id;
          return (
            <Pressable
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
              onPress={() => openChat(item)}
            >
              <Pressable
                disabled={isCreator || !item.peer_id}
                onPress={() =>
                  router.push({ pathname: "/creator/[id]", params: { id: item.peer_id } })
                }
                accessibilityRole="button"
                accessibilityLabel={`Open ${item.peer_name || "creator"}'s profile`}
              >
                <Avatar
                  uri={item.peer_picture}
                  name={item.peer_name}
                  size={54}
                  style={{ borderRadius: 27 }}
                />
              </Pressable>
              <View style={styles.rowBody}>
                <View style={styles.line}>
                  <AppText style={styles.name} numberOfLines={1}>
                    {item.peer_name || "Chat"}
                  </AppText>
                  <AppText style={[styles.when, unread && styles.whenUnread]}>
                    {item.last_message ? formatWhen(item.last_message_at) : ""}
                  </AppText>
                </View>
                <View style={[styles.line, { marginTop: 3 }]}>
                  <AppText style={[styles.preview, unread && styles.previewUnread]} numberOfLines={1}>
                    {item.last_message
                      ? `${mine ? "You: " : ""}${item.last_message}`
                      : "No messages yet"}
                  </AppText>
                  {unread ? (
                    <View style={styles.badge}>
                      <AppText style={styles.badgeText}>{item.unread > 99 ? "99+" : item.unread}</AppText>
                    </View>
                  ) : null}
                </View>
              </View>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: theme.colors.background },
  title: {
    fontFamily: theme.font.display,
    fontSize: 32,
    color: theme.colors.text,
    paddingHorizontal: 20,
    letterSpacing: -0.6,
  },
  sub: { paddingHorizontal: 20, marginTop: 4, marginBottom: 8 },
  list: { paddingTop: 4, paddingBottom: 40 },
  row: { flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingVertical: 11 },
  rowPressed: { backgroundColor: theme.colors.backgroundElevated },
  rowBody: { flex: 1, marginLeft: 14 },
  line: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { flex: 1, fontFamily: theme.font.bodyBold, fontSize: 16, lineHeight: 22 },
  when: { fontSize: 12, color: theme.colors.textMuted },
  whenUnread: { color: theme.colors.brandLight, fontFamily: theme.font.bodySemi },
  preview: { flex: 1, fontSize: 14, lineHeight: 20, color: theme.colors.textSecondary },
  previewUnread: { color: theme.colors.text, fontFamily: theme.font.bodySemi },
  badge: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 11,
    backgroundColor: theme.colors.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: theme.colors.onBrand, fontSize: 11, fontFamily: theme.font.bodyBold },
});
