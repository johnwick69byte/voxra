/**
 * The live call, independent of any screen.
 *
 * Media, timers, billing and socket events belong here, so the call survives
 * leaving the call screen. CallOverlay only draws this state: full screen, as a
 * small window in the app, or as a floating window over other apps.
 *
 * Every async step captures its session and checks `isCurrent` afterwards, so a
 * late reply can never touch a call that has ended or been replaced.
 */
import { AppState, Platform } from "react-native";
import { router } from "expo-router";
import Toast from "react-native-toast-message";
import { callsAPI, creatorsAPI, walletAPI } from "./api";
import { socketService } from "./socket";
import { createAndJoinEngine, isAgoraAvailable, leaveAndDestroy, startCameraPreview } from "./agora";
import { ensureCallPermissions, explainPermissionFailure } from "./permissions";
import { startCallForegroundService, stopCallForegroundService } from "./CallForegroundService";
import { endCallKeepCall } from "./CallKeepService";
import { playRingtone, stopRingtone } from "./ringtone";
import { setReceivedCallOnScreen } from "./incomingCallLaunch";
import {
  ensureBluetoothPermission,
  onCallWindowChanged,
  setPipAllowed,
  setProximity,
} from "./callWindow";
import type { CallScreenParams } from "./callNavigation";
import { useCallStore } from "../store/callStore";
import { IDLE_CALL, ROUTE, useCallSession, type CallSessionState } from "../store/callSessionStore";

const DISCONNECT_GRACE_MS = 20000;
// How long the caller's UI keeps ringing before giving up. The server uses
// CALL_RING_TIMEOUT_SECONDS (45); allow a few extra seconds for the
// call_missed socket event to arrive first.
const RING_DEADLINE_MS = 50000;
const RING_POLL_MS = 2500;

type Agora = { app_id?: string; token?: string; channel_name?: string; uid?: number | string };

type Session = {
  params: CallScreenParams;
  engine: any;
  uid?: number;
  accepted: boolean;
  ending: boolean;
  /** False while the app cannot be seen, in or out of picture-in-picture. */
  visible: boolean;
  billTimer?: ReturnType<typeof setInterval>;
  graceTimer?: ReturnType<typeof setTimeout>;
  ringPoll?: ReturnType<typeof setInterval>;
  cleanup: Array<() => void>;
};

let session: Session | null = null;
let pipSuspended = false;

const get = useCallSession.getState;
const patch = (state: Partial<CallSessionState>) => useCallSession.setState(state);
const isCurrent = (s: Session) => session === s && !s.ending;
const isVideo = (s: Session) => s.params.callType === "VIDEO";

export function hasCall(): boolean {
  return !!session;
}

// ---------------------------------------------------------------- lifecycle

export function startCallSession(raw: CallScreenParams): boolean {
  if (session) return false;
  const params: CallScreenParams = {
    ...raw,
    callType: String(raw.callType || "AUDIO").toUpperCase(),
    channelName: raw.channelName || `channel_${raw.callId}`,
  };
  const s: Session = {
    params,
    engine: null,
    uid: params.agoraUid ? Number(params.agoraUid) : undefined,
    accepted: false,
    ending: false,
    visible: true,
    cleanup: [],
  };
  session = s;
  const video = params.callType === "VIDEO";
  useCallSession.setState({
    ...IDLE_CALL,
    call: params,
    phase: params.role === "caller" ? "ringing" : "connecting",
    videoOn: video,
    route: video ? ROUTE.SPEAKER : ROUTE.EARPIECE,
  });
  useCallStore.getState().setActiveCall(params.callId);

  listen(s);
  syncWindow();
  loadBalances(s);
  loadPeerPicture(s);
  socketService.joinCall(params.callId);

  if (params.role === "caller") {
    playRingtone(true);
    superviseRing(s);
    if (video) {
      s.engine = startCameraPreview(params.agoraAppId || process.env.EXPO_PUBLIC_AGORA_APP_ID || "");
      patch({ previewReady: !!s.engine });
    }
    // Started while the app is on screen: Android will not let a microphone
    // service start later, if the caller leaves before the call is answered.
    startCallForegroundService({
      callId: params.callId,
      peerName: params.peerName,
      callType: params.callType,
    });
  } else {
    onAccepted(s, {
      token: params.agoraToken,
      app_id: params.agoraAppId,
      channel_name: params.channelName,
      uid: params.agoraUid,
    });
  }
  return true;
}

