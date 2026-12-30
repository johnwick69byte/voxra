import { useEffect, useRef, useState, useCallback } from "react";
import {
  ActivityIndicator,
  Pressable,
  View,
  StyleSheet,
  Animated,
  Vibration,
  Platform,
  BackHandler,
} from "react-native";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { useKeepAwake } from "expo-keep-awake";
import { Ionicons } from "@expo/vector-icons";
import Toast from "react-native-toast-message";
import { callsAPI } from "../src/services/api";
import { AppText, Avatar } from "../src/components/ui";
import {
  cancelCallNotification,
  clearPendingCall,
} from "../src/services/IncomingCallService";
import { socketService } from "../src/services/socket";
import { playRingtone, stopRingtone } from "../src/services/ringtone";
import { ensureCallDisclaimer } from "../src/services/callDisclaimer";
import { ensureCallPermissions, explainPermissionFailure } from "../src/services/permissions";
import { useSecureCallScreen } from "../src/hooks/useSecureCallScreen";
import { theme } from "../src/theme/tokens";
import { APP_NAME } from "../src/theme/brand";
import { useCallStore } from "../src/store/callStore";
import { setReceivedCallOnScreen } from "../src/services/incomingCallLaunch";
import {
  buildCallParamsFromAccept,
  buildCallParamsFromActive,
  openCallScreen,
} from "../src/services/callNavigation";

// A second route pushed for the same call must never ring on top of the first.
// Module scope is intentional: it catches duplicate routes before the store
// update from the first screen has propagated to a second React tree.
let visibleIncomingCallId: string | null = null;

function CallButton({
  icon,
  label,
  color,
  rotate,
  disabled,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  color: string;
  rotate?: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <View style={styles.action}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [
          styles.circle,
          { backgroundColor: color, opacity: pressed || disabled ? 0.6 : 1 },
        ]}
      >
        <Ionicons
          name={icon}
          size={32}
          color="#fff"
          style={rotate ? { transform: [{ rotate }] } : undefined}
        />
      </Pressable>
      <AppText style={styles.actionLabel}>{label}</AppText>
    </View>
  );
}

