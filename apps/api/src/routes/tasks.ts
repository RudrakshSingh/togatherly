import {
  completeTaskSchema,
  createCommentSchema,
  createTaskSchema,
  TaskPrioritySchema,
  TaskStatusSchema,
  updateTaskSchema,
} from "@togetherly/types";
import { ApiError, parseBody, parsePagination } from "../lib/http.js";
import type { RouteContext } from "./auth.js";

function firstQuery(val: string | string[] | undefined): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

export async function handleTaskRoutes(
  path: string,
  method: string,
  ctx: RouteContext
): Promise<{ status: number; body: unknown } | null> {
  if (path === "/tasks" && method === "GET") {
    const { workspaceId } = await ctx.requireWorkspace();
    const { page, limit } = parsePagination(ctx.req.query);

    const rawStatus = firstQuery(ctx.req.query.status);
    let status: ReturnType<typeof TaskStatusSchema.parse> | undefined;
    if (rawStatus) {
      const parsedStatus = TaskStatusSchema.safeParse(rawStatus);
      if (!parsedStatus.success) {
        throw new ApiError(400, "VALIDATION_ERROR", "Invalid task status filter");
      }
      status = parsedStatus.data;
    }

    const rawPriority = firstQuery(ctx.req.query.priority);
    let priority: ReturnType<typeof TaskPrioritySchema.parse> | undefined;
    if (rawPriority) {
      const parsedPriority = TaskPrioritySchema.safeParse(rawPriority);
      if (!parsedPriority.success) {
        throw new ApiError(400, "VALIDATION_ERROR", "Invalid task priority filter");
      }
      priority = parsedPriority.data;
    }

    const rawDue = firstQuery(ctx.req.query.dueFilter);
    const dueFilter =
      rawDue === "today" || rawDue === "upcoming" || rawDue === "overdue" || rawDue === "all"
        ? rawDue
        : undefined;

    const rawSortBy = firstQuery(ctx.req.query.sortBy);
    const sortBy =
      rawSortBy === "due_date" || rawSortBy === "priority" || rawSortBy === "created_at"
        ? rawSortBy
        : "due_date";

    const rawOrder = firstQuery(ctx.req.query.sortOrder);
    const sortOrder = rawOrder === "desc" ? "desc" : "asc";

    const result = await ctx.store.listTasks(workspaceId, {
      status,
      priority,
      assigneeId: firstQuery(ctx.req.query.assigneeId),
      category: firstQuery(ctx.req.query.category),
      dueFilter,
      search: firstQuery(ctx.req.query.search),
      sortBy,
      sortOrder,
      page,
      limit,
    });
    return { status: 200, body: result };
  }

  if (path === "/tasks" && method === "POST") {
    const { userId, workspaceId } = await ctx.requireWorkspace();
    const input = parseBody(createTaskSchema, ctx.req.body);
    const task = await ctx.store.createTask(workspaceId, userId, input);
    return { status: 201, body: { task } };
  }

  const singleMatch = /^\/tasks\/([0-9a-fA-F-]{36})$/.exec(path);
  if (singleMatch) {
    const taskId = singleMatch[1]!;
    const { userId, workspaceId } = await ctx.requireWorkspace();

    if (method === "GET") {
      const detail = await ctx.store.getTaskById(workspaceId, taskId);
      if (!detail) throw new ApiError(404, "TASK_NOT_FOUND", "Task not found");
      return { status: 200, body: detail };
    }

    if (method === "PATCH") {
      const input = parseBody(updateTaskSchema, ctx.req.body);
      const task = await ctx.store.updateTask(workspaceId, userId, taskId, input);
      return { status: 200, body: { task } };
    }

    if (method === "DELETE") {
      await ctx.store.deleteTask(workspaceId, userId, taskId);
      return { status: 200, body: { ok: true } };
    }
  }

  const completeMatch = /^\/tasks\/([0-9a-fA-F-]{36})\/complete$/.exec(path);
  if (completeMatch && method === "POST") {
    const taskId = completeMatch[1]!;
    const { userId, workspaceId } = await ctx.requireWorkspace();
    const input = parseBody(completeTaskSchema, ctx.req.body);
    const task = await ctx.store.setTaskCompletion(workspaceId, userId, taskId, input.completed);
    return { status: 200, body: { task } };
  }

  const commentMatch = /^\/tasks\/([0-9a-fA-F-]{36})\/comments$/.exec(path);
  if (commentMatch && method === "POST") {
    const taskId = commentMatch[1]!;
    const { userId, workspaceId } = await ctx.requireWorkspace();
    const input = parseBody(createCommentSchema, ctx.req.body);
    const comment = await ctx.store.addTaskComment(workspaceId, userId, taskId, input.body);
    return { status: 201, body: { comment } };
  }

  return null;
}
