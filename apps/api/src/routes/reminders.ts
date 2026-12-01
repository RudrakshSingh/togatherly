import { createReminderSchema, updateReminderSchema } from "@togetherly/types";
import { parseBody } from "../lib/http.js";
import type { RouteContext } from "./auth.js";

export async function handleReminderRoutes(
  path: string,
  method: string,
  ctx: RouteContext
): Promise<{ status: number; body: unknown } | null> {
  if (path === "/reminders" && method === "GET") {
    const { workspaceId } = await ctx.requireWorkspace();
    const reminders = await ctx.store.listReminders(workspaceId);
    return { status: 200, body: { reminders } };
  }

  if (path === "/reminders" && method === "POST") {
    const { userId, workspaceId } = await ctx.requireWorkspace();
    const input = parseBody(createReminderSchema, ctx.req.body);
    const reminder = await ctx.store.createReminder(workspaceId, userId, input);
    return { status: 201, body: { reminder } };
  }

  const remMatch = /^\/reminders\/([0-9a-fA-F-]{36})$/.exec(path);
  if (remMatch) {
    const reminderId = remMatch[1]!;
    const { userId, workspaceId } = await ctx.requireWorkspace();

    if (method === "PATCH") {
      const input = parseBody(updateReminderSchema, ctx.req.body);
      const reminder = await ctx.store.updateReminder(workspaceId, userId, reminderId, input);
      return { status: 200, body: { reminder } };
    }

    if (method === "DELETE") {
      await ctx.store.deleteReminder(workspaceId, userId, reminderId);
      return { status: 200, body: { ok: true } };
    }
  }

  return null;
}
