import { memo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { AppText, Photo } from "../ui";
import { StatusDot } from "../StatusDot";
import type { CallType } from "../../hooks/useStartCall";
import { rupees } from "../../utils/money";
import { theme } from "../../theme/tokens";

export type Creator = {
  user_id: string;
  name?: string;
  picture?: string | null;
  images?: string[];
  status?: string;
  is_online?: boolean;
  category?: string;
  languages?: string[];
  audio_rate_per_minute?: number;
  video_rate_per_minute?: number;
  avg_rating?: number | null;
  review_count?: number;
};

export const photoOf = (c: Creator) => (c.images || [])[0] || c.picture;

export const CreatorCard = memo(function CreatorCard({
  creator: c,
  onOpen,
  onCall,
}: {
  creator: Creator;
  onOpen: (c: Creator) => void;
  onCall?: (c: Creator, type: CallType) => void;
}) {
  const name = c.name || "Creator";
  const canCall = !!onCall && c.status !== "BUSY" && c.status !== "DND";
  const about = [c.category, (c.languages || []).slice(0, 2).join(", ")].filter(Boolean).join(" · ");
  return (
    <Pressable
      onPress={() => onOpen(c)}
      accessibilityRole="button"
      accessibilityLabel={`Open ${name}'s profile`}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}
    >
      <Photo uri={photoOf(c)} style={styles.photo} />
      <View style={styles.body}>
        <View style={styles.nameRow}>
          <AppText style={styles.name} numberOfLines={1}>
            {name}
          </AppText>
          {c.avg_rating != null ? (
            <View style={styles.rating}>
              <Ionicons name="star" size={13} color={theme.colors.accent} />
              <AppText style={styles.ratingText}>{c.avg_rating}</AppText>
            </View>
          ) : null}
        </View>
        <StatusDot status={c.status} />
        {about ? (
          <AppText style={styles.about} numberOfLines={1}>
            {about}
          </AppText>
        ) : null}
        <View style={styles.actions}>
          {canCall ? (
            <>
              <CallButton type="AUDIO" name={name} rate={c.audio_rate_per_minute} onPress={() => onCall(c, "AUDIO")} />
              <CallButton type="VIDEO" name={name} rate={c.video_rate_per_minute} onPress={() => onCall(c, "VIDEO")} />
            </>
          ) : (
            <AppText style={styles.about}>
              {rupees(c.audio_rate_per_minute)} audio, {rupees(c.video_rate_per_minute)} video a minute
            </AppText>
          )}
        </View>
      </View>
    </Pressable>
  );
});

function CallButton({
  type,
  name,
  rate,
  onPress,
}: {
  type: CallType;
  name: string;
  rate?: number;
  onPress: () => void;
}) {
  const video = type === "VIDEO";
  return (
    <Pressable
      onPress={onPress}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={`${video ? "Video" : "Audio"} call ${name}, ${rupees(rate)} a minute`}
      style={({ pressed }) => [styles.call, video && styles.callVideo, pressed && { opacity: 0.7 }]}
    >
      <Ionicons name={video ? "videocam" : "call"} size={16} color="#fff" />
      <AppText style={styles.callText} numberOfLines={1}>
        {rupees(rate)}/min
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: "row",
    gap: 14,
    marginHorizontal: 16,
    padding: 10,
    borderRadius: theme.radius.lg,
    backgroundColor: theme.colors.backgroundElevated,
  },
  photo: { width: 104, height: 132, borderRadius: 14, backgroundColor: theme.colors.surface },
  body: { flex: 1, paddingVertical: 2, gap: 3 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { flex: 1, fontFamily: theme.font.bodyBold, fontSize: 17, lineHeight: 24 },
  rating: { flexDirection: "row", alignItems: "center", gap: 3 },
  ratingText: { fontFamily: theme.font.bodySemi, fontSize: 13, color: theme.colors.accent },
  about: { fontSize: 13, lineHeight: 18, color: theme.colors.textSecondary },
  actions: { flex: 1, flexDirection: "row", alignItems: "flex-end", gap: 8 },
  call: {
    flex: 1,
    height: 40,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderRadius: theme.radius.full,
    backgroundColor: theme.colors.brand,
  },
  callVideo: { backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: "rgba(255,255,255,0.16)" },
  callText: { fontFamily: theme.font.bodySemi, fontSize: 13, color: "#fff" },
});
