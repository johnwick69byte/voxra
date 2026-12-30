import { useCallback, useMemo, useState } from "react";
import { RefreshControl, SectionList, StyleSheet, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { callsAPI } from "../src/services/api";
import { AppText, CreatorRowSkeleton, EmptyState, ErrorState, IconButton, ScreenHeader } from "../src/components/ui";
import { CallRow } from "../src/components/CallRow";
import { CallSheet } from "../src/components/chat/CallSheet";
import { useOpenChat } from "../src/hooks/useOpenChat";
import { useStartCall, type CallType } from "../src/hooks/useStartCall";
import { useWalletBalance } from "../src/hooks/useWalletBalance";
import { creatorsAPI } from "../src/services/api";
import { useAuthStore } from "../src/store/authStore";
import { callDay, type CallRecord } from "../src/utils/callLog";
import { theme } from "../src/theme/tokens";

type CallAgain = { call: CallRecord; type: CallType; rate?: number; status?: string };

export default function CallHistory() {
  const user = useAuthStore((s) => s.user);
  const isFan = user?.user_type !== "creator";
  const router = useRouter();
  const balance = useWalletBalance(isFan);
  const { startCall } = useStartCall();
  const { openChat, busy: chatBusy } = useOpenChat();
  const [calls, setCalls] = useState<CallRecord[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [again, setAgain] = useState<CallAgain | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await callsAPI.history();
      setCalls(res.data.calls || []);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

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

  const sections = useMemo(() => {
    const out: { title: string; data: CallRecord[] }[] = [];
    for (const c of calls || []) {
      const title = callDay(c);
      if (out[out.length - 1]?.title === title) out[out.length - 1].data.push(c);
      else out.push({ title, data: [c] });
    }
    return out;
  }, [calls]);

  // The rate may have changed since that call, so look it up before confirming.
  const callAgain = async (call: CallRecord) => {
    const type: CallType = call.call_type === "VIDEO" ? "VIDEO" : "AUDIO";
    setAgain({ call, type });
    try {
      const { creator } = (await creatorsAPI.get(String(call.peer_id))).data;
      setAgain((now) =>
        now?.call.call_id === call.call_id
          ? {
              ...now,
              rate: type === "VIDEO" ? creator.video_rate_per_minute : creator.audio_rate_per_minute,
              status: creator.status,
            }
          : now
      );
    } catch {
      /* starting the call reports the real problem */
    }
  };

  return (
    <View style={styles.wrap}>
      <ScreenHeader title="Call history" />
      <SectionList
        sections={sections}
        keyExtractor={(c) => c.call_id}
        stickySectionHeadersEnabled={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pull} tintColor={theme.colors.brandLight} />}
        contentContainerStyle={{ paddingBottom: 120 }}
        renderSectionHeader={({ section }) => <AppText style={styles.day}>{section.title}</AppText>}
        ListEmptyComponent={
          calls ? (
            <EmptyState
              title="No calls yet"
              subtitle={isFan ? "Creators you call will show here." : "Calls from fans will show here."}
              actionLabel={isFan ? "Discover creators" : undefined}
              onAction={isFan ? () => router.navigate("/(tabs)/browse") : undefined}
            />
          ) : failed ? (
            <ErrorState message="Check your connection and try again." onRetry={load} />
          ) : (
            <View style={{ padding: 16 }}>
              <CreatorRowSkeleton />
              <CreatorRowSkeleton />
              <CreatorRowSkeleton />
            </View>
          )
        }
        renderItem={({ item }) => {
          const outgoing = item.caller_id === user?.user_id;
          const peer = item.peer_name || "Creator";
          return (
            <CallRow
              call={item}
              outgoing={outgoing}
              onPress={
                outgoing && item.peer_id
                  ? () => router.push({ pathname: "/creator/[id]", params: { id: String(item.peer_id) } })
                  : undefined
              }
              actions={
                outgoing && isFan && item.peer_id ? (
                  <>
                    <IconButton
                      icon="chatbubble-outline"
                      label={`Chat with ${peer}`}
                      size={42}
                      disabled={chatBusy}
                      onPress={() => openChat({ id: String(item.peer_id), name: peer, picture: item.peer_picture })}
                    />
                    <IconButton
                      icon={item.call_type === "VIDEO" ? "videocam" : "call"}
                      label={`Call ${peer} again`}
                      size={42}
                      color={theme.colors.brandLight}
                      onPress={() => callAgain(item)}
                    />
                  </>
                ) : null
              }
            />
          );
        }}
      />
      <CallSheet
        type={again?.type ?? null}
        name={again?.call.peer_name || "Creator"}
        picture={again?.call.peer_picture}
        rate={again?.rate}
        balance={balance}
        status={again?.status}
        onClose={() => setAgain(null)}
        onAddMoney={() => {
          setAgain(null);
          router.navigate("/(tabs)/wallet");
        }}
        onConfirm={(callType) => {
          const call = again?.call;
          setAgain(null);
          if (call?.peer_id) {
            startCall({ creatorId: call.peer_id, name: call.peer_name, picture: call.peer_picture, callType });
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: theme.colors.background },
  day: {
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 4,
    fontFamily: theme.font.bodySemi,
    fontSize: 14,
    color: theme.colors.textSecondary,
  },
});
