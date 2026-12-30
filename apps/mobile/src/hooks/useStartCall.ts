import { useCallback, useRef, useState } from "react";
import { Alert } from "react-native";
import { useRouter } from "expo-router";
import Toast from "react-native-toast-message";
import { callsAPI, creatorsAPI } from "../services/api";
import { ensureCallDisclaimer } from "../services/callDisclaimer";
import { ensureCallPermissions, explainPermissionFailure } from "../services/permissions";

export type CallType = "AUDIO" | "VIDEO";

/**
 * The one way a fan starts a call. Used by the creator page and by chat, so
 * the policy notice, permissions and availability check cannot differ.
 */
export function useStartCall() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  // The permission dialog and the network round trip both take time. A ref
  // blocks a second tap that lands before `busy` has rendered.
  const inFlight = useRef(false);

  const startCall = useCallback(
    async ({
      creatorId,
      name,
      callType,
      returnTo,
    }: {
      creatorId: string;
      name?: string;
      callType: CallType;
      returnTo?: "chat";
    }) => {
      if (inFlight.current || !creatorId) return;
      inFlight.current = true;
      setBusy(true);
      try {
        const agreed = await ensureCallDisclaimer();
        if (!agreed) return;
        const perm = await ensureCallPermissions(callType === "VIDEO", { interactive: true });
        if (!perm.granted) {
          // Never fail silently -- an unresponsive button is indistinguishable
          // from a broken app.
          explainPermissionFailure(perm);
          return;
        }
        const status = await creatorsAPI.status(creatorId);
        if (!status.data.available || ["DND", "BUSY"].includes(status.data.status)) {
          Alert.alert("Unavailable", status.data.reason || "Creator is not available");
          return;
        }
        const res = await callsAPI.initiate(creatorId, callType);
        router.push({
          pathname: "/call-screen",
          params: {
            callId: res.data.call_id,
            channelName: res.data.channel_name,
            callType,
            role: "caller",
            peerName: name || "Creator",
            peerId: creatorId,
            ...(returnTo ? { returnTo } : {}),
          },
        });
      } catch (e: any) {
        Toast.show({
          type: "error",
          text1: "Cannot start call",
          text2: e?.response?.data?.detail || e.message,
        });
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [router]
  );

  return { startCall, busy };
}
