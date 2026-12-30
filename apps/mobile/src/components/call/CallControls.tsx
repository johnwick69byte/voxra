import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Platform, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText, Avatar, Sheet } from "../ui";
import { PrimaryButton } from "../PrimaryButton";
import { GiftBurst } from "../GiftBurst";
import { GiftSheet } from "./GiftSheet";
import { useCallClock } from "./useCallClock";
import {
  endCall,
  flipCamera,
  minimizeCall,
  removeGiftFx,
  setAudioRoute,
  toggleCamera,
  toggleMute,
} from "../../services/callSession";
import { hasBluetoothAudio } from "../../services/callWindow";
import { isBluetoothRoute, ROUTE, useCallSession } from "../../store/callSessionStore";
import { useCallStore } from "../../store/callStore";
import { rupees } from "../../utils/money";
import { theme } from "../../theme/tokens";

type IconName = keyof typeof Ionicons.glyphMap;
const HIDE_AFTER_MS = 5000;

/** Everything on the full call screen except the video itself. */
export function CallControls({ showingVideo }: { showingVideo: boolean }) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const call = useCallSession((s) => s.call)!;
  const phase = useCallSession((s) => s.phase);
  const muted = useCallSession((s) => s.muted);
  const videoOn = useCallSession((s) => s.videoOn);
  const route = useCallSession((s) => s.route);
  const minutesLeft = useCallSession((s) => s.minutesLeft);
  const giftFx = useCallSession((s) => s.giftFx);
  const giftEarnings = useCallSession((s) => s.giftEarnings);
  const callEarnings = useCallSession((s) => s.callEarnings);
  const { balance, totalBilled, lowBalance } = useCallStore();
  const time = useCallClock();

  const [visible, setVisible] = useState(true);
  const [giftOpen, setGiftOpen] = useState(false);
  const [routeOpen, setRouteOpen] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isVideo = call.callType === "VIDEO";
  const isCaller = call.role === "caller";
  const live = phase === "live";
  // Controls only get out of the way of a video. An audio call has nothing under them.
  const canHide = showingVideo && live;
  const shown = visible || !canHide;

  const wake = useCallback(() => {
    setVisible(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setVisible(false), HIDE_AFTER_MS);
  }, []);

  useEffect(() => {
    wake();
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [canHide, wake]);

  const act = (fn: () => void) => () => {
    wake();
    fn();
  };

  const chooseSound = async () => {
    if (Platform.OS === "android" && (await hasBluetoothAudio())) {
      setRouteOpen(true);
      return;
    }
    setAudioRoute(route === ROUTE.SPEAKER ? ROUTE.EARPIECE : ROUTE.SPEAKER);
  };

  const confirmEnd = () => {
    if (phase === "ringing") {
      endCall();
      return;
    }
    Alert.alert("End call?", "This will hang up for both sides.", [
      { text: "Stay", style: "cancel" },
      { text: "End", style: "destructive", onPress: () => endCall() },
    ]);
  };

  const addMoney = () => {
    minimizeCall();
    router.navigate("/(tabs)/wallet");
  };

  const speakerOn = route === ROUTE.SPEAKER;
  const bluetooth = isBluetoothRoute(route);
  const money = isCaller
    ? `${rupees(totalBilled)} spent · ${rupees(balance)} left`
    : `${rupees(callEarnings + giftEarnings)} earned${giftEarnings > 0 ? `, ${rupees(giftEarnings)} from gifts` : ""}`;

  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={() => (shown && canHide ? setVisible(false) : wake())}
        accessibilityLabel="Show or hide call controls"
      />

      {shown ? (
        <View style={[styles.top, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
          <Pressable
            onPress={minimizeCall}
            style={styles.minimize}
            accessibilityRole="button"
            accessibilityLabel="Make the call small and use the app"
          >
            <Ionicons name="chevron-down" size={26} color="#fff" />
          </Pressable>
          {showingVideo ? (
            <View style={{ flex: 1 }}>
              <AppText style={styles.topName} numberOfLines={1}>
                {call.peerName}
              </AppText>
              <AppText style={styles.topTime}>{live ? `${time} · ${money}` : time}</AppText>
            </View>
          ) : null}
        </View>
      ) : null}

      {!showingVideo ? (
        <View style={styles.person} pointerEvents="none">
          <Avatar uri={call.peerPicture} name={call.peerName} size={136} style={styles.avatar} />
          <AppText style={styles.name} numberOfLines={2}>
            {call.peerName}
          </AppText>
          <AppText style={styles.time}>{time}</AppText>
          {live ? <AppText style={styles.money}>{money}</AppText> : null}
        </View>
      ) : null}

      {isCaller && lowBalance ? (
        <View style={[styles.low, { bottom: Math.max(insets.bottom, 16) + 190 }]}>
          <Ionicons name="wallet-outline" size={20} color={theme.colors.accent} />
          <AppText style={styles.lowText}>
            {minutesLeft ? `About ${minutesLeft} min left` : "Less than a minute left"}
          </AppText>
          <PrimaryButton label="Add money" onPress={addMoney} style={styles.lowButton} />
        </View>
      ) : null}

      {shown ? (
        <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 16) + 12 }]}>
          <View style={styles.row}>
            <Control
              icon={bluetooth ? "bluetooth" : speakerOn ? "volume-high" : "volume-medium"}
              label={bluetooth ? "Bluetooth" : "Speaker"}
              on={speakerOn || bluetooth}
              onPress={act(chooseSound)}
              disabled={phase === "ringing"}
            />
            {isVideo ? (
              <>
                <Control
                  icon={videoOn ? "videocam" : "videocam-off"}
                  label={videoOn ? "Camera" : "Camera off"}
                  on={!videoOn}
                  onPress={act(toggleCamera)}
                />
                <Control icon="camera-reverse" label="Flip" onPress={act(flipCamera)} />
              </>
            ) : null}
            <Control
              icon={muted ? "mic-off" : "mic"}
              label={muted ? "Unmute" : "Mute"}
              on={muted}
              onPress={act(toggleMute)}
            />
            {isCaller ? (
              <Control
                icon="gift"
                label="Gift"
                onPress={act(() => setGiftOpen(true))}
                disabled={!live}
              />
            ) : null}
          </View>
          <Pressable
            onPress={confirmEnd}
            style={({ pressed }) => [styles.end, pressed && { opacity: 0.8 }]}
            accessibilityRole="button"
            accessibilityLabel="End call"
          >
            <Ionicons name="call" size={30} color="#fff" style={{ transform: [{ rotate: "135deg" }] }} />
          </Pressable>
        </View>
      ) : null}

      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {giftFx.map((g) => (
          <GiftBurst key={g.id} gift={g} onDone={removeGiftFx} />
        ))}
      </View>

      <GiftSheet visible={giftOpen} onClose={() => setGiftOpen(false)} onAddMoney={addMoney} />
      <Sheet visible={routeOpen} onClose={() => setRouteOpen(false)} title="Play sound through">
        {[
          { id: ROUTE.EARPIECE, label: "Phone", icon: "phone-portrait-outline" as IconName, on: !speakerOn && !bluetooth },
          { id: ROUTE.SPEAKER, label: "Speaker", icon: "volume-high-outline" as IconName, on: speakerOn },
          { id: ROUTE.BLUETOOTH, label: "Bluetooth", icon: "bluetooth" as IconName, on: bluetooth },
        ].map((r) => (
          <Pressable
            key={r.id}
            style={styles.routeRow}
            onPress={() => {
              setRouteOpen(false);
              setAudioRoute(r.id);
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: r.on }}
          >
            <Ionicons name={r.icon} size={22} color={theme.colors.text} />
            <AppText style={{ flex: 1 }}>{r.label}</AppText>
            {r.on ? <Ionicons name="checkmark" size={22} color={theme.colors.brandLight} /> : null}
          </Pressable>
        ))}
      </Sheet>
    </View>
  );
}

