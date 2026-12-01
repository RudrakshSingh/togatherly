import { createCalendarEventSchema, updateCalendarEventSchema } from "@togetherly/types";
import { parseBody } from "../lib/http.js";
import type { RouteContext } from "./auth.js";

function firstQuery(val: string | string[] | undefined): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

export async function handleCalendarRoutes(
  path: string,
  method: string,
  ctx: RouteContext
): Promise<{ status: number; body: unknown } | null> {
  if (path === "/calendar" && method === "GET") {
    const { workspaceId } = await ctx.requireWorkspace();
    const from = firstQuery(ctx.req.query.from);
    const to = firstQuery(ctx.req.query.to);
    const data = await ctx.store.listCalendarEvents(workspaceId, { from, to });
    return { status: 200, body: data };
  }

  if (path === "/calendar/events" && method === "POST") {
    const { userId, workspaceId } = await ctx.requireWorkspace();
    const input = parseBody(createCalendarEventSchema, ctx.req.body);
    const event = await ctx.store.createCalendarEvent(workspaceId, userId, input);
    return { status: 201, body: { event } };
  }

  const eventMatch = /^\/calendar\/events\/([0-9a-fA-F-]{36})$/.exec(path);
  if (eventMatch) {
    const eventId = eventMatch[1]!;
    const { userId, workspaceId } = await ctx.requireWorkspace();

    if (method === "PATCH") {
      const input = parseBody(updateCalendarEventSchema, ctx.req.body);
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
