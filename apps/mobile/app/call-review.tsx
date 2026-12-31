import { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { callsAPI, creatorsAPI } from "../src/services/api";
import { PrimaryButton } from "../src/components/PrimaryButton";
import { AppText, Avatar, Input, KeyboardScreen, ListRow, Sheet } from "../src/components/ui";
import { tapFeedback } from "../src/utils/haptics";
import { clock, rupees } from "../src/utils/money";
import { theme } from "../src/theme/tokens";

const REASONS = [
  { id: "harassment", label: "Harassment" },
  { id: "spam", label: "Spam or scam" },
  { id: "inappropriate", label: "Inappropriate content" },
];

/** After a call: the summary for both people, and a rating from the fan. */
export default function CallReview() {
  const params = useLocalSearchParams<{
    callId: string;
    peerName?: string;
    peerId?: string;
    peerPicture?: string;
    role?: string;
    seconds?: string;
    amount?: string;
    gifts?: string;
  }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);
  const [reporting, setReporting] = useState(false);

  const isFan = params.role !== "receiver";
  const name = params.peerName || (isFan ? "Creator" : "Fan");
  const amount = Number(params.amount) || 0;
  const gifts = Number(params.gifts) || 0;

  const done = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)/browse");
  };

  const submit = async () => {
    setSending(true);
    try {
      await callsAPI.review(String(params.callId), rating, comment.trim() || undefined);
      Toast.show({ type: "success", text1: "Thanks for rating" });
      done();
    } catch (e: any) {
      Toast.show({
        type: "error",
        text1: "Rating not saved",
        text2: e?.response?.data?.detail || "Check your connection and try again.",
      });
    } finally {
      setSending(false);
    }
  };

  const report = async (reason: string) => {
    setReporting(false);
    try {
      await callsAPI.report(String(params.callId), reason);
      Toast.show({ type: "success", text1: "Report sent" });
    } catch {
      Toast.show({ type: "error", text1: "Could not send the report" });
    }
  };

  const block = () => {
    Alert.alert(`Block ${name}?`, "You won't be able to call or message each other.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Block",
        style: "destructive",
        onPress: async () => {
          try {
            await creatorsAPI.block(String(params.peerId));
            Toast.show({ type: "success", text1: `${name} is blocked` });
            done();
          } catch {
            Toast.show({ type: "error", text1: "Could not block" });
          }
        },
      },
    ]);
  };

  return (
    <KeyboardScreen>
      <ScrollView
        contentContainerStyle={[styles.wrap, { paddingTop: insets.top + 32, paddingBottom: insets.bottom + 20 }]}
        keyboardShouldPersistTaps="handled"
      >
        <Avatar uri={params.peerPicture} name={name} size={92} style={styles.avatar} />
        <AppText style={styles.title}>{isFan ? `How was your call with ${name}?` : `Call with ${name}`}</AppText>

        <View style={styles.facts}>
          <Fact label="Time" value={clock(Number(params.seconds) || 0)} />
          <Fact
            label={isFan ? "Spent" : "Earned"}
            value={rupees(isFan ? amount : amount + gifts)}
            highlight={!isFan}
          />
          {!isFan && gifts > 0 ? <Fact label="From gifts" value={rupees(gifts)} /> : null}
        </View>

        {isFan ? (
          <>
            <View style={styles.stars}>
              {[1, 2, 3, 4, 5].map((n) => (
                <Pressable
                  key={n}
                  onPress={() => {
                    tapFeedback();
                    setRating(n);
                  }}
                  style={styles.star}
                  accessibilityRole="button"
                  accessibilityLabel={`${n} ${n === 1 ? "star" : "stars"}`}
                  accessibilityState={{ selected: rating === n }}
                >
                  <Ionicons
                    name={n <= rating ? "star" : "star-outline"}
                    size={40}
                    color={n <= rating ? theme.colors.accent : theme.colors.textMuted}
                  />
                </Pressable>
              ))}
            </View>
            {rating ? (
              <View style={{ alignSelf: "stretch" }}>
                <Input
                  label="Add a comment (optional)"
                  value={comment}
                  onChangeText={setComment}
                  multiline
                  maxLength={500}
                  style={styles.comment}
                />
              </View>
            ) : null}
          </>
        ) : null}

        <View style={{ flexGrow: 1, minHeight: 28 }} />
        <View style={styles.actions}>
          {isFan ? (
            <PrimaryButton label="Send rating" onPress={submit} loading={sending} disabled={!rating} />
          ) : null}
          <PrimaryButton label={isFan ? "Skip" : "Done"} variant={isFan ? "ghost" : "primary"} onPress={done} />
          <View style={styles.safety}>
            <Pressable style={styles.safetyButton} onPress={() => setReporting(true)} accessibilityRole="button">
              <AppText style={styles.safetyText}>Report</AppText>
            </Pressable>
            {params.peerId ? (
              <Pressable style={styles.safetyButton} onPress={block} accessibilityRole="button">
                <AppText style={styles.safetyText}>Block</AppText>
              </Pressable>
            ) : null}
          </View>
        </View>
      </ScrollView>
      <Sheet visible={reporting} onClose={() => setReporting(false)} title="What went wrong?">
        {REASONS.map((r) => (
          <ListRow key={r.id} title={r.label} onPress={() => report(r.id)} />
        ))}
      </Sheet>
    </KeyboardScreen>
  );
}

function Fact({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <View style={styles.fact}>
      <AppText style={[styles.factValue, highlight && { color: theme.colors.brandLight }]}>{value}</AppText>
      <AppText style={styles.factLabel}>{label}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexGrow: 1, alignItems: "center", paddingHorizontal: 24 },
  avatar: { borderRadius: 46 },
  title: {
    marginTop: 18,
    fontFamily: theme.font.displayMedium,
    fontSize: 25,
    lineHeight: 34,
    textAlign: "center",
  },
  facts: { flexDirection: "row", justifyContent: "center", gap: 36, marginTop: 20 },
  fact: { alignItems: "center" },
  factValue: { fontFamily: theme.font.bodyBold, fontSize: 22, lineHeight: 30, fontVariant: ["tabular-nums"] },
  factLabel: { fontSize: 13, lineHeight: 18, color: theme.colors.textSecondary },
  stars: { flexDirection: "row", justifyContent: "center", marginTop: 26 },
  star: { padding: 7 },
  comment: { height: 104, paddingTop: 12, textAlignVertical: "top" },
  actions: { alignSelf: "stretch", gap: 10 },
  safety: { flexDirection: "row", justifyContent: "center", gap: 12 },
  safetyButton: { minHeight: 44, paddingHorizontal: 20, justifyContent: "center" },
  safetyText: { fontFamily: theme.font.bodySemi, fontSize: 14, color: "#F87171" },
});
