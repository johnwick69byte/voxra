/**
 * Agora RTC helper — loads native module when available (dev client / EAS build).
 * Expo Go: falls back to signaling-only mode.
 */
import { Platform } from "react-native";
import { callsAPI } from "./api";

let createAgoraRtcEngine: any = null;
let RtcSurfaceView: any = null;
let RtcTextureView: any = null;
let ChannelProfileType: any = {};
let ClientRoleType: any = {};
let isAgoraAvailable = false;

try {
  const Agora = require("react-native-agora");
  createAgoraRtcEngine = Agora.createAgoraRtcEngine;
  RtcSurfaceView = Agora.RtcSurfaceView;
  RtcTextureView = Agora.RtcTextureView;
  ChannelProfileType = Agora.ChannelProfileType || { ChannelProfileCommunication: 0 };
  ClientRoleType = Agora.ClientRoleType || { ClientRoleBroadcaster: 1 };
  isAgoraAvailable = !!createAgoraRtcEngine;
} catch {
  isAgoraAvailable = false;
}

export { isAgoraAvailable, RtcSurfaceView, ChannelProfileType, ClientRoleType };

/**
 * Video view for calls. On Android a TextureView, because the call window is
 * dragged and has rounded corners, which a SurfaceView cannot follow.
 */
export const CallVideoView: any =
  Platform.OS === "android" ? RtcTextureView || RtcSurfaceView : RtcSurfaceView;

export type AgoraJoinParams = {
  appId: string;
  token: string;
  channelName: string;
  uid?: number;
  enableVideo: boolean;
  /** An engine from startCameraPreview, reused so the camera never blinks. */
  engine?: any;
  onRemoteUid?: (uid: number | null) => void;
  onUserOffline?: () => void;
  onConnectionLost?: () => void;
  onJoined?: () => void;
  onError?: (msg: string) => void;
  /** Where the sound comes out. Values are Agora's AudioRoute enum. */
  onAudioRoute?: (route: number) => void;
  /** The other person turned their camera off or on. */
  onRemoteVideo?: (on: boolean) => void;
};

function initEngine(appId: string) {
  const engine = createAgoraRtcEngine();
  engine.initialize({
    appId: appId || process.env.EXPO_PUBLIC_AGORA_APP_ID || "",
    channelProfile: ChannelProfileType.ChannelProfileCommunication ?? 0,
  });
  return engine;
}

/** Show the caller their own camera while the other phone rings. */
export function startCameraPreview(appId: string): any | null {
  if (!isAgoraAvailable || !appId) return null;
  try {
    const engine = initEngine(appId);
    engine.enableVideo();
    engine.startPreview();
    return engine;
  } catch (e) {
    console.warn("[agora] preview failed", e);
    return null;
  }
}

/** Agora warns 30 seconds before the key runs out, so there is time to retry. */
async function renewToken(engine: any, channelName: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await callsAPI.mediaToken(channelName);
      if (res.data?.token) {
        engine.renewToken(res.data.token);
        return;
      }
    } catch (error: any) {
      // 403 means that the call is over.
      if (error?.response?.status === 403) return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
}

export async function createAndJoinEngine(params: AgoraJoinParams) {
  if (!isAgoraAvailable || !createAgoraRtcEngine) {
    params.onError?.("Agora native module unavailable — use a dev/EAS build");
    return null;
  }
  if (!params.appId || params.appId === "DEV_AGORA_APP_ID") {
    params.onError?.("Set AGORA_APP_ID for real media");
    // Still allow join attempt in case client has env app id
  }

  const engine = params.engine || initEngine(params.appId);

  engine.registerEventHandler({
    onJoinChannelSuccess: () => params.onJoined?.(),
    onUserJoined: (_conn: any, uid: number) => params.onRemoteUid?.(uid),
    onUserOffline: () => {
      params.onRemoteUid?.(null);
      params.onUserOffline?.();
    },
    onConnectionStateChanged: (_conn: any, state: number, reason: number) => {
      // 5 = Failed / 3 = Reconnecting patterns vary by SDK — treat Lost (reason network)
      if (state === 5 || reason === 2) params.onConnectionLost?.();
    },
    onAudioRoutingChanged: (route: number) => params.onAudioRoute?.(route),
    onUserMuteVideo: (_conn: any, _uid: number, off: boolean) => params.onRemoteVideo?.(!off),
    // A key lasts 60 minutes. Without a new one the call would drop there.
    onTokenPrivilegeWillExpire: () => renewToken(engine, params.channelName),
    onError: (err: number) => params.onError?.(`Agora error ${err}`),
  });

  await engine.enableAudio();
  // Video calls start on the speaker, audio calls at the ear.
  await engine.setDefaultAudioRouteToSpeakerphone?.(params.enableVideo);
  if (params.enableVideo) {
    await engine.enableVideo();
    await engine.startPreview();
  } else {
    await engine.disableVideo();
  }

  await engine.joinChannel(
    params.token || "",
    params.channelName,
    params.uid ?? 0,
    {
      clientRoleType: ClientRoleType.ClientRoleBroadcaster ?? 1,
      publishMicrophoneTrack: true,
      publishCameraTrack: params.enableVideo,
      autoSubscribeAudio: true,
      autoSubscribeVideo: params.enableVideo,
    }
  );

  return engine;
}

export async function leaveAndDestroy(engine: any) {
  if (!engine) return;
  try {
    await engine.leaveChannel();
  } catch {
    /* ignore */
  }
  try {
    engine.release();
  } catch {
    /* ignore */
  }
}
