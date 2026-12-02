import {
  ApiError,
  buildCorsHeaders,
  errorToResponse,
  extractBearerToken,
  getHeader,
  isValidUuid,
  type ApiRequest,
  type ApiResponse,
} from "./lib/http.js";
import { SlidingWindowRateLimiter } from "./lib/security.js";
import type { TogetherlyStore } from "./lib/store.js";
import { handleActivityRoutes, handleAnalyticsRoutes } from "./routes/activity-analytics.js";
import { handleAuthRoutes, type RouteContext } from "./routes/auth.js";
import { handleCalendarRoutes } from "./routes/calendar.js";
import { handleChatRoutes } from "./routes/chat.js";
import { handleMediaRoutes } from "./routes/media.js";
import { handleMemoryRoutes } from "./routes/memories.js";
import { handleExpenseRoutes } from "./routes/expenses.js";
import { handleNotificationRoutes } from "./routes/notifications.js";
import { handleReminderRoutes } from "./routes/reminders.js";
import { handleTaskRoutes } from "./routes/tasks.js";
import { handleWorkspaceRoutes } from "./routes/workspaces.js";

function normalizeApiPath(rawPath: string): string {
  let clean = rawPath.split("?")[0] ?? "/";
  if (clean.startsWith("/api/v1")) {
    clean = clean.slice("/api/v1".length);
  }
  if (!clean.startsWith("/")) {
    clean = `/${clean}`;
  }
  if (clean.length > 1 && clean.endsWith("/")) {
    clean = clean.slice(0, -1);
  }
  return clean || "/";
}

export interface RouterOptions {
  joinRateLimiter?: SlidingWindowRateLimiter;
}

export function createApiHandler(store: TogetherlyStore, options: RouterOptions = {}) {
  const joinRateLimiter = options.joinRateLimiter ?? new SlidingWindowRateLimiter();

  return async function handleApiRequest(req: ApiRequest): Promise<ApiResponse> {
    const origin = getHeader(req.headers, "origin");
    const corsHeaders = buildCorsHeaders(origin);
    const method = req.method.toUpperCase();

    if (method === "OPTIONS") {
      return { status: 204, headers: corsHeaders, body: null };
    }

    const path = normalizeApiPath(req.path);

    if (path === "/health" && method === "GET") {
      return {
        status: 200,
        headers: corsHeaders,
        body: { ok: true, service: "togetherly-api", timestamp: new Date().toISOString() },
      };
    }

    const accessToken = extractBearerToken(req.headers);
    let cachedUser: Awaited<ReturnType<TogetherlyStore["authenticate"]>> | null = null;
    let cachedUserId: string | null = null;
    let cachedWorkspace: { userId: string; workspaceId: string } | null = null;

    const requireUser = async () => {
      if (cachedUser) return cachedUser;
      if (!accessToken) {
        throw new ApiError(401, "UNAUTHORIZED", "Authentication required");
      }
      cachedUser = await store.authenticate(accessToken);
      cachedUserId = cachedUser.id;
      return cachedUser;
    };

    const requestedWorkspaceId = getHeader(req.headers, "x-workspace-id")?.trim() || null;

    const requireWorkspace = async () => {
      if (cachedWorkspace) return cachedWorkspace;
      let userId = cachedUser?.id ?? cachedUserId;
      if (!userId) {
        if (!accessToken) {
          throw new ApiError(401, "UNAUTHORIZED", "Authentication required");
        }
        userId = await store.authenticateUserId(accessToken);
        cachedUserId = userId;
      }

      if (requestedWorkspaceId) {
        if (!isValidUuid(requestedWorkspaceId)) {
          throw new ApiError(400, "INVALID_WORKSPACE_ID", "Invalid space identifier");
        }
        const membership = await store.getWorkspaceMembership(userId, requestedWorkspaceId);
        if (!membership) {
          throw new ApiError(403, "FORBIDDEN", "You are not a member of this space");
        }
        cachedWorkspace = { userId, workspaceId: requestedWorkspaceId };
        return cachedWorkspace;
      }

      const workspaceId = await store.getCurrentWorkspaceId(userId);
      if (!workspaceId) {
        throw new ApiError(403, "NO_WORKSPACE", "Create or join a shared space first");
      }
      cachedWorkspace = { userId, workspaceId };
      return cachedWorkspace;
    };

    const ctx: RouteContext = {
      req,
      store,
      accessToken,
      requireUser,
      requireWorkspace,
    };

    try {
      const result =
        (await handleAuthRoutes(path, method, ctx)) ??
        (await handleWorkspaceRoutes(path, method, ctx, joinRateLimiter)) ??
        (await handleTaskRoutes(path, method, ctx)) ??
        (await handleCalendarRoutes(path, method, ctx)) ??
        (await handleReminderRoutes(path, method, ctx)) ??
        (await handleNotificationRoutes(path, method, ctx)) ??
        (await handleActivityRoutes(path, method, ctx)) ??
        (await handleChatRoutes(path, method, ctx)) ??
        (await handleMediaRoutes(path, method, ctx)) ??
        (await handleMemoryRoutes(path, method, ctx)) ??
        (await handleExpenseRoutes(path, method, ctx)) ??
        (await handleAnalyticsRoutes(path, method, ctx));

      if (!result) {
        throw new ApiError(404, "NOT_FOUND", `Route not found: ${method} ${path}`);
      }

      return {
        status: result.status,
        headers: corsHeaders,
        body: result.body,
      };
    } catch (err) {
      return errorToResponse(err, corsHeaders);
    }
  };
}
