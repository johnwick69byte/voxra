import { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Platform,
  BackHandler,
  Alert,
  AppState,
  Pressable,
  Modal,
  TextInput,
} from "react-native";
import { useLocalSearchParams, useRouter, useNavigation } from "expo-router";
import { useKeepAwake } from "expo-keep-awake";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { callsAPI, walletAPI } from "../src/services/api";
import { socketService } from "../src/services/socket";
import { useCallStore } from "../src/store/callStore";
import { theme } from "../src/theme/tokens";
import { APP_NAME } from "../src/theme/brand";
import {
  createAndJoinEngine,
  leaveAndDestroy,
  isAgoraAvailable,
  RtcSurfaceView,
} from "../src/services/agora";
import { ensureCallPermissions, explainPermissionFailure } from "../src/services/permissions";
import {
  startCallForegroundService,
  stopCallForegroundService,
} from "../src/services/CallForegroundService";
import { endCallKeepCall } from "../src/services/CallKeepService";
import { playRingtone, stopRingtone } from "../src/services/ringtone";
import { useSecureCallScreen } from "../src/hooks/useSecureCallScreen";
import { setReceivedCallOnScreen } from "../src/services/incomingCallLaunch";
import { GiftBurst, GiftFx } from "../src/components/GiftBurst";
import { PrimaryButton } from "../src/components/PrimaryButton";

const DISCONNECT_GRACE_MS = 20000;
// How long the caller's UI keeps ringing before giving up. The server uses
// CALL_RING_TIMEOUT_SECONDS (45); allow a few extra seconds for the
// call_missed socket event to arrive first.
const RING_DEADLINE_MS = 50000;
const IS_PROD = !__DEV__;
const GIFT_AMOUNTS = [10, 25, 50, 100, 250];
const GIFT_ICONS = ["🎁", "💎", "🌹", "⭐", "👑"];

// Safety net: even if a duplicate route slips through, only one call screen is
// allowed to own the Agora engine for a given call. The duplicate removes
// itself before its media/socket effects can run.
let mountedCallScreenId: string | null = null;

function CircleBtn({
  icon,
  label,
  onPress,
  color = "rgba(255,255,255,0.18)",
  iconColor = "#fff",
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  color?: string;
  iconColor?: string;
}) {
  return (
    <Pressable onPress={onPress} style={styles.circleWrap}>
      <View style={[styles.circle, { backgroundColor: color }]}>
        <Ionicons name={icon} size={24} color={iconColor} />
      </View>
      <Text style={styles.circleLabel}>{label}</Text>
    </Pressable>
  );
}

