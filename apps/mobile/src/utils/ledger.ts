import type { Ionicons } from "@expo/vector-icons";
import { formatWhenFull } from "./chatTime";
import { rupees } from "./money";

type Kind = "added" | "calls" | "gifts" | "chats" | "withdrawals" | "bonuses";
type Entry = { label: string; kind: Kind; icon: keyof typeof Ionicons.glyphMap; out?: boolean };

const TYPES: Record<string, Entry> = {
  RECHARGE: { label: "Money added", kind: "added", icon: "add" },
  CALL_DEBIT: { label: "Call", kind: "calls", icon: "call", out: true },
  CALL_CREDIT: { label: "Call earnings", kind: "calls", icon: "call" },
  GIFT_DEBIT: { label: "Gift sent", kind: "gifts", icon: "gift", out: true },
  GIFT_CREDIT: { label: "Gift received", kind: "gifts", icon: "gift" },
  GIFT_EARNINGS: { label: "Gift received", kind: "gifts", icon: "gift" },
  CHAT_DEBIT: { label: "Message sent", kind: "chats", icon: "chatbubble", out: true },
  CHAT_CREDIT: { label: "Message earnings", kind: "chats", icon: "chatbubble" },
  WITHDRAW_HOLD: { label: "Withdrawal", kind: "withdrawals", icon: "arrow-up", out: true },
  WITHDRAW_REVERSED: { label: "Withdrawal returned", kind: "withdrawals", icon: "arrow-undo" },
  REFERRAL_BONUS: { label: "Referral bonus", kind: "bonuses", icon: "people" },
  MODEL_REFERRAL_BONUS: { label: "Creator referral bonus", kind: "bonuses", icon: "people" },
};

export const LEDGER_FILTERS: { id: Kind | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "added", label: "Added" },
  { id: "calls", label: "Calls" },
  { id: "gifts", label: "Gifts" },
  { id: "chats", label: "Chats" },
  { id: "withdrawals", label: "Withdrawals" },
  { id: "bonuses", label: "Bonuses" },
];

/** A wallet entry in plain words, with its direction. */
export function describeEntry(tx: any) {
  const type = String(tx.type || "");
  const known = TYPES[type];
  // A recharge is stored at the price paid. The wallet received less, after the fee.
  const raw =
    type === "RECHARGE" && tx.metadata?.credit_amount != null ? Number(tx.metadata.credit_amount) : Number(tx.amount);
  const out = known ? !!known.out : raw < 0 || /DEBIT|HOLD/.test(type);
  const words = type.replace(/_/g, " ").toLowerCase();
  return {
    label: known?.label || words.charAt(0).toUpperCase() + words.slice(1) || "Wallet entry",
    kind: known?.kind,
    icon: known?.icon || ("swap-vertical" as const),
    out,
    amount: `${out ? "−" : "+"}${rupees(Math.abs(raw || 0))}`,
    when: formatWhenFull(tx.created_at),
  };
}
