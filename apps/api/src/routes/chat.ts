import { CHAT_LIMITS } from "@togetherly/config";
import {
  addConversationMemberSchema,
  createGroupConversationSchema,
  markConversationReadSchema,
  sendMessageSchema,
  updateConversationMemberRoleSchema,
  updateConversationSchema,
} from "@togetherly/types";
import { ApiError, parseBody } from "../lib/http.js";
import type { RouteContext } from "./auth.js";

function firstQuery(val: string | string[] | undefined): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

const UUID_PATTERN = "[0-9a-fA-F-]{36}";

export async function handleChatRoutes(
  path: string,
  method: string,
  ctx: RouteContext
): Promise<{ status: number; body: unknown } | null> {
  if (path === "/conversations" && method === "GET") {
    const user = await ctx.requireUser();
    const conversations = await ctx.store.listConversations(user.id);
    return { status: 200, body: { conversations } };
  }

  if (path === "/conversations/direct" && method === "POST") {
    const { userId, workspaceId } = await ctx.requireWorkspace();
    const conversation = await ctx.store.getOrCreateDirectConversation(workspaceId, userId);
    return { status: 200, body: { conversation } };
  }

  if (path === "/conversations/groups" && method === "POST") {
    const user = await ctx.requireUser();
    const input = parseBody(createGroupConversationSchema, ctx.req.body);
    const conversation = await ctx.store.createGroupConversation(user.id, input);
    return { status: 201, body: { conversation } };
  }

  const convMatch = new RegExp(`^/conversations/(${UUID_PATTERN})$`).exec(path);
  if (convMatch) {
    const conversationId = convMatch[1]!;
    const user = await ctx.requireUser();

    if (method === "GET") {
      const data = await ctx.store.getConversationById(conversationId, user.id);
      return { status: 200, body: data };
    }

    if (method === "PATCH") {
      const input = parseBody(updateConversationSchema, ctx.req.body);
      const conversation = await ctx.store.updateConversation(conversationId, user.id, input);
      return { status: 200, body: { conversation } };
    }
  }

  const membersMatch = new RegExp(`^/conversations/(${UUID_PATTERN})/members$`).exec(path);
  if (membersMatch && method === "POST") {
    const conversationId = membersMatch[1]!;
    const user = await ctx.requireUser();
    const input = parseBody(addConversationMemberSchema, ctx.req.body);
    const conversation = await ctx.store.addConversationMember(conversationId, user.id, input);
    return { status: 201, body: { conversation } };
  }

  const memberMatch = new RegExp(
    `^/conversations/(${UUID_PATTERN})/members/(${UUID_PATTERN})$`
  ).exec(path);
  if (memberMatch) {
    const conversationId = memberMatch[1]!;
    const targetUserId = memberMatch[2]!;
    const user = await ctx.requireUser();

    if (method === "PATCH") {
      const input = parseBody(updateConversationMemberRoleSchema, ctx.req.body);
      const conversation = await ctx.store.updateConversationMemberRole(
        conversationId,
        user.id,
        targetUserId,
        input.role
      );
      return { status: 200, body: { conversation } };
    }

    if (method === "DELETE") {
      const result = await ctx.store.removeConversationMember(conversationId, user.id, targetUserId);
      return { status: 200, body: result };
    }
  }

  const messagesMatch = new RegExp(`^/conversations/(${UUID_PATTERN})/messages$`).exec(path);
  if (messagesMatch) {
    const conversationId = messagesMatch[1]!;
    const user = await ctx.requireUser();

    if (method === "GET") {
      const rawLimit = firstQuery(ctx.req.query.limit);
      let limit: number = CHAT_LIMITS.MESSAGE_PAGE_SIZE;
      if (rawLimit !== undefined) {
        const parsedLimit = Number.parseInt(rawLimit, 10);
        if (!Number.isFinite(parsedLimit) || parsedLimit < 1) {
          throw new ApiError(400, "VALIDATION_ERROR", "Invalid limit query parameter");
        }
        limit = Math.min(CHAT_LIMITS.MAX_MESSAGE_PAGE_SIZE, parsedLimit);
      }

      const before = firstQuery(ctx.req.query.before);
      const page = await ctx.store.listMessages(conversationId, user.id, {
        limit,
        ...(before ? { before } : {}),
      });
      return { status: 200, body: page };
    }

    if (method === "POST") {
      const input = parseBody(sendMessageSchema, ctx.req.body);
      const message = await ctx.store.sendMessage(conversationId, user.id, input);
      return { status: 201, body: { message } };
    }
  }

  const messageMatch = new RegExp(
    `^/conversations/(${UUID_PATTERN})/messages/(${UUID_PATTERN})$`
  ).exec(path);
  if (messageMatch && method === "DELETE") {
    const conversationId = messageMatch[1]!;
    const messageId = messageMatch[2]!;
    const user = await ctx.requireUser();
    const message = await ctx.store.deleteMessage(conversationId, user.id, messageId);
    return { status: 200, body: { message } };
  }

  const readMatch = new RegExp(`^/conversations/(${UUID_PATTERN})/read$`).exec(path);
  if (readMatch && method === "PATCH") {
    const conversationId = readMatch[1]!;
    const user = await ctx.requireUser();
    const input = parseBody(markConversationReadSchema, ctx.req.body);
    const result = await ctx.store.markConversationRead(conversationId, user.id, input);
    return { status: 200, body: result };
  }

  return null;
}