export default function CallScreen() {
  useSecureCallScreen(true);
  // A call can run for minutes without any touches. Without this, the OS
  // idle timer locks the phone and the call UI (and local camera preview)
  // disappears. The hook releases the lock automatically when the screen
  // unmounts.
  useKeepAwake();
  const router = useRouter();
  const navigation = useNavigation();
  const params = useLocalSearchParams();
  const callId = String(params.callId || "");
  const role = String(params.role || "caller");
  const callType = String(params.callType || "AUDIO").toUpperCase();
  const peerName = String(params.peerName || "Peer");
  const peerId = String(params.peerId || "");
  const channelName = String(params.channelName || `channel_${callId}`);
  // A call placed from a chat goes back to that chat when it ends.
  const returnTo = String(params.returnTo || "");
  const initialToken = String(params.agoraToken || "");
  const initialAppId = String(params.agoraAppId || "");
  const initialUid = params.agoraUid ? Number(params.agoraUid) : undefined;

  const [status, setStatus] = useState(role === "caller" ? "Ringing…" : "Connecting…");
  const [seconds, setSeconds] = useState(0);
  const [muted, setMuted] = useState(false);
  const [videoOn, setVideoOn] = useState(callType === "VIDEO");
  const [remoteUid, setRemoteUid] = useState<number | null>(null);
  const [mediaReady, setMediaReady] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [giftFx, setGiftFx] = useState<GiftFx[]>([]);
  const [isLive, setIsLive] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [speaker, setSpeaker] = useState(false);
  // Gift state
  const [giftOpen, setGiftOpen] = useState(false);
  const [selectedGiftAmount, setSelectedGiftAmount] = useState<number | null>(null);
  const [customAmount, setCustomAmount] = useState("");
  const [customAmountError, setCustomAmountError] = useState(false);
  const [giftSending, setGiftSending] = useState(false);
  const [giftsTotal, setGiftsTotal] = useState(0);
  const [earningsSession, setEarningsSession] = useState(0);
  const [earningsBalance, setEarningsBalance] = useState<number | null>(null);
  const controlsTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const uidUsedRef = useRef<number | undefined>(undefined);
  const lastHandledCallIdRef = useRef<string | null>(null);

  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const billTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const startRef = useRef(Date.now());
  const engineRef = useRef<any>(null);
  const endingRef = useRef(false);
  const statusRef = useRef(status);
  const graceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveRef = useRef(false);
  const duplicateMount = useRef(false);
  const onAcceptedRef = useRef<((payload?: any) => void) | null>(null);

  const { setBilling, setLowBalance, lowBalance, totalBilled, balance, setActiveCall, reset } =
    useCallStore();

  useEffect(() => {
    if (mountedCallScreenId === callId) {
      duplicateMount.current = true;
      if (navigation.isFocused()) router.back();
      return;
    }
    mountedCallScreenId = callId;
    return () => {
      if (mountedCallScreenId === callId) mountedCallScreenId = null;
    };
  }, [callId, navigation, router]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    if (role === "caller" && status.startsWith("Ring")) {
      playRingtone(true);
    } else {
      stopRingtone();
    }
    return () => {
      stopRingtone();
    };
  }, [status, role]);

  const clearTimers = () => {
    if (timer.current) clearInterval(timer.current);
    if (billTimer.current) clearInterval(billTimer.current);
    if (graceTimer.current) clearTimeout(graceTimer.current);
    if (controlsTimeout.current) clearTimeout(controlsTimeout.current);
    if (watchdogRef.current) clearTimeout(watchdogRef.current);
    timer.current = null;
    billTimer.current = null;
    graceTimer.current = null;
    controlsTimeout.current = null;
    watchdogRef.current = null;
  };

  const showControlsTemporarily = useCallback(() => {
    setControlsVisible(true);
    if (controlsTimeout.current) clearTimeout(controlsTimeout.current);
    controlsTimeout.current = setTimeout(() => setControlsVisible(false), 5000);
  }, []);

  const toggleControls = useCallback(() => {
    setControlsVisible((v) => {
      const next = !v;
      if (controlsTimeout.current) clearTimeout(controlsTimeout.current);
      if (next) controlsTimeout.current = setTimeout(() => setControlsVisible(false), 5000);
      return next;
    });
  }, []);

  const startTimers = (bill: boolean) => {
    if (timer.current) return;
    startRef.current = Date.now();
    liveRef.current = true;
    setIsLive(true);
    timer.current = setInterval(() => setSeconds((s) => s + 1), 1000);
    if (!bill) return;
    billTimer.current = setInterval(async () => {
      try {
        const mins = Math.floor((Date.now() - startRef.current) / 60000);
        await callsAPI.billMinute(callId, Math.max(1, mins));
      } catch {
        /* server loop is the clock; this tick is only a backup */
      }
    }, 60000);
  };

  const joinMedia = async (appId: string, token: string, channel: string, uid?: number) => {
    // Non-interactive: by this point the user has already agreed to the call, so
    // a permission prompt here would be a surprise mid-handshake. Fail loudly.
    const perm = await ensureCallPermissions(callType === "VIDEO");
    if (!perm.granted) {
      explainPermissionFailure(perm);
      return false;
    }
    const engine = await createAndJoinEngine({
      appId: appId || process.env.EXPO_PUBLIC_AGORA_APP_ID || "",
      token,
      channelName: channel,
      // Each participant must use its own uid; joining as 0 on both sides
      // makes Agora evict one of them (silent call, no audio).
      uid: uid ?? initialUid,
      enableVideo: callType === "VIDEO",
      onJoined: () => {
        uidUsedRef.current = uid ?? initialUid;
        setMediaReady(true);
        setStatus("Connected");
        setReconnecting(false);
      },
      onRemoteUid: (uid) => {
        setRemoteUid(uid);
        if (uid != null && graceTimer.current) {
          clearTimeout(graceTimer.current);
          graceTimer.current = null;
          setReconnecting(false);
          callsAPI.reconnect(callId).catch(() => {});
          Toast.show({ type: "success", text1: "Peer reconnected" });
        }
      },
      onUserOffline: () => scheduleDisconnectGrace("Peer left the call"),
      onConnectionLost: () => scheduleDisconnectGrace("Connection lost"),
      onError: (msg) => {
        if (!isAgoraAvailable) {
          setStatus(IS_PROD ? "Connected" : "Connected (signaling only)");
          return;
        }
        Toast.show({ type: "info", text1: msg });
      },
    });
    engineRef.current = engine;
    if (!engine) {
      setStatus(IS_PROD ? "Connected" : "Connected (no native Agora)");
      setMediaReady(true);
    }
    await startCallForegroundService({ callId, peerName, callType });
    return true;
  };

  const scheduleDisconnectGrace = (reason: string) => {
    if (endingRef.current || !liveRef.current) return;
    if (graceTimer.current) return;
    setReconnecting(true);
    Toast.show({
      type: "info",
      text1: reason,
      text2: `Reconnecting… ${DISCONNECT_GRACE_MS / 1000}s`,
    });
    graceTimer.current = setTimeout(async () => {
      try {
        await callsAPI.handleDisconnect(callId);
      } catch {
        /* ignore */
      }
      await finishLeave(false);
    }, DISCONNECT_GRACE_MS);
  };

  const finishLeave = async (navigateReview: boolean) => {
    if (endingRef.current) return;
    endingRef.current = true;
    clearTimers();
    // Before navigating: the next screen must not show on a locked phone.
    if (role === "receiver") setReceivedCallOnScreen(false);
    liveRef.current = false;
    setIsLive(false);
    await stopRingtone();
    await stopCallForegroundService();
    await endCallKeepCall(callId);
    await leaveAndDestroy(engineRef.current);
    engineRef.current = null;
    reset();
    if (navigateReview) {
      router.replace({ pathname: "/call-review", params: { callId, peerName, peerId, returnTo } });
    } else if (returnTo === "chat" && router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)/browse");
    }
  };

  const leave = useCallback(
    async (opts?: { force?: boolean; review?: boolean }) => {
      if (endingRef.current) return;
      const isRinging = statusRef.current.startsWith("Ring");
      try {
        if (role === "caller" && isRinging) {
          await callsAPI.cancel(callId);
        } else if (!opts?.force) {
          await callsAPI.end(callId);
        }
      } catch {
        /* ignore */
      }
      await finishLeave(opts?.review !== false && !isRinging);
    },
    [callId, role]
  );

  const confirmEnd = useCallback(() => {
    Alert.alert("End call?", "This will hang up for both sides.", [
      { text: "Stay", style: "cancel" },
      { text: "End", style: "destructive", onPress: () => leave({ review: true }) },
    ]);
  }, [leave]);

  const pushGiftFx = (amount: number, direction: "sent" | "received") => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setGiftFx((prev) => [...prev.slice(-4), { id, amount, direction }]);
  };

  const sendGiftApi = async (amount: number) => {
    if (!isLive) {
      Toast.show({ type: "info", text1: "Gifts available during live call" });
      return;
    }
    setGiftSending(true);
    try {
      const res = await callsAPI.gift(callId, amount);
      if (typeof res.data?.balance === "number") {
        setBilling(res.data.balance, res.data?.total_billed ?? 0);
      }
      setGiftOpen(false);
      setSelectedGiftAmount(null);
      setCustomAmount("");
      setCustomAmountError(false);
      Toast.show({
        type: "success",
        text1: `Gifted ₹${amount}`,
        text2: res.data?.earnings != null ? `Creator gets ₹${res.data.earnings}` : undefined,
      });
      // Animation arrives via gift_sent socket for sync with peer
    } catch (e: any) {
      const statusCode = e?.response?.status;
      if (statusCode === 402) {
        Alert.alert("Insufficient balance", "Recharge to send gifts.", [
          { text: "Cancel", style: "cancel" },
          { text: "Wallet", onPress: () => router.push("/(tabs)/wallet") },
        ]);
      } else {
        Toast.show({
          type: "error",
          text1: "Gift failed",
          text2: e?.response?.data?.detail || e.message,
        });
      }
    } finally {
      setGiftSending(false);
    }
  };

  const handleSendGift = () => {
    const amount = selectedGiftAmount || (customAmount ? parseInt(customAmount, 10) : 0);
    if (!amount || amount < 1) {
      setCustomAmountError(true);
      return;
    }
    setCustomAmountError(false);
    sendGiftApi(amount);
  };

  useEffect(() => {
    const onBack = () => {
      if (liveRef.current || !statusRef.current.startsWith("Ring")) {
        confirmEnd();
        return true;
      }
      leave({ review: false });
      return true;
    };
    const sub = BackHandler.addEventListener("hardwareBackPress", onBack);
    const unsub = navigation.addListener("beforeRemove", (e: any) => {
      if (endingRef.current) return;
      e.preventDefault();
      confirmEnd();
    });
    return () => {
      sub.remove();
      unsub();
    };
  }, [navigation, confirmEnd, leave]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", async (state) => {
      if (state === "active" && liveRef.current) {
        socketService.emit("heartbeat");
      }
      if (state === "active" && role === "caller" && statusRef.current.startsWith("Ring")) {
        try {
          const res = await callsAPI.active();
          const call = res.data?.call;
          if (!call || !["RINGING", "ACCEPTED", "LIVE"].includes(call.status)) {
            await leave({ review: false });
          }
        } catch {
          /* ignore */
        }
      }
    });
    return () => sub.remove();
  }, [role, leave]);

  useEffect(() => {
    // Load the live wallet for whichever role is on this screen.
    walletAPI
      .balance()
      .then((r) => {
        if (role === "caller") {
          const next = Number(r.data?.balance);
          if (!Number.isNaN(next) && useCallStore.getState().totalBilled === 0) {
            setBilling(next, useCallStore.getState().totalBilled);
          }
        } else {
          const e = Number(r.data?.earnings_balance);
          if (!Number.isNaN(e)) setEarningsBalance(e);
        }
      })
      .catch(() => {});
  }, [role, setBilling]);

  useEffect(() => {
    if (role !== "receiver") return;
    const loadGifts = () => {
      callsAPI
        .active()
        .then((r) => {
          const call = r.data?.call;
          if (!call || call.call_id !== callId) return;
          setGiftsTotal(Number(call.gifts_gross || 0));
          setEarningsSession(Number(call.gifts_earnings || 0));
          if (r.data?.earnings_balance != null) {
            setEarningsBalance(Number(r.data.earnings_balance));
          }
        })
        .catch(() => {});
    };
    loadGifts();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") loadGifts();
    });
    return () => sub.remove();
  }, [role, callId]);

  useEffect(() => {
    if (duplicateMount.current) return;
    if (role === "receiver") setReceivedCallOnScreen(true);
    setActiveCall(callId);
    socketService.joinCall(callId);

    const onAccepted = async (payload?: any) => {
      if (duplicateMount.current) return;
      // A retried/duplicated accept used to re-enter joinMedia with the same
      // uid, which makes Agora evict the receiver and produces the "Agora
      // error" seen after the second incoming screen was accepted.
      if (lastHandledCallIdRef.current === callId) return;
      lastHandledCallIdRef.current = callId;
      setStatus("Connecting…");
      await stopRingtone();
      const agora = payload?.agora || {};
      try {
        const joined = await joinMedia(
          agora.app_id || initialAppId,
          agora.token || initialToken,
          agora.channel_name || channelName,
          agora.uid ?? initialUid
        );
        if (!joined) {
          await leave({ review: false });
          return;
        }
        if (role === "caller") {
          const res = await callsAPI.prepaidStart(callId);
          const billed = res.data?.balance;
          if (typeof billed === "number") setBilling(billed, res.data?.total_billed ?? 0);
          // The caller's token is bound to its own uid; re-join if it differs
          // from the one embedded at ring time.
          const freshUid = res.data?.agora?.uid;
          if (freshUid != null && Number(freshUid) !== Number(uidUsedRef.current)) {
            uidUsedRef.current = Number(freshUid);
            await leaveAndDestroy(engineRef.current);
            engineRef.current = null;
            await joinMedia(
              res.data?.agora?.app_id || initialAppId,
              res.data?.agora?.token || initialToken,
              res.data?.agora?.channel_name || channelName,
              Number(freshUid)
            );
          }
        } else {
          // Seed the creator's live earnings once media is ready.
          const res = await walletAPI.balance();
          const e = Number(res.data?.earnings_balance);
          if (!Number.isNaN(e)) setEarningsBalance(e);
        }
        startTimers(role === "caller");
      } catch (e: any) {
        Toast.show({
          type: "error",
          text1: "Could not start call",
          text2: e?.response?.data?.detail,
        });
        await leave({ review: false });
      }
    };

    const onRejected = () => {
      Toast.show({ type: "info", text1: "Call declined" });
      leave({ review: false });
    };
    const onMissed = () => {
      Toast.show({ type: "info", text1: "No answer" });
      leave({ review: false });
    };
    const onEnded = () => {
      Toast.show({ type: "info", text1: "Call ended" });
      finishLeave(true);
    };
    const onBilled = (p: any) => {
      setBilling(p.balance ?? 0, p.total_billed ?? 0);
      if (role === "receiver" && p.earnings_balance != null) {
        setEarningsBalance(Number(p.earnings_balance));
      }
    };
    const onLow = (p: any) => {
      setLowBalance(true);
      Toast.show({
        type: "info",
        text1: "Low balance",
        text2: `${p.minutes_remaining} min left`,
      });
    };
    const onGiftReceived = (p: any) => {
      const amt = Number(p.amount || 0);
      const earn = Number(p.earnings || 0);
      setGiftsTotal((t) => t + amt);
      setEarningsSession((t) => t + earn);
      if (p.earnings_balance != null) setEarningsBalance(Number(p.earnings_balance));
      pushGiftFx(amt, "received");
    };
    const onGiftSent = (p: any) => {
      if (typeof p.balance === "number") {
        setBilling(p.balance, useCallStore.getState().totalBilled);
      }
      pushGiftFx(Number(p.amount || 0), "sent");
    };

    onAcceptedRef.current = onAccepted;
    socketService.on("call_accepted", onAccepted);
    socketService.on("call_rejected", onRejected);
    socketService.on("call_missed", onMissed);
    socketService.on("call_ended", onEnded);
    socketService.on("call_ended_insufficient_balance", onEnded);
    socketService.on("call_prepaid_billed", onBilled);
    socketService.on("call_low_balance_warning", onLow);
    socketService.on("gift_received", onGiftReceived);
    socketService.on("gift_sent", onGiftSent);

    if (role === "receiver") {
      onAccepted({
        agora: {
          token: initialToken,
          app_id: initialAppId,
          channel_name: channelName,
          uid: initialUid,
        },
      });
    }

    return () => {
      socketService.off("call_accepted", onAccepted);
      socketService.off("call_rejected", onRejected);
      socketService.off("call_missed", onMissed);
      socketService.off("call_ended", onEnded);
      socketService.off("call_ended_insufficient_balance", onEnded);
      socketService.off("call_prepaid_billed", onBilled);
      socketService.off("call_low_balance_warning", onLow);
      socketService.off("gift_received", onGiftReceived);
      socketService.off("gift_sent", onGiftSent);
      onAcceptedRef.current = null;
      if (role === "receiver") setReceivedCallOnScreen(false);
      clearTimers();
      stopRingtone();
    };
  }, [callId]);

  const toggleMute = async () => {
    const next = !muted;
    setMuted(next);
    try {
      await engineRef.current?.muteLocalAudioStream(next);
    } catch {
      /* ignore */
    }
  };

  const toggleVideo = async () => {
    if (callType !== "VIDEO") return;
    const next = !videoOn;
    setVideoOn(next);
    try {
      await engineRef.current?.muteLocalVideoStream(!next);
    } catch {
      /* ignore */
    }
  };

  const toggleSpeaker = async () => {
    const next = !speaker;
    setSpeaker(next);
    try {
      await engineRef.current?.setEnableSpeakerphone(next);
    } catch {
      /* ignore */
    }
  };

  const switchCamera = async () => {
    if (callType !== "VIDEO") return;
    try {
      await engineRef.current?.switchCamera();
    } catch {
      /* ignore */
    }
  };

  // Caller-side ring supervision.
  //
  // The socket is the fast path, but it cannot be trusted alone: if the
  // connection drops (it was rejected outright until the CORS wildcard fix),
  // the caller would ring until the deadline without ever learning the call had
  // been declined. Polling the server's own record makes the outcome definitive,
  // and distinguishes "declined" from "no answer".
  useEffect(() => {
    if (role !== "caller") return;
    if (!status.startsWith("Ring")) return;

    const deadline = Date.now() + RING_DEADLINE_MS;
    let stopped = false;

    const poll = setInterval(async () => {
      if (stopped || endingRef.current || !statusRef.current.startsWith("Ring")) return;
      try {
        const res = await callsAPI.active();
        const call = res.data?.call;
        // No active call at all means it was withdrawn (cancelled/missed).
        if (!call) {
          stopped = true;
          clearInterval(poll);
          Toast.show({ type: "info", text1: "No answer" });
          await leave({ review: false });
          return;
        }
        if (call.status === "REJECTED") {
          stopped = true;
          clearInterval(poll);
          Toast.show({ type: "info", text1: "Call declined" });
          await leave({ review: false });
          return;
        }
        if (call.status === "MISSED" || call.status === "CANCELLED") {
          stopped = true;
          clearInterval(poll);
          Toast.show({ type: "info", text1: "No answer" });
          await leave({ review: false });
          return;
        }
        // Normally the socket reports this first, and a second report is
        // ignored. Without it, a caller whose socket dropped would keep ringing
        // while the creator waits alone in the call.
        if (call.call_id === callId && call.status === "ACCEPTED" && res.data?.agora) {
          onAcceptedRef.current?.({ agora: res.data.agora });
          return;
        }
      } catch {
        /* transient; keep polling */
      }

      if (Date.now() >= deadline) {
        stopped = true;
        clearInterval(poll);
        Toast.show({ type: "info", text1: "No answer" });
        await leave({ review: false });
      }
    }, 2500);

    return () => {
      stopped = true;
      clearInterval(poll);
    };
  }, [role, status, leave]);

  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");
  const showVideo = callType === "VIDEO" && isAgoraAvailable && mediaReady;

  const insets = useSafeAreaInsets();

  return (
    <View style={styles.root}>
      {showVideo ? (
        <View style={StyleSheet.absoluteFill}>
          {remoteUid != null && RtcSurfaceView ? (
            <RtcSurfaceView style={StyleSheet.absoluteFill} canvas={{ uid: remoteUid }} />
          ) : (
            <LinearGradient colors={[...theme.gradients.call]} style={StyleSheet.absoluteFill} />
          )}
          {videoOn && remoteUid != null && RtcSurfaceView ? (
            <View style={styles.localPip}>
              <RtcSurfaceView style={StyleSheet.absoluteFill} canvas={{ uid: 0 }} zOrderMediaOverlay />
            </View>
          ) : null}
        </View>
      ) : (
        <LinearGradient colors={[...theme.gradients.call]} style={StyleSheet.absoluteFill} />
      )}

      {/* Tap anywhere (outside controls) to toggle the control overlay. */}
      <Pressable style={StyleSheet.absoluteFill} onPress={toggleControls} />

      <View style={styles.overlay} pointerEvents="box-none">
        {controlsVisible ? (
          <>
            <Text style={[styles.brand, { top: insets.top + 12 }]}>{APP_NAME}</Text>
            <Text style={styles.peer}>{peerName}</Text>
            <Text style={styles.status}>{status}</Text>
            <Text style={styles.timer}>
              {mm}:{ss}
            </Text>
            <Text style={styles.meta}>
              {callType} · billed ₹{totalBilled.toFixed(0)}
              {role === "caller"
                ? ` · wallet ₹${balance.toFixed(0)}`
                : earningsBalance != null
                  ? ` · earnings ₹${earningsBalance.toFixed(0)}`
                  : ""}
              {role === "receiver" && giftsTotal > 0 ? ` · gifts ₹${giftsTotal}` : ""}
              {!IS_PROD && !isAgoraAvailable ? " · signaling" : ""}
            </Text>
            {lowBalance && (
              <View style={styles.warn}>
                <Text style={styles.warnText}>Low balance — ₹{balance.toFixed(0)}</Text>
              </View>
            )}
          </>
        ) : (
          <Pressable onPress={toggleControls} style={styles.hiddenHint}>
            <Ionicons name="chevron-up" size={22} color="rgba(255,255,255,0.6)" />
          </Pressable>
        )}

        {reconnecting ? (
          <View style={styles.banner}>
            <Text style={styles.bannerText}>Reconnecting…</Text>
          </View>
        ) : null}

        {controlsVisible ? (
          <View style={[styles.controls, { bottom: Math.max(insets.bottom, 16) + 8 }]}>
            <CircleBtn
              icon={muted ? "mic-off" : "mic"}
              label={muted ? "Unmute" : "Mute"}
              onPress={() => {
                showControlsTemporarily();
                toggleMute();
              }}
            />
            <CircleBtn
              icon={speaker ? "volume-high" : "volume-medium"}
              label={speaker ? "Speaker on" : "Speaker"}
              onPress={() => {
                showControlsTemporarily();
                toggleSpeaker();
              }}
              color={speaker ? "rgba(45,212,191,0.35)" : undefined}
            />
            {callType === "VIDEO" && (
              <>
                <CircleBtn
                  icon={videoOn ? "videocam" : "videocam-off"}
                  label={videoOn ? "Cam off" : "Cam on"}
                  onPress={() => {
                    showControlsTemporarily();
                    toggleVideo();
                  }}
                />
                <CircleBtn
                  icon="camera-reverse"
                  label="Flip"
                  onPress={() => {
                    showControlsTemporarily();
                    switchCamera();
                  }}
                />
              </>
            )}
            {role === "caller" ? (
              <CircleBtn
                icon="gift"
                label="Gift"
                onPress={() => {
                  showControlsTemporarily();
                  if (!isLive) {
                    Toast.show({ type: "info", text1: "Gifts available during live call" });
                    return;
                  }
                  setGiftOpen(true);
                }}
                color="rgba(232,168,124,0.35)"
              />
            ) : (
              <CircleBtn
                icon="sparkles"
                label={earningsSession > 0 ? `₹${earningsSession.toFixed(0)}` : "Gifts"}
                onPress={() =>
                  Toast.show({
                    type: "info",
                    text1:
                      giftsTotal > 0
                        ? `Gifts ₹${giftsTotal} · you earned ₹${earningsSession.toFixed(0)}`
                        : "No gifts yet",
                  })
                }
                color="rgba(232,168,124,0.35)"
              />
            )}
            <CircleBtn icon="call" label="End" onPress={confirmEnd} color={theme.colors.callRed} />
          </View>
        ) : null}
      </View>

      {giftFx.map((g) => (
        <GiftBurst
          key={g.id}
          gift={g}
          onDone={(id) => setGiftFx((prev) => prev.filter((x) => x.id !== id))}
        />
      ))}

      <Modal visible={giftOpen} transparent animationType="slide" onRequestClose={() => setGiftOpen(false)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setGiftOpen(false)}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Send a gift</Text>
            <Text style={styles.sheetHint}>Select an amount or enter a custom amount</Text>
            <View style={styles.giftRow}>
              {GIFT_AMOUNTS.map((a, i) => (
                <Pressable key={a} style={[styles.giftChip, selectedGiftAmount === a && styles.giftChipSelected]} onPress={() => setSelectedGiftAmount(a)}>
                  <Text style={styles.giftIcon}>{GIFT_ICONS[i] || "🎁"}</Text>
                  <Text style={styles.giftAmt}>₹{a}</Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.customAmountContainer}>
              <TextInput
                style={styles.customAmountInput}
                placeholder="Custom amount"
                keyboardType="numeric"
                value={customAmount}
                onChangeText={setCustomAmount}
                placeholderTextColor={theme.colors.textMuted}
              />
              {customAmountError && (
                <Text style={styles.customAmountError}>
                  Please enter a valid amount (minimum ₹1)
                </Text>
              )}
            </View>
            <PrimaryButton
              label={selectedGiftAmount || customAmount ? `Send ₹${selectedGiftAmount || customAmount}` : "Select an amount"}
              onPress={handleSendGift}
              loading={giftSending}
              disabled={!(selectedGiftAmount || customAmount) || giftSending}
              style={{ marginTop: 16 }}
            />
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#0B1F1A" },
  overlay: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  brand: {
    position: "absolute",
    fontFamily: theme.font.display,
    color: "#F7F4EF",
    fontSize: 20,
  },
  peer: { fontSize: 28, fontFamily: theme.font.displayMedium, color: "#fff" },
  status: { color: "rgba(255,255,255,0.7)", marginTop: 8, fontFamily: theme.font.body },
  timer: {
    fontSize: 48,
    fontFamily: theme.font.display,
    color: "#fff",
    marginTop: 24,
    fontVariant: ["tabular-nums"],
  },
  hiddenHint: {
    position: "absolute",
    bottom: 24,
    alignSelf: "center",
    padding: 10,
  },
  meta: { color: theme.colors.accent, marginTop: 8, fontFamily: theme.font.bodySemi, textAlign: "center" },
  warn: {
    marginTop: 16,
    backgroundColor: "rgba(217,119,6,0.25)",
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
  },
  warnText: { color: theme.colors.accent, fontFamily: theme.font.bodyBold },
  banner: {
    position: "absolute",
    top: Platform.OS === "ios" ? 100 : 80,
    backgroundColor: "rgba(217,119,6,0.9)",
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
  },
  giftBanner: {
    position: "absolute",
    top: Platform.OS === "ios" ? 100 : 80,
    backgroundColor: "rgba(15,118,110,0.95)",
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
  },
  bannerText: { color: "#fff", fontFamily: theme.font.bodyBold },
  controls: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 14,
    position: "absolute",
    left: 12,
    right: 12,
    paddingVertical: 16,
    paddingHorizontal: 10,
    borderRadius: 28,
    backgroundColor: "rgba(7,13,12,0.55)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
  },
  circleWrap: { alignItems: "center", gap: 6 },
  circle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
  },
  circleLabel: { color: "rgba(255,255,255,0.8)", fontSize: 11, fontFamily: theme.font.bodySemi },
  localPip: {
    position: "absolute",
    top: Platform.OS === "ios" ? 100 : 80,
    right: 16,
    width: 110,
    height: 160,
    borderRadius: 12,
    overflow: "hidden",
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.4)",
  },
  sheetBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  sheet: {
    backgroundColor: theme.colors.background,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    paddingBottom: 40,
  },
  sheetTitle: {
    fontFamily: theme.font.displayMedium,
    fontSize: 22,
    color: theme.colors.text,
    marginBottom: 6,
  },
  sheetHint: {
    fontFamily: theme.font.body,
    fontSize: 13,
    color: theme.colors.textSecondary,
    marginBottom: 16,
  },
  giftRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  giftChip: {
    backgroundColor: theme.colors.brand,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    minWidth: 72,
    alignItems: "center",
  },
  giftIcon: { fontSize: 20, marginBottom: 4 },
  giftAmt: { color: "#fff", fontFamily: theme.font.bodyBold, fontSize: 16 },
  giftChipSelected: {
    backgroundColor: theme.colors.brandLight,
    borderColor: theme.colors.brand,
  },
  customAmountContainer: {
    marginTop: 16,
  },
  customAmountInput: {
    backgroundColor: theme.colors.background,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontFamily: theme.font.body,
    fontSize: 16,
    color: theme.colors.text,
  },
  customAmountError: {
    color: theme.colors.error,
    fontFamily: theme.font.body,
    fontSize: 12,
    marginTop: 4,
  },
});