function Control({
  icon,
  label,
  onPress,
  on,
  disabled,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  on?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.control, disabled && { opacity: 0.4 }, pressed && { opacity: 0.7 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!on, disabled: !!disabled }}
    >
      <View style={[styles.circle, on && styles.circleOn]}>
        <Ionicons name={icon} size={24} color={on ? theme.colors.background : "#fff"} />
      </View>
      <AppText style={styles.controlLabel} numberOfLines={1}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  top: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingBottom: 12,
  },
  minimize: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(7,13,12,0.45)",
  },
  topName: {
    fontFamily: theme.font.bodyBold,
    fontSize: 17,
    lineHeight: 22,
    color: "#fff",
    textShadowColor: "rgba(0,0,0,0.7)",
    textShadowRadius: 6,
  },
  topTime: {
    fontSize: 13,
    lineHeight: 18,
    color: "#fff",
    fontVariant: ["tabular-nums"],
    textShadowColor: "rgba(0,0,0,0.7)",
    textShadowRadius: 6,
  },
  person: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    paddingBottom: 170,
  },
  avatar: { borderRadius: 68, borderWidth: 2, borderColor: "rgba(45,212,191,0.4)" },
  name: {
    marginTop: 24,
    fontFamily: theme.font.displayMedium,
    fontSize: 28,
    lineHeight: 36,
    color: "#fff",
    textAlign: "center",
  },
  time: { marginTop: 8, fontSize: 18, lineHeight: 26, color: "rgba(255,255,255,0.85)", fontVariant: ["tabular-nums"] },
  money: { marginTop: 6, fontSize: 14, lineHeight: 20, color: theme.colors.accent, textAlign: "center" },
  low: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingLeft: 16,
    paddingRight: 8,
    paddingVertical: 8,
    borderRadius: theme.radius.md,
    backgroundColor: "rgba(16,26,24,0.94)",
    borderWidth: 1,
    borderColor: "rgba(232,168,124,0.45)",
  },
  lowText: { flex: 1, fontSize: 14, fontFamily: theme.font.bodySemi, color: theme.colors.accent },
  lowButton: { height: 42, paddingHorizontal: 16 },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center", paddingTop: 16 },
  row: { flexDirection: "row", justifyContent: "center", gap: 10, marginBottom: 18 },
  control: { width: 62, alignItems: "center", gap: 6 },
  circle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(7,13,12,0.55)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
  },
  circleOn: { backgroundColor: "#F3EFE8" },
  controlLabel: { fontSize: 11, lineHeight: 15, color: "#fff", fontFamily: theme.font.bodySemi },
  end: {
    width: 70,
    height: 70,
    borderRadius: 35,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.callRed,
  },
  routeRow: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 54 },
});
