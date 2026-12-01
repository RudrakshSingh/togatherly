import { createWorkspaceSchema, joinWorkspaceSchema } from "@togetherly/types";
import { WORKSPACE_LIMITS } from "@togetherly/config";
import { ApiError, parseBody } from "../lib/http.js";
import {
  generateSixDigitInviteCode,
  hashInviteCode,
  SlidingWindowRateLimiter,
} from "../lib/security.js";
import type { RouteContext } from "./auth.js";

export async function handleWorkspaceRoutes(
  path: string,
  method: string,
  ctx: RouteContext,
  joinRateLimiter: SlidingWindowRateLimiter
): Promise<{ status: number; body: unknown } | null> {
  if (path === "/workspaces" && method === "POST") {
    const user = await ctx.requireUser();
    const input = parseBody(createWorkspaceSchema, ctx.req.body);
    const workspace = await ctx.store.createWorkspace(user.id, input.name);
    const members = await ctx.store.getWorkspaceMembers(workspace.id);
    return { status: 201, body: { workspace, members } };
  }

  if (path === "/workspaces/current" && method === "GET") {
    const user = await ctx.requireUser();
    const current = await ctx.store.getCurrentWorkspace(user.id);
    if (!current) {
      return { status: 200, body: { workspace: null, members: [] } };
    }
    return { status: 200, body: current };
  }

  if (path === "/workspaces/invite-codes" && method === "POST") {
    const { userId, workspaceId } = await ctx.requireWorkspace();
    const code = generateSixDigitInviteCode();
    const codeHash = hashInviteCode(code);
    const expiresAt = new Date(
      Date.now() + WORKSPACE_LIMITS.INVITE_EXPIRY_HOURS * 60 * 60 * 1000
    ).toISOString();

    await ctx.store.createInviteCode(workspaceId, userId, codeHash, expiresAt);
    return {
      status: 201,
      body: {
        code,
        expiresAt,
      },
    };
  }

  if (path === "/workspaces/join" && method === "POST") {
    const user = await ctx.requireUser();
    const limiterKey = `${user.id}:${ctx.req.clientIp}`;
    const rateCheck = joinRateLimiter.checkAndConsume(limiterKey);
    if (!rateCheck.allowed) {
      throw new ApiError(
        429,
        "RATE_LIMITED",
        `Too many invitation attempts. Please wait ${rateCheck.retryAfterSec}s before trying again.`
      );
    }

    const input = parseBody(joinWorkspaceSchema, ctx.req.body);
    const codeHash = hashInviteCode(input.code);
    const workspace = await ctx.store.redeemInviteCode(codeHash, user.id);
    const members = await ctx.store.getWorkspaceMembers(workspace.id);

    return {
      status: 200,
      body: {
        workspace,
        members,
      },
    };
  }

  const membersMatch = /^\/workspaces\/([0-9a-fA-F-]{36})\/members$/.exec(path);
  if (membersMatch && method === "GET") {
    const targetWorkspaceId = membersMatch[1]!;
    const user = await ctx.requireUser();
    const membership = await ctx.store.getWorkspaceMembership(user.id, targetWorkspaceId);
    if (!membership) {
      throw new ApiError(403, "FORBIDDEN", "You do not have access to this workspace");
    }
    const members = await ctx.store.getWorkspaceMembers(targetWorkspaceId);
    return { status: 200, body: { members } };
  }

  return null;
}
