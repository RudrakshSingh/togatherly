import {
  ExpenseCategorySchema,
  createExpenseSchema,
  createSettlementSchema,
  updateExpenseSchema,
} from "@togetherly/types";
import { ApiError, UUID_PATTERN, parseBody } from "../lib/http.js";
import type { RouteContext } from "./auth.js";

function firstQuery(val: string | string[] | undefined): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

export async function handleExpenseRoutes(
  path: string,
  method: string,
  ctx: RouteContext
): Promise<{ status: number; body: unknown } | null> {
  if (path === "/expenses/summary" && method === "GET") {
    const { userId, workspaceId } = await ctx.requireWorkspace();
    if (!ctx.store.getExpenseDashboardSummary) throw new ApiError(501, "NOT_IMPLEMENTED", "Expenses not implemented");
    const summary = await ctx.store.getExpenseDashboardSummary(workspaceId, userId);
    return { status: 200, body: summary };
  }

  if (path === "/expenses/settlements" && method === "GET") {
    const { workspaceId } = await ctx.requireWorkspace();
    if (!ctx.store.listExpenseSettlements) throw new ApiError(501, "NOT_IMPLEMENTED", "Expenses not implemented");
    const settlements = await ctx.store.listExpenseSettlements(workspaceId);
    return { status: 200, body: { settlements } };
  }

  if (path === "/expenses/settlements" && method === "POST") {
    const { userId, workspaceId } = await ctx.requireWorkspace();
    if (!ctx.store.createExpenseSettlement) throw new ApiError(501, "NOT_IMPLEMENTED", "Expenses not implemented");
    const input = parseBody(createSettlementSchema, ctx.req.body);
    const settlement = await ctx.store.createExpenseSettlement(workspaceId, userId, input);
    return { status: 201, body: { settlement } };
  }

  if (path === "/expenses" && method === "GET") {
    const { workspaceId } = await ctx.requireWorkspace();
    if (!ctx.store.listExpenses) throw new ApiError(501, "NOT_IMPLEMENTED", "Expenses not implemented");
    const rawPage = Number.parseInt(firstQuery(ctx.req.query.page) ?? "1", 10);
    const rawLimit = Number.parseInt(firstQuery(ctx.req.query.limit) ?? "20", 10);
    const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
    const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(50, rawLimit) : 20;

    const rawCat = firstQuery(ctx.req.query.category);
    let category: ReturnType<typeof ExpenseCategorySchema.parse> | undefined;
    if (rawCat) {
      const catResult = ExpenseCategorySchema.safeParse(rawCat);
      if (!catResult.success) {
        throw new ApiError(400, "VALIDATION_ERROR", "Invalid expense category");
      }
      category = catResult.data;
    }
    const from = firstQuery(ctx.req.query.from);
    const to = firstQuery(ctx.req.query.to);
    const memberId = firstQuery(ctx.req.query.memberId);

    const list = await ctx.store.listExpenses(workspaceId, {
      page,
      limit,
      ...(category ? { category } : {}),
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(memberId ? { memberId } : {}),
    });
    return { status: 200, body: list };
  }

  if (path === "/expenses" && method === "POST") {
    const { userId, workspaceId } = await ctx.requireWorkspace();
    if (!ctx.store.createExpense) throw new ApiError(501, "NOT_IMPLEMENTED", "Expenses not implemented");
    const input = parseBody(createExpenseSchema, ctx.req.body);
    const expense = await ctx.store.createExpense(workspaceId, userId, input);
    return { status: 201, body: { expense } };
  }

  const expenseMatch = new RegExp(`^/expenses/(${UUID_PATTERN})$`).exec(path);
  if (expenseMatch) {
    const expenseId = expenseMatch[1]!;
    const { userId, workspaceId } = await ctx.requireWorkspace();

    if (method === "GET") {
      if (!ctx.store.getExpenseById) throw new ApiError(501, "NOT_IMPLEMENTED", "Expenses not implemented");
      const detail = await ctx.store.getExpenseById(workspaceId, expenseId);
      return { status: 200, body: detail };
    }

    if (method === "PATCH") {
      if (!ctx.store.updateExpense) throw new ApiError(501, "NOT_IMPLEMENTED", "Expenses not implemented");
      const input = parseBody(updateExpenseSchema, ctx.req.body);
      const expense = await ctx.store.updateExpense(workspaceId, userId, expenseId, input);
      return { status: 200, body: { expense } };
    }

    if (method === "DELETE") {
      if (!ctx.store.deleteExpense) throw new ApiError(501, "NOT_IMPLEMENTED", "Expenses not implemented");
      await ctx.store.deleteExpense(workspaceId, userId, expenseId);
      return { status: 200, body: { deleted: true } };
    }
  }

  if (path.startsWith("/expenses")) {
    throw new ApiError(404, "NOT_FOUND", `Route not found: ${method} ${path}`);
  }

  return null;
}
