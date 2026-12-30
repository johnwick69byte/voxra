import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { chatAPI, creatorsAPI } from "../../src/services/api";
import { useAuthStore } from "../../src/store/authStore";
import { useChatStore } from "../../src/store/chatStore";
import { useChatThread, useChatThreadStore } from "../../src/store/chatThreadStore";
import { socketService } from "../../src/services/socket";
import { isChatThreadOpen, setOpenChatThread } from "../../src/services/activeChat";
import { CallType, useStartCall } from "../../src/hooks/useStartCall";
import { AppText, Avatar, ErrorState } from "../../src/components/ui";
import { CallSheet } from "../../src/components/chat/CallSheet";
import { ChatHeader } from "../../src/components/chat/ChatHeader";
import { Composer } from "../../src/components/chat/Composer";
import {
  BubbleRow,
  DayLabel,
  DayRow,
  MessageBubble,
} from "../../src/components/chat/MessageBubble";
import { formatClock, formatDay, parseServerTime } from "../../src/utils/chatTime";
import { theme } from "../../src/theme/tokens";

const RUN_GAP_MS = 5 * 60 * 1000;

type Peer = {
  id?: string;
  name?: string;
  picture?: string | null;
  status?: string | null;
  audioRate?: number | null;
  videoRate?: number | null;
};

function useKeyboardVisible() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const ios = Platform.OS === "ios";
    const show = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", () => setVisible(true));
    const hide = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () => setVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return visible;
}

