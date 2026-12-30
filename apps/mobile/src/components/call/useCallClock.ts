import { useEffect, useState } from "react";
import { useCallSession } from "../../store/callSessionStore";
import { clock } from "../../utils/money";

/**
 * "4:07" while live, otherwise what the call is doing. Read from the start time
 * rather than counted, so it stays right after the app was in the background.
 */
export function useCallClock(): string {
  const phase = useCallSession((s) => s.phase);
  const since = useCallSession((s) => s.liveSince);
  const reconnecting = useCallSession((s) => s.reconnecting);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!since) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [since]);
  if (reconnecting) return "Reconnecting…";
  if (since) return clock((Date.now() - since) / 1000);
  return phase === "ringing" ? "Ringing…" : "Connecting…";
}
