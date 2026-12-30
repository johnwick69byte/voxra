import { create } from "zustand";
import { chatAPI } from "../services/api";
import { parseServerTime } from "../utils/chatTime";
import { useAuthStore } from "./authStore";

export type ChatMessage = {
  message_id: string;
  conversation_id: string;
  sender_id: string;
  client_message_id?: string | null;
  text: string;
  created_at: string | null;
};

/** A message this phone has written but the server has not confirmed. */
export type OutgoingMessage = {
  clientId: string;
  text: string;
  createdAt: string;
  status: "sending" | "failed";
  error?: string;
  /** The server refused the text itself, so sending it again cannot work. */
  rejected?: boolean;
};

export type ChatThread = {
  messages: ChatMessage[];
  outbox: OutgoingMessage[];
  draft: string;
  /** Cursor for the page before the oldest loaded message. */
  nextBefore: string | null;
  loaded: boolean;
  role: "fan" | "creator";
  peerId: string | null;
  balance: number | null;
  price: number;
};

const EMPTY: ChatThread = {
  messages: [],
  outbox: [],
  draft: "",
  nextBefore: null,
  loaded: false,
  role: "fan",
  peerId: null,
  balance: null,
  price: 1,
};

interface ChatThreadState {
  threads: Record<string, ChatThread>;
  load: (id: string) => Promise<void>;
  loadOlder: (id: string) => Promise<void>;
  receive: (message: ChatMessage) => void;
  setDraft: (id: string, draft: string) => void;
  send: (id: string, text: string) => void;
  retry: (id: string, clientId: string) => void;
  discard: (id: string, clientId: string) => void;
  clear: () => void;
}

const time = (m: ChatMessage) => parseServerTime(m.created_at)?.getTime() ?? 0;

function merge(a: ChatMessage[], b: ChatMessage[]) {
  const byId = new Map(a.map((m) => [m.message_id, m]));
  b.forEach((m) => byId.set(m.message_id, m));
  return [...byId.values()].sort((x, y) => time(x) - time(y));
}

/** Drop outgoing copies of messages that the server already has. */
function settle(outbox: OutgoingMessage[], messages: ChatMessage[]) {
  const known = new Set(messages.map((m) => m.client_message_id).filter(Boolean));
  return outbox.filter((m) => !known.has(m.clientId));
}

function newClientId() {
  return `cmsg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

// One queue for each thread, so quick messages arrive in the order typed.
const queues = new Map<string, Promise<void>>();
const loadingOlder = new Set<string>();
// Bumped on sign-out. A reply to the previous account's request is dropped.
let session = 0;

export const useChatThreadStore = create<ChatThreadState>((set, get) => {
  const update = (id: string, change: (t: ChatThread) => Partial<ChatThread>) =>
    set((state) => {
      const current = state.threads[id] || EMPTY;
      return { threads: { ...state.threads, [id]: { ...current, ...change(current) } } };
    });

  const deliver = async (id: string, clientId: string, startedIn: number) => {
    const item = get().threads[id]?.outbox.find((m) => m.clientId === clientId);
    if (startedIn !== session || !item) return;
    try {
      const res = await chatAPI.send(id, item.text, clientId);
      if (startedIn !== session) return;
      const message: ChatMessage | undefined = res.data?.message;
      update(id, (t) => ({
        messages: message ? merge(t.messages, [message]) : t.messages,
        outbox: t.outbox.filter((m) => m.clientId !== clientId),
        balance: res.data?.balance != null ? Number(res.data.balance) : t.balance,
      }));
    } catch (e: any) {
      if (startedIn !== session) return;
      const status = e?.response?.status;
      const detail = e?.response?.data?.detail;
      update(id, (t) => ({
        // The server is the authority on the balance. Show it as too low.
        balance: status === 402 ? Math.min(t.balance ?? 0, Math.max(t.price - 0.01, 0)) : t.balance,
        outbox: t.outbox.map((m) =>
          m.clientId === clientId
            ? {
                ...m,
                status: "failed" as const,
                rejected: status === 400 || status === 422,
                error:
                  typeof detail === "string" && status < 500
                    ? detail
                    : "Not sent. Check your connection.",
              }
            : m
        ),
      }));
    }
  };

  const enqueue = (id: string, clientId: string) => {
    const startedIn = session;
    const next = (queues.get(id) || Promise.resolve()).then(() => deliver(id, clientId, startedIn));
    queues.set(id, next);
  };

  return {
    threads: {},

    load: async (id) => {
      const startedIn = session;
      const { data } = await chatAPI.messages(id);
      if (startedIn !== session) return;
      const page: ChatMessage[] = data.messages || [];
      update(id, (t) => {
        // Keep the older pages already loaded, unless more than a page arrived
        // since then. Joining those would hide a gap in the history.
        const known = new Set(t.messages.map((m) => m.message_id));
        const joins = page.some((m) => known.has(m.message_id));
        const messages = joins ? merge(t.messages, page) : page;
        return {
          messages,
          outbox: settle(t.outbox, page),
          nextBefore: joins ? t.nextBefore : data.next_before || null,
          loaded: true,
          role: data.role === "creator" ? "creator" : "fan",
          peerId: data.peer_id || t.peerId,
          balance: data.balance != null ? Number(data.balance) : null,
          price: Number(data.message_price || 1),
        };
      });
    },

    loadOlder: async (id) => {
      const before = get().threads[id]?.nextBefore;
      if (!before || loadingOlder.has(id)) return;
      const startedIn = session;
      loadingOlder.add(id);
      try {
        const { data } = await chatAPI.messages(id, { before });
        if (startedIn !== session) return;
        update(id, (t) =>
          // A refresh may have replaced the history while this was loading.
          t.nextBefore === before
            ? { messages: merge(t.messages, data.messages || []), nextBefore: data.next_before || null }
            : {}
        );
      } catch {
        /* scrolling up again retries */
      } finally {
        loadingOlder.delete(id);
      }
    },

    receive: (message) => {
      // Without a loaded page, one live message would look like all of it.
      if (!get().threads[message.conversation_id]?.loaded) return;
      update(message.conversation_id, (t) => ({ messages: merge(t.messages, [message]) }));
    },

    setDraft: (id, draft) => update(id, () => ({ draft })),

    send: (id, text) => {
      const clientId = newClientId();
      update(id, (t) => ({
        outbox: [
          ...t.outbox,
          { clientId, text, createdAt: new Date().toISOString(), status: "sending" },
        ],
      }));
      enqueue(id, clientId);
    },

    // The same client id is sent again, so the server cannot charge twice for
    // a message it did receive.
    retry: (id, clientId) => {
      const item = get().threads[id]?.outbox.find((m) => m.clientId === clientId);
      if (item?.status !== "failed") return;
      update(id, (t) => ({
        outbox: t.outbox.map((m) =>
          m.clientId === clientId ? { ...m, status: "sending" as const, error: undefined } : m
        ),
      }));
      enqueue(id, clientId);
    },

    discard: (id, clientId) =>
      update(id, (t) => ({ outbox: t.outbox.filter((m) => m.clientId !== clientId) })),

    clear: () => {
      session += 1;
      queues.clear();
      set({ threads: {} });
    },
  };
});

export function useChatThread(id: string): ChatThread {
  return useChatThreadStore((s) => s.threads[id]) || EMPTY;
}

// Chats belong to one account.
useAuthStore.subscribe((state, previous) => {
  if (previous.user && state.user?.user_id !== previous.user.user_id) {
    useChatThreadStore.getState().clear();
  }
});
