import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { AppText, ErrorState, ListRow, Skeleton } from "../ui";
import { CallRow } from "../CallRow";
import { HelpButton } from "../HelpButton";
import { NotificationBell } from "../NotificationBell";
import { authAPI, callsAPI, creatorsAPI, earningsAPI, walletAPI } from "../../services/api";
import { useAuthStore } from "../../store/authStore";
import type { CallRecord } from "../../utils/callLog";
import { rupees } from "../../utils/money";
import { tapFeedback } from "../../utils/haptics";
import { theme } from "../../theme/tokens";

type Today = { earnings: number; calls_taken: number; calls_missed: number };

/** A creator's first screen: today's money and calls, and whether fans can ring. */
export function CreatorHome() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  const [today, setToday] = useState<Today | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [dnd, setDnd] = useState(false);
  const [dndBusy, setDndBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pulling, setPulling] = useState(false);

  const load = useCallback(async () => {
    // Each part stands alone, so one slow or failed answer does not blank the rest.
    const [t, w, h, me] = await Promise.allSettled([
      earningsAPI.today(),
      walletAPI.balance(),
      callsAPI.history(),
      authAPI.me(),
    ]);
    if (t.status === "fulfilled") setToday(t.value.data);
    if (w.status === "fulfilled") setBalance(Number(w.value.data?.earnings_balance || 0));
    if (h.status === "fulfilled") setCalls((h.value.data?.calls || []).slice(0, 5));
    if (me.status === "fulfilled") {
      const profile = me.value.data?.creator_profile;
      setDnd(!!profile?.is_dnd);
      setBlocked(!profile?.is_approved);
    }
    setFailed(t.status === "rejected");
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const pull = async () => {
    setPulling(true);
    await load();
    setPulling(false);
  };

  const setAvailable = async (available: boolean) => {
    if (dndBusy || available === !dnd) return;
    tapFeedback();
    setDndBusy(true);
    try {
      const res = await creatorsAPI.toggleDnd();
      setDnd(typeof res.data?.is_dnd === "boolean" ? res.data.is_dnd : !dnd);
    } catch (e: any) {
      Toast.show({
        type: "error",
        text1: "Could not update availability",
        text2: e?.response?.data?.detail || "Please try again.",
      });
    } finally {
      setDndBusy(false);
    }
  };

  const first = (user?.name || "").trim().split(/\s+/)[0];

  return (
    <ScrollView
      style={styles.wrap}
      contentContainerStyle={{ paddingTop: insets.top + 10, paddingBottom: 120 }}
      showsVerticalScrollIndicator={false}
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} tintColor={theme.colors.brandLight} />}
    >
      <View style={styles.top}>
        <AppText style={styles.title} numberOfLines={1}>
          {first ? `Hi, ${first}` : "Home"}
        </AppText>
        <HelpButton />
        <NotificationBell />
      </View>

      {blocked ? (
        <Pressable
          style={styles.review}
          onPress={() => router.push("/pending-approval")}
          accessibilityRole="button"
        >
          <Ionicons name="time-outline" size={20} color={theme.colors.accent} />
          <AppText style={styles.reviewText}>
            Your verification is under review. Calls start once you are approved.
          </AppText>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.textMuted} />
        </Pressable>
      ) : null}

      <View style={styles.today}>
        {failed && !today ? (
          <ErrorState message="Could not load today's numbers." onRetry={load} />
        ) : (
          <>
            <AppText style={styles.todayLabel}>Earned today</AppText>
            {today ? (
              <AppText style={styles.earned} adjustsFontSizeToFit numberOfLines={1}>
                {rupees(today.earnings)}
              </AppText>
            ) : (
              <Skeleton height={48} width={170} style={{ marginVertical: 8 }} />
            )}
            <View style={styles.counts}>
              <Count n={today?.calls_taken} label="calls taken" />
              <Count n={today?.calls_missed} label="missed" bad />
            </View>
          </>
        )}
        <Pressable
          style={({ pressed }) => [styles.available, pressed && { opacity: 0.7 }]}
          onPress={() => router.push("/withdraw")}
          accessibilityRole="button"
        >
          <AppText style={styles.availableText}>
            {balance == null ? "Your earnings" : `${rupees(balance)} ready to withdraw`}
          </AppText>
          <Ionicons name="chevron-forward" size={18} color="#fff" />
        </Pressable>
      </View>

      <View style={styles.toggle}>
        <Option
          label="Available"
          icon="call"
          on={!dnd}
          color={theme.colors.online}
          busy={dndBusy}
          onPress={() => setAvailable(true)}
        />
        <Option
          label="Not taking calls"
          icon="moon"
          on={dnd}
          color="#F87171"
          busy={dndBusy}
          onPress={() => setAvailable(false)}
        />
      </View>

      <View style={styles.sectionHead}>
        <AppText style={styles.section}>Recent calls</AppText>
        {calls.length ? (
          <Pressable onPress={() => router.push("/call-history")} hitSlop={12} accessibilityRole="button">
            <AppText style={styles.link}>See all</AppText>
          </Pressable>
        ) : null}
      </View>
      {calls.length ? (
        calls.map((c) => <CallRow key={c.call_id} call={c} outgoing={c.caller_id === user?.user_id} />)
      ) : (
        <AppText style={styles.empty}>Calls from fans will show here.</AppText>
      )}

      <View style={{ height: 12 }} />
      <ListRow
        left={<Ionicons name="compass-outline" size={24} color={theme.colors.brandLight} />}
        title="See other creators"
        onPress={() => router.push("/discover")}
        right={<Ionicons name="chevron-forward" size={18} color={theme.colors.textMuted} />}
      />
    </ScrollView>
  );
}

