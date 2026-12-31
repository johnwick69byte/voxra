import { useCallStore } from "../store/callStore";
import { cancelCallNotification } from "./IncomingCallService";
import { expandCall, startCallSession } from "./callSession";

export type CallScreenParams = {
  callId: string;
  role: "caller" | "receiver";
  callType: string;
  peerName: string;
  peerId: string;
  channelName: string;
  peerPicture?: string;
  agoraToken?: string;
  agoraAppId?: string;
  agoraUid?: string;
};

/**
 * The single gate into a live call.
 *
 * Accept can arrive from the incoming screen, the lock screen and notification
 * actions. Only one of them may start the call: two Agora engines in one
 * channel would evict each other. The session claims the call synchronously, so
 * a second caller only brings the running call back to full screen.
 *
 * The call is drawn by CallOverlay above whatever screen is open, so nothing is
 * pushed and the user returns to where they were when it ends.
 */
export function openCallScreen(params: CallScreenParams): boolean {
  const callId = String(params.callId || "");
  if (!callId) return false;
  if (!startCallSession(params)) {
    if (useCallStore.getState().activeCallId === callId) expandCall();
    return false;
  }
  const store = useCallStore.getState();
  store.setIncoming(null);
  store.setIncomingOpen(null);
  // A rejection/cancel may have already removed the ring; make sure no stale
  // call notification survives the transition.
  cancelCallNotification(callId).catch(() => {});
  return true;
}

export function buildCallParamsFromActive(data: any): CallScreenParams | null {
  const call = data?.call;
  if (!call?.call_id) return null;
  const role = data?.role === "caller" ? "caller" : "receiver";
  const agora = data?.agora || {};
  return {
    callId: String(call.call_id),
    role,
    callType: String(call.call_type || "AUDIO"),
    peerName: String(
      (role === "caller" ? call.receiver_name : call.caller_name) || "Peer"
    ),
    peerId: String(
      (role === "caller" ? call.receiver_id : call.caller_id) || ""
    ),
    peerPicture: role === "receiver" ? String(call.caller_picture || "") : "",
    channelName: String(call.channel_name || `channel_${call.call_id}`),
    agoraToken: String(agora.token || ""),
    agoraAppId: String(agora.app_id || ""),
    agoraUid: agora.uid != null ? String(agora.uid) : "",
  };
}

export function buildCallParamsFromAccept(args: {
  callId: string;
  callType: string;
  channelName: string;
  peerName: string;
  peerId: string;
  peerPicture?: string;
  response: any;
}): CallScreenParams {
  const agora = args.response?.agora || {};
  return {
    callId: args.callId,
    role: "receiver",
    callType: args.callType,
    peerName: args.peerName,
    peerId: String(args.response?.caller_id || args.peerId || ""),
    peerPicture: args.peerPicture,
    channelName: String(args.response?.channel_name || args.channelName || ""),
    agoraToken: String(agora.token || ""),
    agoraAppId: String(agora.app_id || ""),
    agoraUid: agora.uid != null ? String(agora.uid) : "",
  };
}