/** Hang up. While ringing this cancels the call for the caller. */
export async function endCall(opts?: { review?: boolean }) {
  const s = session;
  if (!s || s.ending) return;
  const ringing = get().phase === "ringing";
  // Close first: hanging up must feel instant even on a slow network.
  finish(s, { review: opts?.review !== false && !ringing });
  try {
    if (s.params.role === "caller" && ringing) await callsAPI.cancel(s.params.callId);
    else await callsAPI.end(s.params.callId);
  } catch {
    /* already ended, or the server's own checks will end it */
  }
}

function finish(s: Session, opts: { review: boolean }) {
  if (session !== s || s.ending) return;
  s.ending = true;
  if (s.billTimer) clearInterval(s.billTimer);
  if (s.graceTimer) clearTimeout(s.graceTimer);
  if (s.ringPoll) clearInterval(s.ringPoll);
  s.cleanup.forEach((fn) => fn());

  const state = get();
  const seconds = state.liveSince ? Math.round((Date.now() - state.liveSince) / 1000) : 0;
  const spent = useCallStore.getState().totalBilled;
  const { callId, peerName, peerId, peerPicture, role } = s.params;

  // Before anything else shows: the next screen must not appear on a locked phone.
  if (role === "receiver") setReceivedCallOnScreen(false);
  setPipAllowed(false);
  setProximity(false);
  session = null;
  useCallSession.setState(IDLE_CALL);
  useCallStore.getState().reset();

  stopRingtone();
  stopCallForegroundService();
  endCallKeepCall(callId);
  leaveAndDestroy(s.engine);
  s.engine = null;

  if (!opts.review || !state.liveSince) return;
  router.push({
    pathname: "/call-review",
    params: {
      callId,
      peerName,
      peerId,
      peerPicture: peerPicture || "",
      role,
      seconds: String(seconds),
      amount: String(role === "caller" ? spent : state.callEarnings),
      gifts: String(state.giftEarnings),
    },
  });
}

// ------------------------------------------------------------------- window

export function minimizeCall() {
  if (!session) return;
  patch({ view: "mini" });
  syncWindow();
}

export function expandCall() {
  if (!session) return;
  patch({ view: "full" });
  syncWindow();
}

/** Keep native window behaviour in step with the call. */
function syncWindow() {
  const s = session;
  if (!s) return;
  const { view, phase, route } = get();
  setPipAllowed(isVideo(s) && phase !== "ringing" && !pipSuspended);
  setProximity(!isVideo(s) && view === "full" && route === ROUTE.EARPIECE);
  // Only the call itself may show above the lock screen, never the app behind it.
  if (s.params.role === "receiver") setReceivedCallOnScreen(view === "full");
}

/** Opening a payment page must not shrink the app into a floating window. */
export async function withoutPip<T>(task: () => Promise<T>): Promise<T> {
  pipSuspended = true;
  syncWindow();
  try {
    return await task();
  } finally {
    pipSuspended = false;
    syncWindow();
  }
}

/** Never film someone who cannot see that the call is still running. */
function applyCamera(s: Session) {
  if (!isVideo(s)) return;
  try {
    s.engine?.muteLocalVideoStream(!(get().videoOn && s.visible));
    s.engine?.enableLocalVideo?.(get().videoOn && s.visible);
  } catch {
    /* engine is closing */
  }
}

// -------------------------------------------------------------------- media

