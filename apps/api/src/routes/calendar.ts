import { createCalendarEventSchema, updateCalendarEventSchema } from "@togetherly/types";
import { ApiError, UUID_PATTERN, parseBody } from "../lib/http.js";
import type { RouteContext } from "./auth.js";

function firstQuery(val: string | string[] | undefined): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function handleCalendarRoutes(
  path: string,
  method: string,
  ctx: RouteContext
): Promise<{ status: number; body: unknown } | null> {
  if (path === "/calendar" && method === "GET") {
    const { workspaceId } = await ctx.requireWorkspace();
    const from = firstQuery(ctx.req.query.from);
    const to = firstQuery(ctx.req.query.to);
    if (from && !ISO_DATE_RE.test(from)) {
      throw new ApiError(400, "VALIDATION_ERROR", "Invalid 'from' date format (expected YYYY-MM-DD)");
    }
    if (to && !ISO_DATE_RE.test(to)) {
      throw new ApiError(400, "VALIDATION_ERROR", "Invalid 'to' date format (expected YYYY-MM-DD)");
    }
    const data = await ctx.store.listCalendarEvents(workspaceId, { from, to });
    return { status: 200, body: data };
  }

  if (path === "/calendar/events" && method === "POST") {
    const { userId, workspaceId } = await ctx.requireWorkspace();
    const input = parseBody(createCalendarEventSchema, ctx.req.body);
    const event = await ctx.store.createCalendarEvent(workspaceId, userId, input);
    return { status: 201, body: { event } };
  }

  const eventMatch = new RegExp(`^/calendar/events/(${UUID_PATTERN})$`).exec(path);
  if (eventMatch) {
    const eventId = eventMatch[1]!;
    const { userId, workspaceId } = await ctx.requireWorkspace();

    if (method === "PATCH") {
      const input = parseBody(updateCalendarEventSchema, ctx.req.body);
      if (Object.keys(input).length === 0) {
        throw new ApiError(400, "VALIDATION_ERROR", "Provide at least one event field to update");
      }
      const event = await ctx.store.updateCalendarEvent(workspaceId, userId, eventId, input);
      return { status: 200, body: { event } };
    }

    if (method === "DELETE") {
      await ctx.store.deleteCalendarEvent(workspaceId, userId, eventId);
      return { status: 200, body: { ok: true } };
    }
  }

  return null;
}
