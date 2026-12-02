import {
  createWorkspaceSchema,
  joinWorkspaceSchema,
  transferWorkspaceOwnershipSchema,
  updateWorkspaceSchema,
} from "@togetherly/types";
import { WORKSPACE_LIMITS } from "@togetherly/config";
import { ApiError, UUID_PATTERN, parseBody } from "../lib/http.js";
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
  if (path === "/workspaces" && method === "GET") {
    const user = await ctx.requireUser();
    const spaces = await ctx.store.listUserWorkspaces(user.id);
    return { status: 200, body: { spaces } };
  }

  if (path === "/workspaces" && method === "POST") {
    const user = await ctx.requireUser();
    const input = parseBody(createWorkspaceSchema, ctx.req.body);
    const workspace = await ctx.store.createWorkspace(user.id, input);
    const members = await ctx.store.getWorkspaceMembers(workspace.id);
    return { status: 201, body: { workspace, members } };
  }

  if (path === "/workspaces/current" && method === "GET") {
    try {
      const { userId, workspaceId } = await ctx.requireWorkspace();
      const current = await ctx.store.getWorkspaceById(userId, workspaceId);
      return { status: 200, body: current };
    } catch (err) {
      if (err instanceof ApiError && err.code === "NO_WORKSPACE") {
        return { status: 200, body: { workspace: null, members: [] } };
      }
      throw err;
    }
  }

  if (path === "/workspaces/current" && method === "PATCH") {
    const { userId, workspaceId } = await ctx.requireWorkspace();
    const input = parseBody(updateWorkspaceSchema, ctx.req.body);
    if (Object.keys(input).length === 0) {
      throw new ApiError(400, "VALIDATION_ERROR", "Provide at least one space field to update");
    }
    const workspace = await ctx.store.updateWorkspace(workspaceId, userId, input);
    return { status: 200, body: { workspace } };
  }

  if (path === "/workspaces/current" && method === "DELETE") {
    const { userId, workspaceId } = await ctx.requireWorkspace();
    await ctx.store.deleteWorkspace(workspaceId, userId);
    return { status: 200, body: { deleted: true } };
  }

  if (path === "/workspaces/current/leave" && method === "POST") {
    const { userId, workspaceId } = await ctx.requireWorkspace();
    await ctx.store.leaveWorkspace(workspaceId, userId);
    return { status: 200, body: { left: true } };
  }

  if (path === "/workspaces/current/transfer-ownership" && method === "POST") {
    const { userId, workspaceId } = await ctx.requireWorkspace();
    const input = parseBody(transferWorkspaceOwnershipSchema, ctx.req.body);
    const members = await ctx.store.transferWorkspaceOwnership(
      workspaceId,
      userId,
      input.targetUserId
    );
    return { status: 200, body: { members } };
  }

  const removeCurrentMemberMatch = new RegExp(
    `^/workspaces/current/members/(${UUID_PATTERN})$`
  ).exec(path);
  if (removeCurrentMemberMatch && method === "DELETE") {
    const targetUserId = removeCurrentMemberMatch[1]!;
    const { userId, workspaceId } = await ctx.requireWorkspace();
    await ctx.store.removeWorkspaceMember(workspaceId, userId, targetUserId);
    return { status: 200, body: { removed: true } };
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
    const userRate = joinRateLimiter.checkAndConsume(`user:${user.id}`);
    const ipRate = joinRateLimiter.checkAndConsume(`ip:${user.id}:${ctx.req.clientIp}`);
    const rateCheck = !userRate.allowed ? userRate : ipRate;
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

  const membersMatch = new RegExp(`^/workspaces/(${UUID_PATTERN})/members$`).exec(path);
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
