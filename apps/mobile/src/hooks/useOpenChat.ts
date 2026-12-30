import { useCallback, useRef, useState } from "react";
import { useRouter } from "expo-router";
import Toast from "react-native-toast-message";
import { chatAPI } from "../services/api";

/** Open the chat with a creator, creating it the first time. */
export function useOpenChat() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  const openChat = useCallback(
    async (peer: { id: string; name?: string; picture?: string | null }) => {
      if (inFlight.current || !peer.id) return;
      inFlight.current = true;
      setBusy(true);
      try {
        const res = await chatAPI.open(peer.id);
        const conversationId = res.data?.conversation?.conversation_id;
        if (!conversationId) throw new Error("Please try again.");
        router.push({
          pathname: "/chat/[conversationId]",
          params: {
            conversationId,
            peerId: peer.id,
            peerName: peer.name || "",
            peerPicture: peer.picture || "",
          },
        });
      } catch (e: any) {
        Toast.show({
          type: "error",
          text1: "Cannot open chat",
          text2: e?.response?.data?.detail || e.message,
        });
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [router]
  );

  return { openChat, busy };
}
