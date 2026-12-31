import { useEffect, useRef, useState } from "react";
import {
  Animated,
  BackHandler,
  PanResponder,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useKeepAwake } from "expo-keep-awake";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText, Avatar } from "../ui";
import { CallControls } from "./CallControls";
import { CallVideoView } from "../../services/agora";
import { endCall, expandCall, minimizeCall, toggleMute } from "../../services/callSession";
import { useCallSession } from "../../store/callSessionStore";
import { useSecureCallScreen } from "../../hooks/useSecureCallScreen";
import { useCallClock } from "./useCallClock";
import { theme } from "../../theme/tokens";

const VIDEO = { width: 116, height: 190 };
const AUDIO = { width: 232, height: 60 };
const MARGIN = 12;

/**
 * Draws the running call above every screen.
 *
 * One view changes shape between full screen, the small window and
 * picture-in-picture. The video views stay mounted throughout: attaching a new
 * one would show a black frame, and the old one detaching late could blank it.
 */
export function CallOverlay() {
  const active = useCallSession((s) => !!s.call);
  return active ? <ActiveCall /> : null;
}

function KeepAwake() {
  useKeepAwake("call");
  return null;
}

function ActiveCall() {
  useSecureCallScreen(true);
  const call = useCallSession((s) => s.call)!;
  const view = useCallSession((s) => s.view);
  const pip = useCallSession((s) => s.pip);
  const remoteUid = useCallSession((s) => s.remoteUid);
  const remoteVideoOn = useCallSession((s) => s.remoteVideoOn);
  const videoOn = useCallSession((s) => s.videoOn);
  const localReady = useCallSession((s) => s.mediaReady || s.previewReady);

  const screen = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isVideo = call.callType === "VIDEO";
  const mini = view === "mini" && !pip;
  const full = view === "full" && !pip;
  const size = isVideo ? VIDEO : AUDIO;

  // Where the small window rests. Dragging works in offsets from here.
  const bounds = {
    left: MARGIN,
    right: screen.width - size.width - MARGIN,
    top: insets.top + MARGIN,
    bottom: screen.height - insets.bottom - size.height - 96,
  };
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  const position = useRef(new Animated.ValueXY({ x: bounds.right, y: bounds.bottom })).current;
  const resting = useRef({ x: bounds.right, y: bounds.bottom });

  const pan = useRef(
    PanResponder.create({
      // A tap must still reach the buttons, so only a real drag is claimed.
      onMoveShouldSetPanResponderCapture: (_e, g) => Math.abs(g.dx) + Math.abs(g.dy) > 8,
      onPanResponderMove: (_e, g) =>
        position.setValue({ x: resting.current.x + g.dx, y: resting.current.y + g.dy }),
      onPanResponderRelease: (_e, g) => settle(g.dx, g.dy, g.vx),
      onPanResponderTerminate: (_e, g) => settle(g.dx, g.dy, 0),
    })
  ).current;

  const settle = (dx: number, dy: number, vx: number) => {
    const b = boundsRef.current;
    const x = resting.current.x + dx;
    const goRight = Math.abs(vx) > 0.5 ? vx > 0 : x > (b.left + b.right) / 2;
    const next = {
      x: goRight ? b.right : b.left,
      y: Math.min(b.bottom, Math.max(b.top, resting.current.y + dy)),
    };
    resting.current = next;
    Animated.spring(position, { toValue: next, useNativeDriver: false, friction: 9 }).start();
  };

  useEffect(() => {
    if (!full) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      minimizeCall();
      return true;
    });
    return () => sub.remove();
  }, [full]);

  const showRemote = isVideo && remoteUid != null && remoteVideoOn && !!CallVideoView;
  const showLocal = isVideo && videoOn && localReady && !!CallVideoView && !pip;
  // Alone on screen, your own camera fills it. It shrinks once they appear.
  const localFills = remoteUid == null;

  return (
    <Animated.View
      style={
        mini
          ? [
              styles.mini,
              isVideo ? styles.miniVideo : styles.miniAudio,
              { width: size.width, height: size.height },
              { transform: position.getTranslateTransform() },
            ]
          : styles.full
      }
      {...(mini ? pan.panHandlers : {})}
    >
      {full || isVideo ? <KeepAwake /> : null}
      <LinearGradient colors={[...theme.gradients.call]} style={StyleSheet.absoluteFill} />

      {isVideo && remoteUid != null && CallVideoView ? (
        <CallVideoView
          key="remote"
          style={[StyleSheet.absoluteFill, !remoteVideoOn && styles.hidden]}
          canvas={{ uid: remoteUid }}
        />
      ) : null}
      {showLocal ? (
        <View
          key="local"
          style={
            localFills
              ? StyleSheet.absoluteFill
              : [styles.local, { top: insets.top + 72 }, mini && styles.hidden]
          }
        >
          <CallVideoView style={StyleSheet.absoluteFill} canvas={{ uid: 0 }} />
        </View>
      ) : null}

      {full ? <CallControls showingVideo={showRemote || (showLocal && localFills)} /> : null}
      {pip && !showRemote ? (
        <View style={styles.center}>
          <Avatar uri={call.peerPicture} name={call.peerName} size={72} style={styles.round} />
        </View>
      ) : null}
      {mini ? (isVideo ? <MiniVideo showRemote={showRemote} /> : <MiniAudio />) : null}
    </Animated.View>
  );
}

