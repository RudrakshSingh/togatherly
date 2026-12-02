import { deleteAccountSchema, loginSchema, registerSchema, updateProfileSchema } from "@togetherly/types";
import { ApiError, parseBody, type ApiRequest } from "../lib/http.js";
import type { TogetherlyStore } from "../lib/store.js";

export interface RouteContext {
  req: ApiRequest;
  store: TogetherlyStore;
  accessToken: string | null;
  requireUser: () => Promise<{ id: string; email: string; displayName: string; avatarUrl: string | null }>;
  requireWorkspace: () => Promise<{ userId: string; workspaceId: string }>;
}

export async function handleAuthRoutes(
  path: string,
  method: string,
  ctx: RouteContext
): Promise<{ status: number; body: unknown } | null> {
  if (path === "/auth/register" && method === "POST") {
    const input = parseBody(registerSchema, ctx.req.body);
    const result = await ctx.store.register(input);
    return { status: result.confirmationRequired ? 202 : 201, body: result };
  }

  if (path === "/auth/login" && method === "POST") {
    const input = parseBody(loginSchema, ctx.req.body);
    const session = await ctx.store.login(input);
    return { status: 200, body: session };
  }

  if (path === "/auth/logout" && method === "POST") {
    if (ctx.accessToken) {
      await ctx.store.logout(ctx.accessToken);
    }
    return { status: 200, body: { ok: true } };
  }

  if (path === "/auth/me" && method === "GET") {
    const user = await ctx.requireUser();
    const spaces = await ctx.store.listUserWorkspaces(user.id);
    let workspaceData: { workspace: unknown; members: unknown[] } | null = null;
    try {
      const { workspaceId } = await ctx.requireWorkspace();
      workspaceData = await ctx.store.getWorkspaceById(user.id, workspaceId);
    } catch (err) {
      if (err instanceof ApiError && err.code === "NO_WORKSPACE") {
        workspaceData = await ctx.store.getCurrentWorkspace(user.id);
      } else {
        throw err;
      }
    }
    return {
      status: 200,
      body: {
        user,
        workspace: workspaceData?.workspace ?? null,
        members: workspaceData?.members ?? [],
        spaces,
      },
    };
  }

  if (path === "/auth/profile" && method === "PATCH") {
    const user = await ctx.requireUser();
    const input = parseBody(updateProfileSchema, ctx.req.body);
    if (input.displayName === undefined && input.avatarUrl === undefined) {
      throw new ApiError(400, "VALIDATION_ERROR", "Provide at least one profile field to update");
    }
    const updated = await ctx.store.updateProfile(user.id, input);
    return { status: 200, body: { user: updated } };
  }

  if (path === "/account" && method === "DELETE") {
    const user = await ctx.requireUser();
    const input = parseBody(deleteAccountSchema, ctx.req.body);
    const result = await ctx.store.deleteAccount(user.id, ctx.accessToken, input);
    return { status: 200, body: result };
  }

  return null;
}