async function join(s: Session, agora: Agora): Promise<boolean> {
  const video = isVideo(s);
  // Non-interactive: by this point the user has already agreed to the call, so
  // a permission prompt here would be a surprise mid-handshake. Fail loudly.
  const perm = await ensureCallPermissions(video);
  if (!isCurrent(s)) return false;
  if (!perm.granted) {
    explainPermissionFailure(perm);
    return false;
  }
  // Each participant must use its own uid; joining as 0 on both sides makes
  // Agora evict one of them (silent call, no audio).
  const uid = agora.uid != null && agora.uid !== "" ? Number(agora.uid) : s.uid;
  s.uid = uid;
  const engine = await createAndJoinEngine({
    appId: agora.app_id || s.params.agoraAppId || process.env.EXPO_PUBLIC_AGORA_APP_ID || "",
    token: agora.token || s.params.agoraToken || "",
    channelName: agora.channel_name || s.params.channelName,
    uid,
    enableVideo: video,
    engine: s.engine,
    onJoined: () => {
      if (isCurrent(s)) patch({ mediaReady: true, reconnecting: false });
    },
    onRemoteUid: (remoteUid) => {
      if (!isCurrent(s)) return;
      patch({ remoteUid });
      if (remoteUid != null && s.graceTimer) {
        clearTimeout(s.graceTimer);
        s.graceTimer = undefined;
        patch({ reconnecting: false });
        callsAPI.reconnect(s.params.callId).catch(() => {});
      }
    },
    onUserOffline: () => startGrace(s),
    onConnectionLost: () => startGrace(s),
    onAudioRoute: (route) => {
      if (!isCurrent(s) || route < 0) return;
      patch({ route });
      syncWindow();
    },
    onRemoteVideo: (remoteVideoOn) => {
      if (isCurrent(s)) patch({ remoteVideoOn });
    },
    onError: (msg) => {
      if (isCurrent(s) && isAgoraAvailable) Toast.show({ type: "info", text1: msg });
    },
  });
  if (!isCurrent(s)) {
    leaveAndDestroy(engine);
    return false;
  }
  s.engine = engine;
  if (engine) {
    if (get().muted) engine.muteLocalAudioStream(true);
    applyCamera(s);
  } else {
    patch({ mediaReady: true });
  }
  return true;
}

async function onAccepted(s: Session, agora: Agora) {
  // A retried accept must not join twice with the same uid: Agora would evict
  // the first join and the call would go silent.
  if (!isCurrent(s) || s.accepted) return;
  s.accepted = true;
  if (s.ringPoll) clearInterval(s.ringPoll);
  patch({ phase: "connecting" });
  syncWindow();
  await stopRingtone();
  try {
    if (!(await join(s, agora))) {
      if (isCurrent(s)) await endCall({ review: false });
      return;
    }
    if (s.params.role === "caller") {
      const res = await callsAPI.prepaidStart(s.params.callId);
      if (!isCurrent(s)) return;
      if (typeof res.data?.balance === "number") {
        useCallStore.getState().setBilling(res.data.balance, res.data?.total_billed ?? 0);
      }
      // The caller's token is bound to its own uid; re-join if it differs from
      // the one used at accept time.
      const fresh = res.data?.agora;
      if (fresh?.uid != null && Number(fresh.uid) !== Number(s.uid)) {
        await leaveAndDestroy(s.engine);
        s.engine = null;
        if (!(await join(s, fresh))) return;
      }
    }
    if (!isCurrent(s)) return;
    goLive(s);
  } catch (e: any) {
    if (!isCurrent(s)) return;
    Toast.show({
      type: "error",
      text1: "Could not start call",
      text2: e?.response?.data?.detail,
    });
    await endCall({ review: false });
  }
}

function goLive(s: Session) {
  const liveSince = Date.now();
  patch({ phase: "live", liveSince });
  syncWindow();
  startCallForegroundService({
    callId: s.params.callId,
    peerName: s.params.peerName,
    callType: s.params.callType,
    since: liveSince,
  });
  if (s.params.role !== "caller") return;
  // The server loop is the clock; this tick is only a backup.
  s.billTimer = setInterval(() => {
    const minutes = Math.max(1, Math.floor((Date.now() - liveSince) / 60000));
    callsAPI.billMinute(s.params.callId, minutes).catch(() => {});
  }, 60000);
}