function MiniVideo({ showRemote }: { showRemote: boolean }) {
  const call = useCallSession((s) => s.call)!;
  const time = useCallClock();
  return (
    <Pressable
      style={StyleSheet.absoluteFill}
      onPress={expandCall}
      accessibilityRole="button"
      accessibilityLabel={`Return to call with ${call.peerName}`}
    >
      {!showRemote ? (
        <View style={styles.center}>
          <Avatar uri={call.peerPicture} name={call.peerName} size={56} style={styles.round} />
        </View>
      ) : null}
      <View style={styles.miniTime}>
        <AppText style={styles.miniTimeText}>{time}</AppText>
      </View>
    </Pressable>
  );
}

function MiniAudio() {
  const call = useCallSession((s) => s.call)!;
  const muted = useCallSession((s) => s.muted);
  const phase = useCallSession((s) => s.phase);
  const time = useCallClock();
  const [confirm, setConfirm] = useState(false);

  // Hanging up costs the call, so a stray touch only arms the button.
  useEffect(() => {
    if (!confirm) return;
    const t = setTimeout(() => setConfirm(false), 2500);
    return () => clearTimeout(t);
  }, [confirm]);

  return (
    <View style={styles.pill}>
      <Pressable
        style={styles.pillMain}
        onPress={expandCall}
        accessibilityRole="button"
        accessibilityLabel={`Return to call with ${call.peerName}`}
      >
        <Avatar uri={call.peerPicture} name={call.peerName} size={40} style={styles.round} />
        <View style={{ flex: 1 }}>
          <AppText style={styles.pillName} numberOfLines={1}>
            {confirm ? "End call?" : call.peerName}
          </AppText>
          <AppText style={styles.pillTime}>{confirm ? "Tap again" : time}</AppText>
        </View>
      </Pressable>
      {phase !== "ringing" ? (
        <Pressable
          style={styles.pillButton}
          onPress={toggleMute}
          accessibilityRole="button"
          accessibilityLabel={muted ? "Unmute" : "Mute"}
        >
          <Ionicons name={muted ? "mic-off" : "mic"} size={18} color="#fff" />
        </Pressable>
      ) : null}
      <Pressable
        style={[styles.pillButton, styles.pillEnd]}
        onPress={() => (confirm || phase === "ringing" ? endCall() : setConfirm(true))}
        accessibilityRole="button"
        accessibilityLabel={confirm ? "Confirm end call" : "End call"}
      >
        <Ionicons name="call" size={16} color="#fff" style={{ transform: [{ rotate: "135deg" }] }} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  full: { ...StyleSheet.absoluteFill, backgroundColor: theme.colors.background, zIndex: 50 },
  mini: {
    position: "absolute",
    left: 0,
    top: 0,
    zIndex: 50,
    overflow: "hidden",
    backgroundColor: theme.colors.brandDark,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.22)",
    elevation: 12,
  },
  miniVideo: { borderRadius: 18 },
  miniAudio: { borderRadius: 30 },
  hidden: { opacity: 0 },
  center: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  round: { borderRadius: 999 },
  local: {
    position: "absolute",
    right: 16,
    width: 104,
    height: 152,
    borderRadius: 16,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.35)",
  },
  miniTime: {
    position: "absolute",
    left: 8,
    bottom: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    backgroundColor: "rgba(7,13,12,0.65)",
  },
  miniTimeText: {
    fontSize: 12,
    color: "#fff",
    fontFamily: theme.font.bodySemi,
    fontVariant: ["tabular-nums"],
  },
  pill: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 9 },
  pillMain: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  pillName: { fontFamily: theme.font.bodyBold, fontSize: 14, lineHeight: 18, color: "#fff" },
  pillTime: {
    fontSize: 12,
    lineHeight: 16,
    color: theme.colors.brandLight,
    fontVariant: ["tabular-nums"],
  },
  pillButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.14)",
  },
  pillEnd: { backgroundColor: theme.colors.callRed },
});
