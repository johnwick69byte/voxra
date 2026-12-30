import { create } from "zustand";
import type { GiftFx } from "../components/GiftBurst";
import type { CallScreenParams } from "../services/callNavigation";

/** Agora's AudioRoute values that matter here. */
export const ROUTE = { EARPIECE: 1, SPEAKER: 3, BLUETOOTH: 5 } as const;

export type CallPhase = "ringing" | "connecting" | "live";

export interface CallSessionState {
  /** Null when there is no call. Everything below describes this call. */
  call: CallScreenParams | null;
  phase: CallPhase;
  /** "mini" is the small window inside the app. */
  view: "full" | "mini";
  /** The whole app is a floating window over other apps. */
  pip: boolean;
  liveSince: number | null;
  mediaReady: boolean;
  /** Own camera is running although the call is not connected yet. */
  previewReady: boolean;
  remoteUid: number | null;
  remoteVideoOn: boolean;
  reconnecting: boolean;
  muted: boolean;
  videoOn: boolean;
  route: number;
  minutesLeft: number | null;
  giftFx: GiftFx[];
  giftsTotal: number;
  giftEarnings: number;
  callEarnings: number;
  earningsBalance: number | null;
}

export const IDLE_CALL: CallSessionState = {
  call: null,
  phase: "ringing",
  view: "full",
  pip: false,
  liveSince: null,
  mediaReady: false,
  previewReady: false,
  remoteUid: null,
  remoteVideoOn: true,
  reconnecting: false,
  muted: false,
  videoOn: false,
  route: ROUTE.EARPIECE,
  minutesLeft: null,
  giftFx: [],
  giftsTotal: 0,
  giftEarnings: 0,
  callEarnings: 0,
  earningsBalance: null,
};

export const useCallSession = create<CallSessionState>(() => IDLE_CALL);

export const isBluetoothRoute = (route: number) => route === ROUTE.BLUETOOTH || route === 10;
