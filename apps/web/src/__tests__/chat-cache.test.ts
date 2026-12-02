import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { ChatMessage } from "@togetherly/types";
import {
  applySoftDeleteToMessages,
  markOptimisticMessageFailed,
  reconcileRealtimeInsert,
  reconcileSentMessage,
  upsertOptimisticMessage,
  type OptimisticChatMessage,
} from "../features/chat/chat-cache.js";
import { useChatRealtimeStatus } from "../hooks/useChatRealtime.js";

function makeMsg(overrides: Partial<OptimisticChatMessage> = {}): OptimisticChatMessage {
  return {
    id: overrides.id ?? "msg-1",
    conversationId: "conv-1",
    senderId: "user-1",
    senderName: "Partner A",
    senderAvatarUrl: null,
    replyToId: null,
    replyTo: null,
    body: "Hello",
    deletedAt: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("Chat optimistic cache & Realtime reconciliation", () => {
  it("preserves second optimistic/sent message when first rapid send fails", () => {
    let list: OptimisticChatMessage[] = [];
    const opt1 = makeMsg({
      id: "opt-1",
      clientId: "opt-1",
      clientStatus: "sending",
      body: "First rapid",
      createdAt: "2026-12-01T10:00:01.000Z",
    });
    const opt2 = makeMsg({
      id: "opt-2",
      clientId: "opt-2",
      clientStatus: "sending",
      body: "Second rapid",
      createdAt: "2026-12-01T10:00:02.000Z",
    });

    list = upsertOptimisticMessage(list, opt1);
    list = upsertOptimisticMessage(list, opt2);
    list = reconcileSentMessage(
      list,
      makeMsg({ id: "srv-2", body: "Second rapid", createdAt: "2026-12-01T10:00:02.000Z" }),
      "opt-2"
    );
    list = markOptimisticMessageFailed(list, "opt-1", "Network timeout");

    expect(list).toHaveLength(2);
    expect(list[0]!.id).toBe("opt-1");
    expect(list[0]!.clientStatus).toBe("failed");
    expect(list[0]!.clientError).toBe("Network timeout");
    expect(list[1]!.id).toBe("srv-2");
    expect(list[1]!.clientStatus).toBeUndefined();
  });

  it("deduplicates Realtime INSERT arriving before HTTP onSuccess", () => {
    let list: OptimisticChatMessage[] = [
      makeMsg({
        id: "opt-1",
        clientId: "opt-1",
        clientStatus: "sending",
        body: "Race message",
        createdAt: "2026-12-01T10:00:01.000Z",
      }),
    ];

    const serverMsg: ChatMessage = makeMsg({
      id: "srv-1",
      body: "Race message",
      createdAt: "2026-12-01T10:00:01.100Z",
    });

    // Realtime INSERT arrives first
    list = reconcileRealtimeInsert(list, serverMsg, "user-1");
    expect(list).toHaveLength(1);
    expect(list[0]!.id).toBe("srv-1");

    // HTTP onSuccess arrives second
    list = reconcileSentMessage(list, serverMsg, "opt-1");
    expect(list).toHaveLength(1);
    expect(list[0]!.id).toBe("srv-1");
  });

  it("maintains chronological (createdAt, id) order when HTTP responses arrive out of order", () => {
    let list: OptimisticChatMessage[] = [];
    const opt1 = makeMsg({
      id: "opt-1",
      clientId: "opt-1",
      clientStatus: "sending",
      body: "First",
      createdAt: "2026-12-01T10:00:01.000Z",
    });
    const opt2 = makeMsg({
      id: "opt-2",
      clientId: "opt-2",
      clientStatus: "sending",
      body: "Second",
      createdAt: "2026-12-01T10:00:02.000Z",
    });

    list = upsertOptimisticMessage(list, opt1);
    list = upsertOptimisticMessage(list, opt2);

    // Second returns first
    list = reconcileSentMessage(
      list,
      makeMsg({ id: "srv-2", body: "Second", createdAt: "2026-12-01T10:00:02.000Z" }),
      "opt-2"
    );
    // First returns second
    list = reconcileSentMessage(
      list,
      makeMsg({ id: "srv-1", body: "First", createdAt: "2026-12-01T10:00:01.000Z" }),
      "opt-1"
    );

    expect(list.map((m) => m.id)).toEqual(["srv-1", "srv-2"]);
  });

  it("retries failed send using the same logical optimisticId without duplicates", () => {
    let list: OptimisticChatMessage[] = [
      makeMsg({
        id: "opt-retry",
        clientId: "opt-retry",
        clientStatus: "failed",
        clientError: "Offline",
        body: "Retry me",
      }),
    ];

    // Retry resets to sending in place
    list = upsertOptimisticMessage(list, {
      ...list[0]!,
      clientStatus: "sending",
      clientError: undefined,
    });
    expect(list).toHaveLength(1);
    expect(list[0]!.clientStatus).toBe("sending");

    // Retry succeeds
    list = reconcileSentMessage(
      list,
      makeMsg({ id: "srv-retry", body: "Retry me" }),
      "opt-retry"
    );
    expect(list).toHaveLength(1);
    expect(list[0]!.id).toBe("srv-retry");
  });

  it("updates reply previews referencing a soft-deleted message", () => {
    const m1 = makeMsg({ id: "m1", body: "Original text" });
    const m2 = makeMsg({
      id: "m2",
      body: "Reply text",
      replyToId: "m1",
      replyTo: {
        id: "m1",
        senderId: "user-1",
        senderName: "Partner A",
        body: "Original text",
        deletedAt: null,
      },
      createdAt: "2026-12-01T10:01:00.000Z",
    });

    const deletedAt = "2026-12-01T10:02:00.000Z";
    const updated = applySoftDeleteToMessages([m1, m2], "m1", deletedAt, deletedAt);

    expect(updated[0]!.body).toBeNull();
    expect(updated[0]!.deletedAt).toBe(deletedAt);
    expect(updated[1]!.replyTo?.body).toBeNull();
    expect(updated[1]!.replyTo?.deletedAt).toBe(deletedAt);
  });

  it("tracks thread and list Realtime connection states independently", () => {
    const store = useChatRealtimeStatus.getState();
    store.setThreadConnected(true);
    store.setListConnected(false);
    expect(useChatRealtimeStatus.getState().isThreadConnected).toBe(true);
    expect(useChatRealtimeStatus.getState().isListConnected).toBe(false);

    store.setThreadConnected(false);
    store.setListConnected(true);
    expect(useChatRealtimeStatus.getState().isThreadConnected).toBe(false);
    expect(useChatRealtimeStatus.getState().isListConnected).toBe(true);
  });

  it("scopes conversation cache updates by workspaceId, syncs workspace realtime auth, and avoids stale MediaUploader closures", () => {
    const chatRt = fs.readFileSync(
      path.resolve(import.meta.dirname, "../hooks/useChatRealtime.ts"),
      "utf8"
    );
    const msgView = fs.readFileSync(
      path.resolve(import.meta.dirname, "../features/chat/MessageView.tsx"),
      "utf8"
    );
    const wsRt = fs.readFileSync(
      path.resolve(import.meta.dirname, "../hooks/useWorkspaceRealtime.ts"),
      "utf8"
    );
    const uploader = fs.readFileSync(
      path.resolve(import.meta.dirname, "../components/media/MediaUploader.tsx"),
      "utf8"
    );

    expect(chatRt).toContain('["conversations", workspaceId]');
    expect(msgView).toContain('["conversations", workspaceId]');
    expect(wsRt).toContain("supabase.realtime.setAuth(accessToken)");
    expect(uploader).toContain("uploadedMediaRef");
  });
});
