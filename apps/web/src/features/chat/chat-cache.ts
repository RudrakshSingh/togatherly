import type { ChatMessage } from "@togetherly/types";

export interface OptimisticChatMessage extends ChatMessage {
  clientId?: string;
  clientStatus?: "sending" | "failed";
  clientError?: string;
}

export function compareMessagesChronological(a: ChatMessage, b: ChatMessage): number {
  const diff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (diff !== 0) return diff;
  return a.id.localeCompare(b.id);
}

export function sortMessagesChronological<T extends ChatMessage>(messages: T[]): T[] {
  return [...messages].sort(compareMessagesChronological);
}

export function upsertOptimisticMessage(
  messages: OptimisticChatMessage[],
  optimisticMsg: OptimisticChatMessage
): OptimisticChatMessage[] {
  const key = optimisticMsg.clientId ?? optimisticMsg.id;
  const idx = messages.findIndex((m) => m.id === key || m.clientId === key);
  if (idx >= 0) {
    const next = [...messages];
    next[idx] = optimisticMsg;
    return sortMessagesChronological(next);
  }
  return sortMessagesChronological([...messages, optimisticMsg]);
}

export function markOptimisticMessageFailed(
  messages: OptimisticChatMessage[],
  optimisticId: string,
  errorMessage: string
): OptimisticChatMessage[] {
  return messages.map((m) =>
    m.id === optimisticId || m.clientId === optimisticId
      ? { ...m, clientStatus: "failed", clientError: errorMessage }
      : m
  );
}

export function reconcileSentMessage(
  messages: OptimisticChatMessage[],
  serverMessage: ChatMessage,
  optimisticId: string
): OptimisticChatMessage[] {
  const filtered = messages.filter(
    (m) => m.id !== optimisticId && m.clientId !== optimisticId && m.id !== serverMessage.id
  );
  return sortMessagesChronological([...filtered, serverMessage]);
}

export function reconcileRealtimeInsert(
  messages: OptimisticChatMessage[],
  incoming: ChatMessage,
  currentUserId: string | undefined
): OptimisticChatMessage[] {
  if (messages.some((m) => m.id === incoming.id)) {
    return messages;
  }

  // Match against an in-flight optimistic message from the current user to avoid duplicate flicker
  if (incoming.senderId && incoming.senderId === currentUserId) {
    const matchIdx = messages.findIndex(
      (m) =>
        m.clientStatus === "sending" &&
        m.body === incoming.body &&
        (m.replyToId ?? null) === (incoming.replyToId ?? null)
    );
    if (matchIdx >= 0) {
      const next = [...messages];
      next[matchIdx] = incoming;
      return sortMessagesChronological(next);
    }
  }

  return sortMessagesChronological([...messages, incoming]);
}

export function applySoftDeleteToMessages<T extends ChatMessage>(
  messages: T[],
  messageId: string,
  deletedAt: string,
  updatedAt: string
): T[] {
  return messages.map((m) => {
    let updated = m;
    if (m.id === messageId) {
      updated = { ...updated, body: null, deletedAt, updatedAt, attachments: undefined };
    }
    if (m.replyTo?.id === messageId) {
      updated = {
        ...updated,
        replyTo: { ...m.replyTo, body: null, deletedAt },
      };
    }
    return updated;
  });
}