export default function ChatThreadScreen() {
  const params = useLocalSearchParams<{
    conversationId: string;
    peerId?: string;
    peerName?: string;
    peerPicture?: string;
  }>();
  const id = String(params.conversationId || "");
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const keyboardVisible = useKeyboardVisible();
  const userId = useAuthStore((s) => s.user?.user_id);
  const isCreatorAccount = useAuthStore((s) => s.user?.user_type === "creator");
  const refreshUnread = useChatStore((s) => s.refresh);
  const thread = useChatThread(id);
  const { load, loadOlder, receive, setDraft, send, retry, discard } = useChatThreadStore.getState();
  const { startCall, busy: callBusy } = useStartCall();

  const listRef = useRef<FlatList>(null);
  const inputRef = useRef<TextInput>(null);
  const atBottom = useRef(true);
  const [error, setError] = useState<string | null>(null);
  const [showLatest, setShowLatest] = useState(false);
  const [callType, setCallType] = useState<CallType | null>(null);
  const [peer, setPeer] = useState<Peer>({
    id: params.peerId,
    name: params.peerName,
    picture: params.peerPicture,
  });

  const isFan = thread.loaded ? thread.role === "fan" : !isCreatorAccount;
  const peerId = thread.peerId || peer.id;
  const peerName = peer.name || "Chat";

  const refresh = useCallback(async () => {
    if (!id) return;
    try {
      await load(id);
      setError(null);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Check your connection and try again.");
      return;
    }
    refreshUnread();

    // The header is a detail: a failure here must not hide the messages.
    const loaded = useChatThreadStore.getState().threads[id];
    try {
      if (loaded?.role === "fan" && loaded.peerId) {
        const { data } = await creatorsAPI.get(loaded.peerId);
        const c = data.creator;
        setPeer({
          id: loaded.peerId,
          name: c.name || "Creator",
          picture: c.picture,
          status: c.status,
          audioRate: c.audio_rate_per_minute,
          videoRate: c.video_rate_per_minute,
        });
      } else {
        const { data } = await chatAPI.conversations();
        const row = (data.conversations || []).find((r: any) => r.conversation_id === id);
        if (row) setPeer({ id: row.peer_id, name: row.peer_name, picture: row.peer_picture });
      }
    } catch {
      /* keep what we have */
    }
  }, [id, load, refreshUnread]);

  useFocusEffect(
    useCallback(() => {
      setOpenChatThread(id || null);
      refresh();
      return () => setOpenChatThread(null);
    }, [id, refresh])
  );

  useEffect(() => {
    const onMessage = (payload: any) => {
      if (!payload || payload.conversation_id !== id) return;
      receive(payload);
      if (!atBottom.current) setShowLatest(true);
      // Only what the person can see counts as read. Coming back to the chat
      // reloads it, and that marks the rest.
      if (isChatThreadOpen(id) && AppState.currentState === "active") {
        chatAPI.markRead(id).then(() => refreshUnread()).catch(() => {});
      }
    };
    const onStatus = (payload: any) => {
      setPeer((p) => (payload?.user_id && payload.user_id === p.id ? { ...p, status: payload.status } : p));
    };
    // Messages sent while the connection was down are not replayed.
    const catchUp = () => {
      if (isChatThreadOpen(id)) refresh();
    };
    socketService.on("chat_message", onMessage);
    socketService.on("creator_status", onStatus);
    socketService.on("connect", catchUp);
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") catchUp();
    });
    return () => {
      socketService.off("chat_message", onMessage);
      socketService.off("creator_status", onStatus);
      socketService.off("connect", catchUp);
      appState.remove();
    };
  }, [id, receive, refresh, refreshUnread]);

  // Newest first, because the list is inverted.
  const rows = useMemo(() => {
    const items = [
      ...thread.messages.map((m) => ({
        key: m.client_message_id || m.message_id,
        text: m.text,
        mine: m.sender_id === userId,
        date: parseServerTime(m.created_at),
        state: "sent" as const,
      })),
      ...thread.outbox.map((m) => ({
        key: m.clientId,
        text: m.text,
        mine: true,
        date: parseServerTime(m.createdAt),
        state: m.status,
        clientId: m.clientId,
        error: m.error,
        rejected: m.rejected,
      })),
    ];
    const out: (BubbleRow | DayRow)[] = [];
    items.forEach((item, i) => {
      const prev = items[i - 1];
      const next = items[i + 1];
      const day = item.date ? formatDay(item.date) : "";
      const sameRun = (a?: (typeof items)[number], b?: (typeof items)[number]) =>
        !!a?.date &&
        !!b?.date &&
        a.mine === b.mine &&
        a.date.toDateString() === b.date.toDateString() &&
        Math.abs(b.date.getTime() - a.date.getTime()) < RUN_GAP_MS;
      if (item.date && item.date.toDateString() !== prev?.date?.toDateString()) {
        out.push({ kind: "day", key: `day_${item.date.toDateString()}_${item.key}`, label: day });
      }
      const { date, ...rest } = item;
      out.push({
        kind: "message",
        ...rest,
        clock: formatClock(date),
        first: !sameRun(prev, item),
        last: !sameRun(item, next),
      });
    });
    return out.reverse();
  }, [thread.messages, thread.outbox, userId]);

  const waiting = thread.outbox.filter((m) => m.status === "sending").length;
  const { balance, price, draft } = thread;
  // Money for messages still on their way is already spoken for.
  const canAfford = !isFan || (balance != null && balance - waiting * price >= price);
  const canSend = thread.loaded && !!draft.trim() && canAfford;

  const toLatest = useCallback((animated = true) => {
    setShowLatest(false);
    listRef.current?.scrollToOffset({ offset: 0, animated });
  }, []);

  const onSend = () => {
    if (!canSend) return;
    send(id, draft.trim());
    setDraft(id, "");
    toLatest();
  };

  const onRetry = useCallback((clientId: string) => retry(id, clientId), [id, retry]);
  const onDiscard = useCallback((clientId: string) => discard(id, clientId), [id, discard]);
  const onEdit = useCallback(
    (clientId: string) => {
      const t = useChatThreadStore.getState().threads[id];
      const item = t?.outbox.find((m) => m.clientId === clientId);
      if (!item) return;
      discard(id, clientId);
      setDraft(id, [item.text, t.draft].filter(Boolean).join("\n"));
      inputRef.current?.focus();
    },
    [id, discard, setDraft]
  );

  const openWallet = () => {
    setCallType(null);
    router.push("/(tabs)/wallet");
  };

  const openProfile =
    isFan && peerId
      ? () => router.push({ pathname: "/creator/[id]", params: { id: peerId, fromChat: id } })
      : undefined;

  const renderItem = useCallback(
    ({ item }: { item: BubbleRow | DayRow }) =>
      item.kind === "day" ? (
        <DayLabel label={item.label} />
      ) : (
        <MessageBubble row={item} onRetry={onRetry} onEdit={onEdit} onDiscard={onDiscard} />
      ),
    [onRetry, onEdit, onDiscard]
  );

  return (
    // Android draws edge to edge and no longer shrinks the window for the
    // keyboard, so both platforms need the padding.
    <KeyboardAvoidingView style={styles.wrap} behavior="padding">
      <ChatHeader
        name={peerName}
        picture={peer.picture}
        status={isFan ? peer.status : null}
        onOpenProfile={openProfile}
        onCall={
          isFan && peerId
            ? (type) => {
                Keyboard.dismiss();
                setCallType(type);
              }
            : undefined
        }
        callBusy={callBusy}
        callDisabled={peer.status === "DND" || peer.status === "BUSY"}
      />

      <View style={styles.body}>
        {!thread.loaded && error ? (
          <ErrorState message={error} onRetry={refresh} />
        ) : !thread.loaded ? (
          <ActivityIndicator color={theme.colors.brandLight} style={{ marginTop: 32 }} />
        ) : rows.length === 0 ? (
          <Pressable style={styles.empty} onPress={Keyboard.dismiss} accessible={false}>
            <Avatar uri={peer.picture} name={peerName} size={88} style={{ borderRadius: 44 }} />
            <AppText style={styles.emptyTitle}>
              {isFan ? `Say hello to ${peerName}` : "No messages yet"}
            </AppText>
            {isFan ? (
              <AppText variant="caption" style={styles.emptyText}>
                Each message you send costs ₹{price}. Their replies are free.
              </AppText>
            ) : null}
          </Pressable>
        ) : (
          <FlatList
            ref={listRef}
            data={rows}
            inverted
            keyExtractor={(row) => row.key}
            renderItem={renderItem}
            contentContainerStyle={styles.list}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            // Stay put when a message arrives while reading older ones.
            maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 80 }}
            onScroll={(e) => {
              atBottom.current = e.nativeEvent.contentOffset.y < 80;
              if (atBottom.current) setShowLatest(false);
            }}
            scrollEventThrottle={64}
            onEndReached={() => loadOlder(id)}
            onEndReachedThreshold={0.4}
            ListFooterComponent={
              thread.nextBefore ? (
                <ActivityIndicator color={theme.colors.textMuted} style={{ marginVertical: 16 }} />
              ) : null
            }
          />
        )}
        {showLatest ? (
          <Pressable style={styles.latest} onPress={() => toLatest()} accessibilityRole="button">
            <Ionicons name="arrow-down" size={16} color={theme.colors.onBrand} />
            <AppText style={styles.latestText}>New message</AppText>
          </Pressable>
        ) : null}
      </View>

      <Composer
        ref={inputRef}
        value={draft}
        onChange={(text) => setDraft(id, text)}
        onSend={onSend}
        canSend={canSend}
        hint={isFan && balance != null ? `₹${price} per message · ₹${Math.floor(balance)} in wallet` : null}
        lowBalance={isFan && balance != null && waiting === 0 && balance < price}
        onAddMoney={openWallet}
        bottomInset={keyboardVisible ? 0 : insets.bottom}
      />

      <CallSheet
        type={callType}
        name={peerName}
        picture={peer.picture}
        rate={callType === "VIDEO" ? peer.videoRate : peer.audioRate}
        balance={balance}
        status={peer.status}
        onClose={() => setCallType(null)}
        onConfirm={(type) => {
          setCallType(null);
          if (peerId) startCall({ creatorId: peerId, name: peerName, picture: peer.picture || undefined, callType: type });
        }}
        onAddMoney={openWallet}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: theme.colors.background },
  body: { flex: 1 },
  list: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 12 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32 },
  emptyTitle: {
    marginTop: 18,
    fontFamily: theme.font.displayMedium,
    fontSize: 21,
    lineHeight: 28,
    textAlign: "center",
  },
  emptyText: { marginTop: 6, textAlign: "center", lineHeight: 20 },
  latest: {
    position: "absolute",
    bottom: 10,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    height: 36,
    borderRadius: 18,
    backgroundColor: theme.colors.brand,
  },
  latestText: { fontFamily: theme.font.bodySemi, fontSize: 13, color: theme.colors.onBrand },
});
