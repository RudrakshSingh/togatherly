import { createMemorySchema, updateMemorySchema } from "@togetherly/types";
import { parseBody, parsePagination } from "../lib/http.js";
import type { RouteContext } from "./auth.js";

const UUID_PATTERN = "[0-9a-fA-F-]{36}";

export async function handleMemoryRoutes(
  path: string,
  method: string,
  ctx: RouteContext
): Promise<{ status: number; body: unknown } | null> {
  if (path === "/memories" && method === "GET") {
    const { workspaceId } = await ctx.requireWorkspace();
    const { page, limit } = parsePagination(ctx.req.query);
    const result = await ctx.store.listMemories(workspaceId, { page, limit });
    return { status: 200, body: result };
  }

  if (path === "/memories" && method === "POST") {
    const { userId, workspaceId } = await ctx.requireWorkspace();
    const input = parseBody(createMemorySchema, ctx.req.body);
    const memory = await ctx.store.createMemory(workspaceId, userId, input);
    return { status: 201, body: { memory } };
  }

  const memMatch = new RegExp(`^/memories/(${UUID_PATTERN})$`).exec(path);
  if (memMatch) {
    const memoryId = memMatch[1]!;
    const { userId, workspaceId } = await ctx.requireWorkspace();

    if (method === "GET") {
      const memory = await ctx.store.getMemoryById(workspaceId, memoryId);
      return { status: 200, body: { memory } };
    }

    if (method === "PATCH") {
      const input = parseBody(updateMemorySchema, ctx.req.body);
      const memory = await ctx.store.updateMemory(workspaceId, userId, memoryId, input);
      return { status: 200, body: { memory } };
    }

    if (method === "DELETE") {
      const result = await ctx.store.deleteMemory(workspaceId, userId, memoryId);
      return { status: 200, body: result };
    }
  }

  return null;
}
