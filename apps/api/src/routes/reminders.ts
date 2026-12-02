import { createReminderSchema, updateReminderSchema } from "@togetherly/types";
import { ApiError, UUID_PATTERN, parseBody } from "../lib/http.js";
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

  const remMatch = new RegExp(`^/reminders/(${UUID_PATTERN})$`).exec(path);
  if (remMatch) {
    const reminderId = remMatch[1]!;
    const { userId, workspaceId } = await ctx.requireWorkspace();

    if (method === "PATCH") {
      const input = parseBody(updateReminderSchema, ctx.req.body);
      if (Object.keys(input).length === 0) {
        throw new ApiError(400, "VALIDATION_ERROR", "Provide at least one reminder field to update");
      }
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