export default function IncomingCallScreen() {
  useSecureCallScreen(true);
  // The screen must not switch off in the middle of a ring.
  useKeepAwake();
  const router = useRouter();
  const navigation = useNavigation();
  const params = useLocalSearchParams();
  const setIncoming = useCallStore((s) => s.setIncoming);
  const setIncomingOpen = useCallStore((s) => s.setIncomingOpen);
  const [busy, setBusy] = useState(false);
  const [countdown, setCountdown] = useState(45);
  const pulse = useRef(new Animated.Value(1)).current;

  const callId = String(params.callId || "");
  const callerName = String(params.callerName || "Someone");
  const callerPicture = String(params.callerPicture || "").trim();
  const callType = String(params.callType || "AUDIO");
  const channelName = String(params.channelName || "");
  const declineToken = String(params.declineToken || "");
  const autoAccept = params.autoAccept === "1";
  // Already answered on the lock screen: connect instead of ringing again.
  const [connecting, setConnecting] = useState(autoAccept);
  const isVideo = callType.toUpperCase() === "VIDEO";
  const incoming = useCallStore((s) => s.incoming);
  const dismissing = useRef(false);
  const blockedDuplicate = useRef(false);
  const autoAccepted = useRef(false);

  // Runs before the ringing effects below. The duplicate route removes itself
  // instead of leaving a second screen underneath the live call screen.
  useEffect(() => {
    if (visibleIncomingCallId) {
      blockedDuplicate.current = true;
      if (navigation.isFocused()) router.back();
      return;
    }
    visibleIncomingCallId = callId;
    return () => {
      if (visibleIncomingCallId === callId) visibleIncomingCallId = null;
    };
  }, [callId, navigation, router]);

  /** Close this screen exactly once, whatever triggered it. */
  const dismiss = useCallback(() => {
    if (dismissing.current) return;
    dismissing.current = true;
    Vibration.cancel();
    stopRingtone();
    clearPendingCall(callId).catch(() => {});
    setIncoming(null);
    setIncomingOpen(null);
    if (useCallStore.getState().activeCallId !== callId) {
      setReceivedCallOnScreen(false);
    }
    // A stale lower screen must never pop the live call screen. Only the
    // focused incoming screen is allowed to navigate back.
    if (
      navigation.isFocused() &&
      useCallStore.getState().activeCallId !== callId
    ) {
      router.back();
    }
  }, [callId, navigation, router, setIncoming, setIncomingOpen]);

  // Back must not hide a call that is still ringing for the caller. Accept and
  // Decline are the ways out.
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (blockedDuplicate.current) return;
    Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1.08,
          duration: theme.motion.callPulse / 2,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 1,
          duration: theme.motion.callPulse / 2,
          useNativeDriver: true,
        }),
      ])
    ).start();
    if (!autoAccept) {
      Vibration.vibrate([0, 500, 400, 500], true);
      playRingtone(true, "incoming");
    }
    const t = setInterval(() => setCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => {
      Vibration.cancel();
      clearInterval(t);
      stopRingtone();
    };
  }, []);

  useEffect(() => {
    if (!autoAccept || autoAccepted.current || blockedDuplicate.current) return;
    autoAccepted.current = true;
    accept().finally(() => setConnecting(false));
  }, [autoAccept]);

  // The live call is drawn above every screen, so this one only has to leave.
  const left = useRef(false);
  const leaveForCall = useCallback(() => {
    if (left.current) return;
    left.current = true;
    dismissing.current = true;
    if (navigation.isFocused()) {
      if (router.canGoBack()) router.back();
      else router.replace("/");
    }
  }, [navigation, router]);

  // The caller can give up, or the server can time the ring out. Either way this
  // screen must stop ringing rather than counting down in the void. Only reacts
  // once the store has actually held this call, so a cold start that mounts
  // before the store populates does not immediately dismiss.
  const sawIncoming = useRef(false);
  useEffect(() => {
    if (incoming?.call_id === callId) {
      sawIncoming.current = true;
      return;
    }
    if (sawIncoming.current && incoming === null) {
      // Answered through another path, such as the lock screen.
      if (useCallStore.getState().activeCallId === callId) {
        leaveForCall();
        return;
      }
      dismiss();
    }
  }, [incoming, callId, dismiss]);

  useEffect(() => {
    const onCancel = (payload?: any) => {
      if (payload?.call_id && payload.call_id !== callId) return;
      dismiss();
    };
    socketService.on("call_cancelled", onCancel);
    socketService.on("cancel_call_notification", onCancel);
    socketService.on("call_missed", onCancel);
    return () => {
      socketService.off("call_cancelled", onCancel);
      socketService.off("cancel_call_notification", onCancel);
      socketService.off("call_missed", onCancel);
    };
  }, [callId, dismiss]);

  useEffect(() => {
    if (countdown !== 0) return;
    // Ring window elapsed. Tell the server so the caller is released
    // immediately instead of waiting for its own timeout, then close.
    (async () => {
      try {
        await cancelCallNotification(callId);
      } catch {
        /* ignore */
      }
      dismiss();
    })();
  }, [countdown, callId, dismiss]);

  const accept = async () => {
    if (busy || dismissing.current || blockedDuplicate.current) return;
    const agreed = await ensureCallDisclaimer();
    if (!agreed) return;
    const permitted = await ensureCallPermissions(String(callType).toUpperCase() === "VIDEO", { interactive: true });
    if (!permitted.granted) {
      explainPermissionFailure(permitted);
      return;
    }
    setBusy(true);
    await stopRingtone();
    Vibration.cancel();
    try {
      await cancelCallNotification(callId);
      const res = await callsAPI.accept(callId);
      dismissing.current = true;
      setIncoming(null);
      setIncomingOpen(null);
      openCallScreen(
        buildCallParamsFromAccept({
          callId,
          callType,
          channelName,
          peerName: callerName,
          peerId: String(params.callerId || ""),
          peerPicture: callerPicture,
          response: res.data,
        })
      );
      leaveForCall();
    } catch (e: any) {
      // A second Accept (or a retry after the first request reached the
      // server) is not an error when the call is already accepted. Recover
      // the authoritative class state instead of showing a failure.
      if (e?.response?.status === 409) {
        try {
          const activeRes = await callsAPI.active({ timeout: 4000 });
          const active = activeRes.data;
          if (
            active?.call?.call_id === callId &&
            ["ACCEPTED", "LIVE"].includes(active.call.status)
          ) {
            dismissing.current = true;
            setIncoming(null);
            setIncomingOpen(null);
            const callParams = buildCallParamsFromActive(active);
            if (callParams) openCallScreen(callParams);
            leaveForCall();
            return;
          }
        } catch {
          /* fall through to the visible error */
        }
      }
      dismissing.current = false;
      Toast.show({
        type: "error",
        text1: "Accept failed",
        text2: e?.response?.data?.detail || "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  const decline = async () => {
    if (busy || dismissing.current) return;
    setBusy(true);
    await stopRingtone();
    Vibration.cancel();
    try {
      await cancelCallNotification(callId);
      await callsAPI.reject(callId, declineToken);
      dismiss();
    } catch {
      dismiss();
    } finally {
      setBusy(false);
    }
  };

  return (
    <LinearGradient colors={[...theme.gradients.call]} style={styles.wrap}>
      <AppText style={styles.brand}>{APP_NAME}</AppText>
      <AppText style={styles.type}>
        {connecting ? "Connecting…" : `Incoming ${isVideo ? "video" : "audio"} call`}
      </AppText>
      <Animated.View style={{ transform: [{ scale: pulse }] }}>
        <Avatar
          uri={callerPicture || null}
          name={callerName}
          size={140}
          style={styles.avatar}
        />
      </Animated.View>
      <AppText style={styles.name}>{callerName}</AppText>
      <View style={styles.actions}>
        {connecting ? (
          <ActivityIndicator color="#fff" size="large" />
        ) : (
          <>
            <CallButton
              icon="call"
              rotate="135deg"
              label="Decline"
              color={theme.colors.callRed}
              disabled={busy}
              onPress={decline}
            />
            <CallButton
              icon={isVideo ? "videocam" : "call"}
              label="Accept"
              color={theme.colors.callGreen}
              disabled={busy}
              onPress={accept}
            />
          </>
        )}
      </View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28 },
  brand: {
    position: "absolute",
    top: Platform.OS === "ios" ? 64 : 40,
    fontFamily: theme.font.display,
    fontSize: 22,
    color: "#F7F4EF",
  },
  type: {
    color: "rgba(247,244,239,0.7)",
    marginBottom: 24,
    fontFamily: theme.font.body,
  },
  avatar: {
    borderRadius: 70,
    borderWidth: 3,
    borderColor: theme.colors.accent,
  },
  name: {
    fontSize: 28,
    fontFamily: theme.font.displayMedium,
    color: "#fff",
    marginTop: 24,
  },
  action: { flex: 1, alignItems: "center", gap: 12 },
  actionLabel: { color: "#F7F4EF", fontFamily: theme.font.bodySemi, fontSize: 14 },
  circle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  actions: {
    flexDirection: "row",
    justifyContent: "center",
    position: "absolute",
    bottom: 56,
    left: 28,
    right: 28,
  },
});