function startGrace(s: Session) {
  if (!isCurrent(s) || get().phase !== "live" || s.graceTimer) return;
  patch({ reconnecting: true });
  s.graceTimer = setTimeout(async () => {
    try {
      await callsAPI.handleDisconnect(s.params.callId);
    } catch {
      /* the server has its own timeout */
    }
    finish(s, { review: true });
  }, DISCONNECT_GRACE_MS);
}

// ----------------------------------------------------------------- controls

export function toggleMute() {
  if (!session) return;
  const muted = !get().muted;
  patch({ muted });
  try {
    session.engine?.muteLocalAudioStream(muted);
  } catch {
    /* engine is closing */
  }
}

export function toggleCamera() {
  if (!session || !isVideo(session)) return;
  patch({ videoOn: !get().videoOn });
  applyCamera(session);
}

export function flipCamera() {
  try {
    session?.engine?.switchCamera();
  } catch {
    /* engine is closing */
  }
}

export async function setAudioRoute(route: number) {
  const s = session;
  if (!s) return;
  if (route === ROUTE.BLUETOOTH && !(await ensureBluetoothPermission())) {
    Toast.show({ type: "info", text1: "Allow nearby devices to use Bluetooth" });
    return;
  }
  if (!isCurrent(s)) return;
  try {
    // Agora advises against mixing these two on Android.
    if (Platform.OS === "android") s.engine?.setRouteInCommunicationMode(route);
    else s.engine?.setEnableSpeakerphone(route === ROUTE.SPEAKER);
  } catch {
    return;
  }
  patch({ route });
  syncWindow();
}

export async function sendGift(amount: number) {
  const s = session;
  if (!s) return;
  const res = await callsAPI.gift(s.params.callId, amount);
  // The animation arrives through the gift_sent event, in step with the peer.
  if (isCurrent(s) && typeof res.data?.balance === "number") {
    updateCallBalance(res.data.balance);
  }
}

export function removeGiftFx(id: string) {
  patch({ giftFx: get().giftFx.filter((g) => g.id !== id) });
}

/** After a recharge during a call. Clears the warning when it no longer applies. */
export function updateCallBalance(balance: number) {
  if (!session) return;
  const store = useCallStore.getState();
  if (balance > store.balance) {
    store.setLowBalance(false);
    patch({ minutesLeft: null });
  }
  store.setBilling(balance, store.totalBilled);
}

// ------------------------------------------------------------------- events

function listen(s: Session) {
  const { callId, role } = s.params;
  const on = (event: string, handler: (p: any) => void) => {
    const guarded = (p: any) => {
      if (!isCurrent(s)) return;
      // Events of an earlier call can arrive late.
      if (p?.call_id && p.call_id !== callId) return;
      handler(p || {});
    };
    socketService.on(event, guarded);
    s.cleanup.push(() => socketService.off(event, guarded));
  };
  const close = (text1: string, review: boolean) => {
    Toast.show({ type: "info", text1 });
    finish(s, { review });
  };

  on("call_accepted", (p) => onAccepted(s, p.agora || {}));
  on("call_rejected", () => close("Call declined", false));
  on("call_missed", () => close("No answer", false));
  on("call_ended", () => close("Call ended", true));
  on("call_ended_insufficient_balance", () =>
    close(role === "caller" ? "Call ended: wallet is empty" : "Call ended", true)
  );
  on("call_prepaid_billed", (p) => {
    useCallStore.getState().setBilling(p.balance ?? 0, p.total_billed ?? 0);
    if (role !== "receiver") return;
    patch({
      callEarnings: get().callEarnings + Number(p.earnings || 0),
      ...(p.earnings_balance != null ? { earningsBalance: Number(p.earnings_balance) } : {}),
    });
  });
  on("call_low_balance_warning", (p) => {
    useCallStore.getState().setLowBalance(true);
    patch({ minutesLeft: Number(p.minutes_remaining || 0) });
  });
  const addGift = (amount: number, direction: "sent" | "received") => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    patch({ giftFx: [...get().giftFx.slice(-4), { id, amount, direction }] });
  };
  on("gift_received", (p) => {
    patch({
      giftsTotal: get().giftsTotal + Number(p.amount || 0),
      giftEarnings: get().giftEarnings + Number(p.earnings || 0),
      ...(p.earnings_balance != null ? { earningsBalance: Number(p.earnings_balance) } : {}),
    });
    addGift(Number(p.amount || 0), "received");
  });
  on("gift_sent", (p) => {
    if (typeof p.balance === "number") updateCallBalance(p.balance);
    addGift(Number(p.amount || 0), "sent");
  });

  s.cleanup.push(
    onCallWindowChanged(({ visible, pip }) => {
      if (!isCurrent(s)) return;
      patch({ pip });
      if (s.visible === visible) return;
      s.visible = visible;
      applyCamera(s);
    })
  );

  const appState = AppState.addEventListener("change", (state) => {
    if (state !== "active" || !isCurrent(s)) return;
    socketService.emit("heartbeat");
    // An event may have been missed while the phone was asleep.
    checkServer(s).catch(() => {});
  });
  s.cleanup.push(() => appState.remove());
}

