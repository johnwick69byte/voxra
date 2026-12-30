import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, FlatList, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Toast from "react-native-toast-message";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { socketService } from "../../src/services/socket";
import { creatorsAPI, moderationAPI } from "../../src/services/api";
import { useAuthStore } from "../../src/store/authStore";
import { StatusDot } from "../../src/components/StatusDot";
import { PhotoViewer } from "../../src/components/creator/PhotoViewer";
import { AppText, ErrorState, IconButton, ListRow, Photo, Sheet, Skeleton } from "../../src/components/ui";
import { useOpenChat } from "../../src/hooks/useOpenChat";
import { useStartCall } from "../../src/hooks/useStartCall";
import { useWalletBalance } from "../../src/hooks/useWalletBalance";
import { tapFeedback } from "../../src/utils/haptics";
import { rupees } from "../../src/utils/money";
import { theme } from "../../src/theme/tokens";

const LAST_RATE_KEY = "last_viewed_audio_rate";

const REPORT_REASONS = [
  "Inappropriate content",
  "Fake profile",
  "Harassment",
  "Spam",
  "Other",
];

export default function CreatorProfile() {
  const { id, fromChat } = useLocalSearchParams<{ id: string; fromChat?: string }>();
  const router = useRouter();
  const [creator, setCreator] = useState<any>(null);
  const [failed, setFailed] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const heroHeight = Math.min(height * 0.52, 480);
  const hero = useRef<FlatList<string>>(null);
  const [photoIdx, setPhotoIdx] = useState(0);
  const viewer = useAuthStore((s) => s.user);
  const canChat = viewer?.user_type !== "creator" && viewer?.user_id !== id;
  const balance = useWalletBalance(canChat);
  const { openChat, busy: chatBusy } = useOpenChat();
  const [followBusy, setFollowBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const c = (await creatorsAPI.get(String(id))).data.creator;
      setCreator(c);
      if (c?.audio_rate_per_minute) {
        AsyncStorage.setItem(LAST_RATE_KEY, String(c.audio_rate_per_minute)).catch(() => {});
      }
    } catch {
      setFailed(true);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // Reflect call state live: while this screen is open the creator can go
  // BUSY (someone rings them) or back to ACTIVE (call ends).
  useEffect(() => {
    const onStatus = (payload: any) => {
      if (!payload?.user_id || payload.user_id !== String(id)) return;
      setCreator((c: any) => {
        if (!c) return c;
        // The API emits ONLINE when a creator is released from a call.
        const rawStatus = payload.status ?? c.status;
        return { ...c, status: rawStatus === "ONLINE" ? "ACTIVE" : rawStatus };
      });
    };
    socketService.on("creator_status", onStatus);
    return () => socketService.off("creator_status", onStatus);
  }, [id]);

  const photos = useMemo(() => {
    if (!creator) return [];
    const imgs = [...(creator.images || [])].filter(Boolean);
    if (!imgs.length && creator.picture) imgs.push(creator.picture);
    return imgs;
  }, [creator]);

  const { startCall: placeCall, busy } = useStartCall();
  const startCall = (callType: "AUDIO" | "VIDEO") => {
    if (unavailable) return;
    placeCall({ creatorId: String(id), name: creator?.name, picture: photos[0], callType });
  };

  const unavailable = creator && ["DND", "BUSY"].includes(creator.status);
  const offline = creator?.status === "OFFLINE";
  const isFollowing = !!creator?.is_following;

  const toggleFollow = async () => {
    if (!creator || followBusy) return;
    tapFeedback();
    setFollowBusy(true);
    const next = !isFollowing;
    setCreator((c: any) => ({ ...c, is_following: next }));
    try {
      if (next) await creatorsAPI.follow(creator.user_id);
      else await creatorsAPI.unfollow(creator.user_id);
      Toast.show({
        type: "success",
        text1: next ? "Following!" : "Unfollowed",
        text2: next ? "You'll be notified when they come online" : undefined,
      });
    } catch {
      setCreator((c: any) => ({ ...c, is_following: !next }));
      Toast.show({ type: "error", text1: "Could not update follow" });
    } finally {
      setFollowBusy(false);
    }
  };

  const startChat = () => {
    // Opened from this creator's chat: go back to it, not to a second copy.
    if (fromChat && router.canGoBack()) router.back();
    else openChat({ id: String(id), name: creator?.name, picture: photos[0] });
  };

  const showPhoto = (index: number) => {
    setPhotoIdx(index);
    hero.current?.scrollToOffset({ offset: index * width, animated: true });
  };

  const block = () => {
    setMenuOpen(false);
    Alert.alert(`Block ${creator?.name}?`, "They won't be able to call you or view your profile.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Block",
        style: "destructive",
        onPress: async () => {
          try {
            await moderationAPI.blockUser(String(id));
            Toast.show({ type: "success", text1: "User blocked" });
            router.back();
          } catch {
            Toast.show({ type: "error", text1: "Could not block" });
          }
        },
      },
    ]);
  };

  const submitReport = async (reason: string) => {
    setReportOpen(false);
    try {
      await moderationAPI.reportUser(String(id), reason);
      Toast.show({ type: "success", text1: "Report submitted", text2: "We'll review it within 24 hours." });
    } catch {
      Toast.show({ type: "error", text1: "Could not report" });
    }
  };

  const backButton = (
    <IconButton
      icon="chevron-back"
      label="Back"
      onPress={() => router.back()}
      color="#fff"
      style={{ ...styles.fab, left: 16, top: insets.top + 10 }}
    />
  );

  if (!creator) {
    return (
      <View style={styles.wrap}>
        {backButton}
        {failed ? (
          <View style={{ marginTop: height * 0.25 }}>
            <ErrorState message="Could not load this profile." onRetry={load} />
          </View>
        ) : (
          <>
            <Skeleton height={heroHeight} radius={0} />
            <View style={[styles.body, { gap: 14 }]}>
              <Skeleton height={32} width="55%" />
              <Skeleton height={16} width="30%" />
              <Skeleton height={14} />
              <Skeleton height={14} width="80%" />
            </View>
          </>
        )}
      </View>
    );
  }

  const audioRate = Number(creator.audio_rate_per_minute) || 0;
  const videoRate = Number(creator.video_rate_per_minute) || 0;
  const minutes = (rate: number) => (balance != null && rate > 0 ? Math.floor(balance / rate) : 0);
  const cheapest = Math.min(audioRate || Infinity, videoRate || Infinity);

  return (
    <View style={styles.wrap}>
      {backButton}
      <IconButton
        icon="ellipsis-vertical"
        label="Report or block"
        onPress={() => setMenuOpen(true)}
        color="#fff"
        style={{ ...styles.fab, right: 16, top: insets.top + 10 }}
      />

      <ScrollView contentContainerStyle={{ paddingBottom: 210 + insets.bottom }} showsVerticalScrollIndicator={false}>
        {photos.length ? (
          <FlatList
            ref={hero}
            data={photos}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            keyExtractor={(uri, i) => `${uri}-${i}`}
            getItemLayout={(_d, i) => ({ length: width, offset: width * i, index: i })}
            onMomentumScrollEnd={(e) => setPhotoIdx(Math.round(e.nativeEvent.contentOffset.x / width))}
            renderItem={({ item, index }) => (
              <Pressable
                onPress={() => setViewing(index)}
                accessibilityRole="imagebutton"
                accessibilityLabel={`Photo ${index + 1} of ${photos.length}. Open full screen`}
              >
                <Photo uri={item} style={{ width, height: heroHeight }} iconSize={80} />
              </Pressable>
            )}
            style={{ height: heroHeight }}
          />
        ) : (
          <Photo style={{ width, height: heroHeight }} iconSize={80} label="No photos yet" />
        )}
        {photos.length > 1 ? (
          <View style={[styles.dots, { top: heroHeight - 42 }]} pointerEvents="none">
            {photos.map((_, i) => (
              <View key={i} style={[styles.dot, i === photoIdx && styles.dotOn]} />
            ))}
          </View>
        ) : null}

        <View style={styles.body}>
          <View style={styles.nameRow}>
            <View style={{ flex: 1 }}>
              <View style={styles.nameLine}>
                <AppText style={styles.name}>{creator.name}</AppText>
                {creator.is_approved ? (
                  <Ionicons
                    name="checkmark-circle"
                    size={20}
                    color={theme.colors.brandLight}
                    accessibilityLabel="Verified"
                  />
                ) : null}
              </View>
              {creator.username ? <AppText variant="caption">@{creator.username}</AppText> : null}
            </View>
            {canChat ? (
              <Pressable
                onPress={toggleFollow}
                disabled={followBusy}
                accessibilityRole="button"
                accessibilityState={{ selected: isFollowing }}
                style={[styles.followBtn, isFollowing && styles.followingBtn]}
              >
                <Ionicons
                  name={isFollowing ? "notifications" : "notifications-outline"}
                  size={16}
                  color={isFollowing ? theme.colors.brandLight : "#fff"}
                />
                <AppText style={[styles.followText, isFollowing && { color: theme.colors.brandLight }]}>
                  {isFollowing ? "Following" : "Follow"}
                </AppText>
              </Pressable>
            ) : null}
          </View>

          <View style={styles.badgeRow}>
            <StatusDot status={creator.status} />
            {creator.avg_rating != null ? (
              <Pressable
                style={styles.ratingRow}
                hitSlop={10}
                accessibilityRole="button"
                onPress={() =>
                  router.push({ pathname: "/reviews", params: { id: String(id), name: creator.name || "" } })
                }
              >
                <Ionicons name="star" size={15} color={theme.colors.accent} />
                <AppText style={styles.rating}>
                  {creator.avg_rating} ({creator.review_count})
                </AppText>
              </Pressable>
            ) : null}
          </View>

          {creator.bio ? (
            <AppText variant="subtitle" style={{ marginTop: 14 }}>
              {creator.bio}
            </AppText>
          ) : null}

          {/* Tags: category, gender, languages */}
          <View style={styles.tags}>
            {creator.category ? (
              <View style={[styles.tag, styles.tagCategory]}>
                <Ionicons name="pricetag" size={12} color={theme.colors.brandLight} />
                <AppText style={[styles.tagText, { color: theme.colors.brandLight }]}>
                  {creator.category}
                </AppText>
              </View>
            ) : null}
            {creator.gender ? (
              <View style={styles.tag}>
                <Ionicons name="person" size={12} color={theme.colors.textSecondary} />
                <AppText style={styles.tagText}>{creator.gender}</AppText>
              </View>
            ) : null}
            {(creator.languages || []).map((lang: string) => (
              <View key={lang} style={styles.tag}>
                <Ionicons name="language" size={12} color={theme.colors.textSecondary} />
                <AppText style={styles.tagText}>{lang}</AppText>
              </View>
            ))}
          </View>

          {/* Gallery thumbnails */}
          {photos.length > 1 ? (
            <View style={styles.galleryCard}>
              <AppText style={styles.section}>Photos</AppText>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, marginTop: 10 }}>
                {photos.map((img, index) => (
                  <Pressable
                    key={`${img}-${index}`}
                    onPress={() => showPhoto(index)}
                    accessibilityRole="button"
                    accessibilityLabel={`Show photo ${index + 1}`}
                    style={[styles.thumbWrap, photoIdx === index && styles.thumbWrapOn]}
                  >
                    <Photo uri={img} style={styles.thumb} />
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          ) : null}

          {/* Policy disclaimer */}
          <View style={styles.disclaimer}>
            <Ionicons name="warning" size={16} color={theme.colors.warning} />
            <AppText variant="caption" style={{ flex: 1, lineHeight: 18 }}>
              Abuse, nudity, or illegal activity is strictly prohibited. Violations result in a ban.
            </AppText>
          </View>

          {/* Reviews */}
          {(creator.recent_reviews || []).length > 0 ? (
            <View style={{ marginTop: 24 }}>
              <View style={styles.reviewHead}>
                <AppText style={styles.section}>Recent reviews</AppText>
                <Pressable
                  onPress={() =>
                    router.push({ pathname: "/reviews", params: { id: String(id), name: creator.name || "" } })
                  }
                >
                  <AppText variant="caption" color={theme.colors.brandLight}>
                    See all
                  </AppText>
                </Pressable>
              </View>
              {(creator.recent_reviews || []).slice(0, 5).map((r: any, i: number) => (
                <View key={r.call_id || i} style={styles.reviewRow}>
                  <AppText style={styles.reviewStars}>{"★".repeat(r.rating || 0)}</AppText>
                  <AppText variant="caption">{r.comment || "No comment"}</AppText>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      </ScrollView>

      {canChat ? (
        <View style={[styles.sticky, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
          {unavailable || offline ? (
            <AppText style={styles.unavail}>
              {creator.status === "BUSY"
                ? "On another call. Try again in a few minutes."
                : creator.status === "DND"
                  ? "Not taking calls right now."
                  : "Offline. We'll still ring their phone."}
            </AppText>
          ) : balance != null && cheapest !== Infinity ? (
            balance < cheapest ? (
              <Pressable
                onPress={() => router.navigate("/(tabs)/wallet")}
                style={styles.covers}
                accessibilityRole="button"
              >
                <AppText style={styles.coversText}>{rupees(Math.floor(balance))} in your wallet.</AppText>
                <AppText style={styles.coversAction}>Add money to call</AppText>
              </Pressable>
            ) : (
              <AppText style={[styles.coversText, styles.covers]}>
                Your balance covers about {minutes(audioRate)} min of audio
                {minutes(videoRate) > 0 ? ` or ${minutes(videoRate)} min of video` : ""}
              </AppText>
            )
          ) : null}
          <View style={styles.actions}>
            <Action
              icon="chatbubble-ellipses"
              label="Chat"
              sub="₹1 a message"
              quiet
              busy={chatBusy}
              onPress={startChat}
            />
            {unavailable ? (
              <Action
                icon={isFollowing ? "checkmark" : "notifications"}
                label={isFollowing ? "We'll notify you" : "Notify me"}
                sub="when they come online"
                wide
                busy={followBusy || isFollowing}
                onPress={toggleFollow}
              />
            ) : (
              <>
                <Action
                  icon="call"
                  label="Audio"
                  sub={`${rupees(audioRate)}/min`}
                  busy={busy}
                  onPress={() => startCall("AUDIO")}
                />
                <Action
                  icon="videocam"
                  label="Video"
                  sub={`${rupees(videoRate)}/min`}
                  busy={busy}
                  onPress={() => startCall("VIDEO")}
                />
              </>
            )}
          </View>
          {offline && !isFollowing ? (
            <Pressable onPress={toggleFollow} style={styles.notify} accessibilityRole="button">
              <Ionicons name="notifications-outline" size={16} color={theme.colors.brandLight} />
              <AppText style={styles.coversAction}>Notify me when they come online</AppText>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <PhotoViewer
        photos={photos}
        index={viewing}
        onClose={(last) => {
          setViewing(null);
          showPhoto(last);
        }}
      />

      <Sheet visible={menuOpen} onClose={() => setMenuOpen(false)}>
        <ListRow
          left={<Ionicons name="flag-outline" size={22} color={theme.colors.accent} />}
          title={`Report ${creator.name || "this person"}`}
          onPress={() => {
            setMenuOpen(false);
            // iOS cannot open a second sheet until the first has closed.
            setTimeout(() => setReportOpen(true), 350);
          }}
        />
        <ListRow
          left={<Ionicons name="ban-outline" size={22} color="#F87171" />}
          title={`Block ${creator.name || "this person"}`}
          titleColor="#F87171"
          onPress={block}
        />
      </Sheet>
      <Sheet
        visible={reportOpen}
        onClose={() => setReportOpen(false)}
        title="Why are you reporting?"
        subtitle="Our team reviews every report."
      >
        {REPORT_REASONS.map((reason) => (
          <ListRow key={reason} title={reason} onPress={() => submitReport(reason)} />
        ))}
      </Sheet>
    </View>
  );
}

function Action({
  icon,
  label,
  sub,
  onPress,
  busy,
  quiet,
  wide,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  sub: string;
  onPress: () => void;
  busy?: boolean;
  quiet?: boolean;
  wide?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${sub}`}
      style={({ pressed }) => [
        styles.action,
        wide && { flex: 2 },
        quiet && styles.actionQuiet,
        (pressed || busy) && { opacity: 0.65 },
      ]}
    >
      <View style={styles.actionTop}>
        <Ionicons name={icon} size={18} color="#fff" />
        <AppText style={styles.actionLabel}>{label}</AppText>
      </View>
      <AppText style={styles.actionSub}>{sub}</AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: theme.colors.background },
  fab: { position: "absolute", zIndex: 10, backgroundColor: "rgba(7,13,12,0.6)", borderColor: "rgba(255,255,255,0.2)" },
  dots: { position: "absolute", left: 0, right: 0, flexDirection: "row", justifyContent: "center", gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "rgba(255,255,255,0.45)" },
  dotOn: { backgroundColor: "#fff" },
  body: {
    padding: 24,
    marginTop: -20,
    backgroundColor: theme.colors.background,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
  },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  nameLine: { flexDirection: "row", alignItems: "center", gap: 8 },
  section: { fontFamily: theme.font.bodyBold, fontSize: 17, lineHeight: 24 },
  name: {
    flexShrink: 1,
    fontFamily: theme.font.display,
    fontSize: 30,
    lineHeight: 40,
    color: theme.colors.text,
    letterSpacing: -0.6,
  },
  followBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: theme.radius.full,
    backgroundColor: theme.colors.brand,
  },
  followingBtn: { backgroundColor: "rgba(45,212,191,0.14)" },
  followText: { fontFamily: theme.font.bodyBold, color: "#fff", fontSize: 14 },
  badgeRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 12 },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 16 },
  tag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  tagCategory: { borderColor: "rgba(45,212,191,0.4)" },
  tagText: { fontFamily: theme.font.bodySemi, fontSize: 12, color: theme.colors.textSecondary },
  ratingRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  rating: { fontFamily: theme.font.bodyBold, fontSize: 14, color: theme.colors.accent },
  galleryCard: { marginTop: 24 },
  thumbWrap: {
    borderRadius: 12,
    borderWidth: 2,
    borderColor: "transparent",
    overflow: "hidden",
  },
  thumbWrapOn: { borderColor: theme.colors.brandLight },
  thumb: { width: 84, height: 84, borderRadius: 10, backgroundColor: theme.colors.backgroundElevated },
  disclaimer: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    marginTop: 18,
    padding: 12,
    borderRadius: 12,
    backgroundColor: "rgba(217,119,6,0.1)",
    borderWidth: 1,
    borderColor: "rgba(217,119,6,0.25)",
  },
  reviewHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 4,
  },
  reviewRow: {
    marginTop: 10,
    padding: 12,
    backgroundColor: theme.colors.backgroundElevated,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  reviewStars: { color: theme.colors.accent, marginBottom: 4 },
  sticky: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    paddingTop: 12,
    backgroundColor: "rgba(7,13,12,0.96)",
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  unavail: { textAlign: "center", marginBottom: 10, fontSize: 14, lineHeight: 20, color: theme.colors.accent },
  covers: { flexDirection: "row", justifyContent: "center", gap: 6, marginBottom: 10, textAlign: "center" },
  coversText: { fontSize: 14, lineHeight: 20, color: theme.colors.textSecondary },
  coversAction: { fontFamily: theme.font.bodySemi, fontSize: 14, lineHeight: 20, color: theme.colors.brandLight },
  notify: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 44, marginTop: 4 },
  actions: { flexDirection: "row", gap: 8 },
  action: {
    flex: 1,
    minHeight: 60,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.radius.lg,
    backgroundColor: theme.colors.brand,
  },
  actionQuiet: { backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: "rgba(255,255,255,0.14)" },
  actionTop: { flexDirection: "row", alignItems: "center", gap: 7 },
  actionLabel: { fontFamily: theme.font.bodyBold, fontSize: 15, lineHeight: 21, color: "#fff" },
  actionSub: { fontSize: 12, lineHeight: 17, color: "rgba(255,255,255,0.88)" },
});