function Count({ n, label, bad }: { n?: number; label: string; bad?: boolean }) {
  return (
    <View style={styles.count}>
      <AppText style={[styles.countN, bad && n ? { color: "#FCA5A5" } : null]}>{n ?? "–"}</AppText>
      <AppText style={styles.countLabel}>{label}</AppText>
    </View>
  );
}

function Option({
  label,
  icon,
  on,
  color,
  busy,
  onPress,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  on: boolean;
  color: string;
  busy: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityState={{ selected: on, disabled: busy }}
      style={[styles.option, on && styles.optionOn]}
    >
      {busy && on ? (
        <ActivityIndicator size="small" color={color} />
      ) : (
        <Ionicons name={icon} size={17} color={on ? color : theme.colors.textMuted} />
      )}
      <AppText style={[styles.optionText, on && { color: theme.colors.text }]}>{label}</AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: theme.colors.background },
  top: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 20, marginBottom: 14 },
  title: { flex: 1, fontFamily: theme.font.display, fontSize: 28, lineHeight: 38, letterSpacing: -0.6 },
  review: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 12,
    padding: 14,
    borderRadius: theme.radius.md,
    backgroundColor: "rgba(232,168,124,0.12)",
  },
  reviewText: { flex: 1, fontSize: 14, lineHeight: 20 },
  today: {
    marginHorizontal: 16,
    borderRadius: theme.radius.xl,
    backgroundColor: theme.colors.brandDark,
    overflow: "hidden",
  },
  todayLabel: { marginTop: 20, marginHorizontal: 22, fontSize: 15, color: "rgba(243,239,232,0.8)" },
  earned: {
    marginHorizontal: 22,
    fontFamily: theme.font.display,
    fontSize: 46,
    lineHeight: 60,
    letterSpacing: -1,
  },
  counts: { flexDirection: "row", gap: 28, marginHorizontal: 22, marginTop: 4, marginBottom: 18 },
  count: { flexDirection: "row", alignItems: "baseline", gap: 6 },
  countN: { fontFamily: theme.font.bodyBold, fontSize: 20, lineHeight: 26 },
  countLabel: { fontSize: 14, color: "rgba(243,239,232,0.8)" },
  available: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 50,
    paddingHorizontal: 22,
    backgroundColor: "rgba(0,0,0,0.2)",
  },
  availableText: { fontFamily: theme.font.bodySemi, fontSize: 15, color: "#fff" },
  toggle: {
    flexDirection: "row",
    gap: 4,
    margin: 16,
    padding: 4,
    borderRadius: 28,
    backgroundColor: theme.colors.backgroundElevated,
  },
  option: {
    flex: 1,
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 24,
  },
  optionOn: { backgroundColor: "#24332F" },
  optionText: { fontFamily: theme.font.bodySemi, fontSize: 14, color: theme.colors.textMuted },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    marginTop: 6,
    marginBottom: 4,
  },
  section: { fontFamily: theme.font.bodyBold, fontSize: 17, lineHeight: 24 },
  link: { fontFamily: theme.font.bodySemi, fontSize: 14, color: theme.colors.brandLight },
  empty: { paddingHorizontal: 20, paddingVertical: 14, color: theme.colors.textSecondary },
});
