import { z } from "zod";
import { UUID_PATTERN, parseBody, parsePagination } from "../lib/http.js";
import type { RouteContext } from "./auth.js";

const readSchema = z.object({
  isRead: z.boolean().default(true),
});

export async function handleNotificationRoutes(
  path: string,
  method: string,
  ctx: RouteContext
): Promise<{ status: number; body: unknown } | null> {
  if (path === "/notifications" && method === "GET") {
    const { userId, workspaceId } = await ctx.requireWorkspace();
    const { page, limit } = parsePagination(ctx.req.query);
    const result = await ctx.store.listNotifications(workspaceId, userId, page, limit);
    return { status: 200, body: result };
  }

  if (path === "/notifications/read-all" && method === "POST") {
    const { userId, workspaceId } = await ctx.requireWorkspace();
    const result = await ctx.store.markAllNotificationsRead(workspaceId, userId);
    return { status: 200, body: result };
  }

  const readMatch = new RegExp(`^/notifications/(${UUID_PATTERN})/read$`).exec(path);
  if (readMatch && method === "PATCH") {
    const notificationId = readMatch[1]!;
    const { userId, workspaceId } = await ctx.requireWorkspace();
    const input = parseBody(readSchema, ctx.req.body);
    const notification = await ctx.store.markNotificationRead(
      workspaceId,
      userId,
      notificationId,
      input.isRead
    );
    return { status: 200, body: { notification } };
  }

  return null;
}
