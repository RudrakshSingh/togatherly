import { parsePagination } from "../lib/http.js";
import type { RouteContext } from "./auth.js";

export async function handleActivityRoutes(
  path: string,
  method: string,
  ctx: RouteContext
): Promise<{ status: number; body: unknown } | null> {
  if (path === "/activity" && method === "GET") {
    const { workspaceId } = await ctx.requireWorkspace();
    const { page, limit } = parsePagination(ctx.req.query);
    const result = await ctx.store.listActivity(workspaceId, page, limit);
    return { status: 200, body: result };
  }

  return null;
}

export async function handleAnalyticsRoutes(
  path: string,
  method: string,
  ctx: RouteContext
): Promise<{ status: number; body: unknown } | null> {
  if (path === "/analytics/weekly" && method === "GET") {
    const { workspaceId } = await ctx.requireWorkspace();
    const analytics = await ctx.store.getWeeklyAnalytics(workspaceId);
    return { status: 200, body: analytics };
  }

  return null;
}
