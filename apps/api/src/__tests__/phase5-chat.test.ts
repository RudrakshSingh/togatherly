import { describe, expect, it } from "vitest";
import type { ChatMessage, ConversationSummary, MessagePageResponse } from "@togetherly/types";
import { MemoryStore } from "../lib/memory-store.js";
import { createApiHandler } from "../router.js";

async function invoke(
  handler: ReturnType<typeof createApiHandler>,
  method: string,
  path: string,
  options: { token?: string; body?: unknown; query?: Record<string, string> } = {}
) {
  return handler({
    method,
    path: `/api/v1${path}`,
    query: options.query ?? {},
    headers: {
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body,
    clientIp: "127.0.0.1",
  });
}

describe("Phase 5: Chat & Conversations", () => {
  async function setupCoupleWorkspace() {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const u1 = await store.register({
      email: "partner1@example.com",
      password: "password123",
      displayName: "Partner One",
    });
    const u2 = await store.register({
      email: "partner2@example.com",
      password: "password123",
      displayName: "Partner Two",
    });
    const outsider = await store.register({
      email: "outsider@example.com",
      password: "password123",
      displayName: "Outsider",
    });
    const friend = await store.register({
      email: "friend@example.com",
      password: "password123",
      displayName: "Friend",
    });

    await store.createWorkspace(u1.user.id, "Couple Space");
    const inv = await invoke(api, "POST", "/workspaces/invite-codes", { token: u1.accessToken });
    const code = (inv.body as { code: string }).code;
    await invoke(api, "POST", "/workspaces/join", { token: u2.accessToken, body: { code } });

    return { store, api, u1, u2, outsider, friend };
  }

  it("rejects unauthenticated requests to chat endpoints", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const listRes = await invoke(api, "GET", "/conversations");
    expect(listRes.status).toBe(401);

    const directRes = await invoke(api, "POST", "/conversations/direct");
    expect(directRes.status).toBe(401);

    const groupRes = await invoke(api, "POST", "/conversations/groups", {
      body: { name: "Test Group" },
    });
    expect(groupRes.status).toBe(401);
  });

  it("requires a second workspace member for direct conversations and is idempotent", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const solo = await store.register({
      email: "solo@example.com",
      password: "password123",
      displayName: "Solo",
    });
    const partner = await store.register({
      email: "partner@example.com",
      password: "password123",
      displayName: "Partner",
    });
    const noWs = await store.register({
      email: "nows@example.com",
      password: "password123",
      displayName: "No Workspace",
    });

    await store.createWorkspace(solo.user.id, "Solo Space");

    // No workspace -> 403
    const noWsRes = await invoke(api, "POST", "/conversations/direct", { token: noWs.accessToken });
    expect(noWsRes.status).toBe(403);

    // Only 1 member in workspace -> fails
    const soloRes = await invoke(api, "POST", "/conversations/direct", { token: solo.accessToken });
    expect(soloRes.status).toBe(409);

    // Partner joins
    const inv = await invoke(api, "POST", "/workspaces/invite-codes", { token: solo.accessToken });
    const code = (inv.body as { code: string }).code;
    await invoke(api, "POST", "/workspaces/join", { token: partner.accessToken, body: { code } });

    const first = await invoke(api, "POST", "/conversations/direct", { token: solo.accessToken });
    expect(first.status).toBe(200);
    const conv1 = (first.body as { conversation: ConversationSummary }).conversation;
    expect(conv1.type).toBe("direct");
    expect(conv1.members).toHaveLength(2);

    const second = await invoke(api, "POST", "/conversations/direct", { token: partner.accessToken });
    expect(second.status).toBe(200);
    const conv2 = (second.body as { conversation: ConversationSummary }).conversation;
    expect(conv2.id).toBe(conv1.id);
  });

  it("supports message sending, replies, pagination, soft-delete, and read states", async () => {
    const { api, u1, u2, outsider } = await setupCoupleWorkspace();

    const directRes = await invoke(api, "POST", "/conversations/direct", {
      token: u1.accessToken,
    });
    const convId = (directRes.body as { conversation: ConversationSummary }).conversation.id;

    // Send 3 messages from u1
    const msgIds: string[] = [];
    for (const text of ["First message", "Second message", "Third message"]) {
      const sendRes = await invoke(api, "POST", `/conversations/${convId}/messages`, {
        token: u1.accessToken,
        body: { body: text },
      });
      expect(sendRes.status).toBe(201);
      msgIds.push((sendRes.body as { message: ChatMessage }).message.id);
    }

    // u2 sees unreadCount = 3 in conversation list
    const listU2 = await invoke(api, "GET", "/conversations", { token: u2.accessToken });
    expect(listU2.status).toBe(200);
    const u2Conv = (listU2.body as { conversations: ConversationSummary[] }).conversations.find(
      (c) => c.id === convId
    );
    expect(u2Conv?.unreadCount).toBe(3);

    // u2 replies to the first message
    const replyRes = await invoke(api, "POST", `/conversations/${convId}/messages`, {
      token: u2.accessToken,
      body: { body: "Replying to first!", replyToId: msgIds[0] },
    });
    expect(replyRes.status).toBe(201);
    const replyMsg = (replyRes.body as { message: ChatMessage }).message;
    expect(replyMsg.replyTo?.id).toBe(msgIds[0]);
    expect(replyMsg.replyTo?.body).toBe("First message");

    // Pagination: limit=2
    const page1Res = await invoke(api, "GET", `/conversations/${convId}/messages`, {
      token: u2.accessToken,
      query: { limit: "2" },
    });
    expect(page1Res.status).toBe(200);
    const page1 = page1Res.body as MessagePageResponse;
    expect(page1.messages).toHaveLength(2);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextBefore).toBeTruthy();

    const page2Res = await invoke(api, "GET", `/conversations/${convId}/messages`, {
      token: u2.accessToken,
      query: { limit: "2", before: page1.nextBefore! },
    });
    expect(page2Res.status).toBe(200);
    const page2 = page2Res.body as MessagePageResponse;
    expect(page2.messages).toHaveLength(2);
    expect(page2.hasMore).toBe(false);

    // Mark read -> unreadCount drops to 0
    const markRes = await invoke(api, "PATCH", `/conversations/${convId}/read`, {
      token: u2.accessToken,
      body: { lastReadMessageId: replyMsg.id },
    });
    expect(markRes.status).toBe(200);
    expect((markRes.body as { unreadCount: number }).unreadCount).toBe(0);

    // Cannot delete another user's message
    const forbiddenDel = await invoke(
      api,
      "DELETE",
      `/conversations/${convId}/messages/${msgIds[0]}`,
      { token: u2.accessToken }
    );
    expect(forbiddenDel.status).toBe(403);

    // Can soft-delete own message
    const ownDel = await invoke(
      api,
      "DELETE",
      `/conversations/${convId}/messages/${msgIds[0]}`,
      { token: u1.accessToken }
    );
    expect(ownDel.status).toBe(200);
    const deletedMsg = (ownDel.body as { message: ChatMessage }).message;
    expect(deletedMsg.deletedAt).toBeTruthy();
    expect(deletedMsg.body).toBeNull();

    // Non-member cannot access conversation or send messages
    const outsiderGet = await invoke(api, "GET", `/conversations/${convId}`, {
      token: outsider.accessToken,
    });
    expect(outsiderGet.status).toBe(403);

    const outsiderMsgs = await invoke(api, "GET", `/conversations/${convId}/messages`, {
      token: outsider.accessToken,
    });
    expect(outsiderMsgs.status).toBe(403);

    const outsiderSend = await invoke(api, "POST", `/conversations/${convId}/messages`, {
      token: outsider.accessToken,
      body: { body: "Intruder" },
    });
    expect(outsiderSend.status).toBe(403);
  });

  it("manages group conversations, validation, roles, and membership", async () => {
    const { api, u1, u2, friend, outsider } = await setupCoupleWorkspace();

    // Missing name -> 400
    const badGroup = await invoke(api, "POST", "/conversations/groups", {
      token: u1.accessToken,
      body: { name: "   " },
    });
    expect(badGroup.status).toBe(400);

    // Create group with partner
    const createRes = await invoke(api, "POST", "/conversations/groups", {
      token: u1.accessToken,
      body: { name: "Weekend Trip", memberIds: [u2.user.id] },
    });
    expect(createRes.status).toBe(201);
    const group = (createRes.body as { conversation: ConversationSummary }).conversation;
    expect(group.type).toBe("group");
    expect(group.name).toBe("Weekend Trip");
    expect(group.members).toHaveLength(2);

    // Non-admin cannot rename group
    const nonAdminRename = await invoke(api, "PATCH", `/conversations/${group.id}`, {
      token: u2.accessToken,
      body: { name: "Hacked Name" },
    });
    expect(nonAdminRename.status).toBe(403);

    // Admin renames group
    const renameRes = await invoke(api, "PATCH", `/conversations/${group.id}`, {
      token: u1.accessToken,
      body: { name: "Autumn Getaway" },
    });
    expect(renameRes.status).toBe(200);
    expect((renameRes.body as { conversation: ConversationSummary }).conversation.name).toBe(
      "Autumn Getaway"
    );

    // Friend joins the same space first (multi-space isolation requires space membership)
    const friendInv = await invoke(api, "POST", "/workspaces/invite-codes", {
      token: u1.accessToken,
    });
    await invoke(api, "POST", "/workspaces/join", {
      token: friend.accessToken,
      body: { code: (friendInv.body as { code: string }).code },
    });

    // Admin adds friend by email
    const addRes = await invoke(api, "POST", `/conversations/${group.id}/members`, {
      token: u1.accessToken,
      body: { email: friend.user.email, role: "member" },
    });
    expect(addRes.status).toBe(201);
    expect((addRes.body as { conversation: ConversationSummary }).conversation.members).toHaveLength(
      3
    );

    // Promote u2 to admin
    const promoteRes = await invoke(
      api,
      "PATCH",
      `/conversations/${group.id}/members/${u2.user.id}`,
      { token: u1.accessToken, body: { role: "admin" } }
    );
    expect(promoteRes.status).toBe(200);

    // Remove friend
    const removeRes = await invoke(
      api,
      "DELETE",
      `/conversations/${group.id}/members/${friend.user.id}`,
      { token: u1.accessToken }
    );
    expect(removeRes.status).toBe(200);
    expect(
      (removeRes.body as { conversation: ConversationSummary | null }).conversation?.members
    ).toHaveLength(2);

    // Outsider (with own space) cannot see the group
    await invoke(api, "POST", "/workspaces", {
      token: outsider.accessToken,
      body: { name: "Outsider Space" },
    });
    const outsiderList = await invoke(api, "GET", "/conversations", {
      token: outsider.accessToken,
    });
    expect(outsiderList.status).toBe(200);
    expect((outsiderList.body as { conversations: ConversationSummary[] }).conversations).toHaveLength(
      0
    );
  });

  it("enforces privacy preferences for group invites and read receipts", async () => {
    const { store, api, u1, u2 } = await setupCoupleWorkspace();

    store.setUserPrivacyPrefsForTest(u2.user.id, {
      allowGroupInvites: false,
      showReadReceipts: false,
    });

    // Direct conversation read receipts hidden when showReadReceipts=false
    const directRes = await invoke(api, "POST", "/conversations/direct", {
      token: u1.accessToken,
    });
    const directId = (directRes.body as { conversation: ConversationSummary }).conversation.id;

    const sendRes = await invoke(api, "POST", `/conversations/${directId}/messages`, {
      token: u1.accessToken,
      body: { body: "Check read receipt" },
    });
    const msgId = (sendRes.body as { message: ChatMessage }).message.id;

    await invoke(api, "PATCH", `/conversations/${directId}/read`, {
      token: u2.accessToken,
      body: { lastReadMessageId: msgId },
    });

    const msgsForU1 = await invoke(api, "GET", `/conversations/${directId}/messages`, {
      token: u1.accessToken,
    });
    const readStatesForU1 = (msgsForU1.body as MessagePageResponse).readStates;
    expect(readStatesForU1.some((rs) => rs.userId === u2.user.id)).toBe(false);

    // Inviting u2 to a group when allowGroupInvites=false is rejected
    const groupRes = await invoke(api, "POST", "/conversations/groups", {
      token: u1.accessToken,
      body: { name: "Private Club" },
    });
    const groupId = (groupRes.body as { conversation: ConversationSummary }).conversation.id;

    const inviteRes = await invoke(api, "POST", `/conversations/${groupId}/members`, {
      token: u1.accessToken,
      body: { userId: u2.user.id, role: "member" },
    });
    expect(inviteRes.status).toBe(400);
  });

  it("handles consecutive message bursts, long history pagination, and multi-conversation read states", async () => {
    const { api, u1, u2 } = await setupCoupleWorkspace();

    const directRes = await invoke(api, "POST", "/conversations/direct", { token: u1.accessToken });
    const directId = (directRes.body as { conversation: ConversationSummary }).conversation.id;

    const groupRes = await invoke(api, "POST", "/conversations/groups", {
      token: u1.accessToken,
      body: { name: "Fast Switch Group", memberIds: [u2.user.id] },
    });
    const groupId = (groupRes.body as { conversation: ConversationSummary }).conversation.id;

    // Send 35 consecutive messages in direct chat
    const sentIds: string[] = [];
    for (let i = 1; i <= 35; i++) {
      const res = await invoke(api, "POST", `/conversations/${directId}/messages`, {
        token: i % 2 === 0 ? u2.accessToken : u1.accessToken,
        body: { body: `Burst message #${i}` },
      });
      expect(res.status).toBe(201);
      sentIds.push((res.body as { message: ChatMessage }).message.id);
    }

    // Send 3 messages in group chat
    for (let i = 1; i <= 3; i++) {
      const res = await invoke(api, "POST", `/conversations/${groupId}/messages`, {
        token: u1.accessToken,
        body: { body: `Group message #${i}` },
      });
      expect(res.status).toBe(201);
    }

    // Walk all pages of direct chat with limit=15 and verify zero duplicates and full coverage
    const collected: ChatMessage[] = [];
    let before: string | undefined;
    let pages = 0;
    while (true) {
      const pageRes = await invoke(api, "GET", `/conversations/${directId}/messages`, {
        token: u2.accessToken,
        query: { limit: "15", ...(before ? { before } : {}) },
      });
      expect(pageRes.status).toBe(200);
      const page = pageRes.body as MessagePageResponse;
      collected.unshift(...page.messages);
      pages++;
      if (!page.hasMore) break;
      expect(page.nextBefore).toBeTruthy();
      before = page.nextBefore!;
    }

    expect(pages).toBe(3); // 15 + 15 + 5 = 35
    expect(collected).toHaveLength(35);
    expect(new Set(collected.map((m) => m.id)).size).toBe(35);
    expect(collected.map((m) => m.id)).toEqual(sentIds);

    // Mark direct chat read as u2, ensure group chat still has unreadCount = 3
    await invoke(api, "PATCH", `/conversations/${directId}/read`, {
      token: u2.accessToken,
      body: { lastReadMessageId: sentIds[sentIds.length - 1] },
    });

    const convsU2 = await invoke(api, "GET", "/conversations", { token: u2.accessToken });
    expect(convsU2.status).toBe(200);
    const list = (convsU2.body as { conversations: ConversationSummary[] }).conversations;
    expect(list.find((c) => c.id === directId)?.unreadCount).toBe(0);
    expect(list.find((c) => c.id === groupId)?.unreadCount).toBe(3);

    // Marking an older message read must never move the read watermark backwards
    const olderReadRes = await invoke(api, "PATCH", `/conversations/${directId}/read`, {
      token: u2.accessToken,
      body: { lastReadMessageId: sentIds[0] },
    });
    expect(olderReadRes.status).toBe(200);
    const rsBody = olderReadRes.body as { readState: { lastReadMessageId: string }; unreadCount: number };
    expect(rsBody.readState.lastReadMessageId).toBe(sentIds[sentIds.length - 1]);
    expect(rsBody.unreadCount).toBe(0);
  });
});
