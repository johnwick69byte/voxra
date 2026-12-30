import type { Ionicons } from "@expo/vector-icons";
import { formatClock, formatDay, parseServerTime } from "./chatTime";

export type CallRecord = {
  call_id: string;
  caller_id: string;
  receiver_id: string;
  peer_id?: string;
  peer_name?: string;
  peer_picture?: string | null;
  call_type?: string;
  status?: string;
  created_at?: string;
  duration_seconds?: number;
  total_amount?: number;
  model_earnings?: number;
};

const NOT_CONNECTED: Record<string, [outgoing: string, incoming: string]> = {
  MISSED: ["No answer", "Missed call"],
  CANCELLED: ["Cancelled", "Missed call"],
  REJECTED: ["Declined", "You declined"],
};

/** What happened, from the point of view of the person reading it. */
export function describeCall(call: CallRecord, outgoing: boolean) {
  const reason = NOT_CONNECTED[call.status || ""];
  const seconds = call.duration_seconds || 0;
  const minutes = Math.floor(seconds / 60);
  const duration = minutes ? `${minutes} min${seconds % 60 ? ` ${seconds % 60} sec` : ""}` : `${seconds} sec`;
  const icon: keyof typeof Ionicons.glyphMap = call.call_type === "VIDEO" ? "videocam" : "call";
  return {
    icon,
    connected: !reason && seconds > 0,
    missed: !outgoing && (call.status === "MISSED" || call.status === "CANCELLED"),
    text: reason ? reason[outgoing ? 0 : 1] : seconds > 0 ? duration : "Not connected",
  };
}

export function callDay(call: CallRecord): string {
  const date = parseServerTime(call.created_at);
  return date ? formatDay(date) : "";
}

export function callClock(call: CallRecord): string {
  return formatClock(parseServerTime(call.created_at));
}