/** The server's record decides whether this call still exists. */
async function checkServer(s: Session) {
  const res = await callsAPI.active();
  if (!isCurrent(s)) return;
  const call = res.data?.call;
  const same = call?.call_id === s.params.callId;
  const ringing = get().phase === "ringing";
  if (!same) {
    if (ringing) Toast.show({ type: "info", text1: "No answer" });
    finish(s, { review: !ringing });
    return;
  }
  if (s.params.role === "receiver") {
    patch({
      giftsTotal: Number(call.gifts_gross || 0),
      giftEarnings: Number(call.gifts_earnings || 0),
      ...(res.data?.earnings_balance != null
        ? { earningsBalance: Number(res.data.earnings_balance) }
        : {}),
    });
  }
  // Normally the socket reports this first, and a second report is ignored.
  // Without it, a caller whose socket dropped would keep ringing while the
  // creator waits alone in the call.
  if (ringing && ["ACCEPTED", "LIVE"].includes(call.status) && res.data?.agora) {
    onAccepted(s, res.data.agora);
  }
}

/**
 * The socket is the fast path, but it cannot be trusted alone: if it drops, the
 * caller would ring until the deadline without learning the outcome.
 */
function superviseRing(s: Session) {
  const deadline = Date.now() + RING_DEADLINE_MS;
  let checking = false;
  s.ringPoll = setInterval(async () => {
    if (!isCurrent(s) || get().phase !== "ringing") return;
    if (Date.now() >= deadline) {
      Toast.show({ type: "info", text1: "No answer" });
      endCall({ review: false });
      return;
    }
    if (checking) return;
    checking = true;
    try {
      await checkServer(s);
    } catch {
      /* transient; keep polling */
    } finally {
      checking = false;
    }
  }, RING_POLL_MS);
}

function loadBalances(s: Session) {
  walletAPI
    .balance()
    .then((r) => {
      if (!isCurrent(s)) return;
      if (s.params.role === "caller") {
        const store = useCallStore.getState();
        const next = Number(r.data?.balance);
        if (!Number.isNaN(next) && store.totalBilled === 0) store.setBilling(next, 0);
      } else {
        const next = Number(r.data?.earnings_balance);
        if (!Number.isNaN(next) && get().earningsBalance == null) patch({ earningsBalance: next });
      }
    })
    .catch(() => {});
}

/** Calls restored after a restart only know the other person's id. */
function loadPeerPicture(s: Session) {
  if (s.params.peerPicture || s.params.role !== "caller" || !s.params.peerId) return;
  creatorsAPI
    .get(s.params.peerId)
    .then((r) => {
      const picture = r.data?.creator?.picture;
      if (!picture || !isCurrent(s)) return;
      s.params = { ...s.params, peerPicture: picture };
      patch({ call: s.params });
    })
    .catch(() => {});
}
