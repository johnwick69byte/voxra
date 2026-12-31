type NotificationData = {
  type?: string;
  creator_id?: string;
  conversation_id?: string;
};

/** The screen a notification is about, or null when it is only a message to read. */
export function notificationTarget(data: NotificationData): string | null {
  const type = data.type || "";
  if (type === "CHAT_MESSAGE") return data.conversation_id ? `/chat/${data.conversation_id}` : "/chat";
  if (type === "creator_online") return data.creator_id ? `/creator/${data.creator_id}` : null;
  if (type === "profile_verified") return "/browse";
  if (type === "profile_rejected") return "/pending-approval";
  if (type.startsWith("withdrawal")) return "/withdraw";
  if (type === "gift_received") return "/earnings";
  if (type === "model_referral_bonus") return "/referral";
  return null;
}
