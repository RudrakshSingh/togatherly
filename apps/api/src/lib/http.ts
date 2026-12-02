import { z } from "zod";
import { ApiErrorBody } from "@togetherly/types";
import { PAGINATION_DEFAULTS } from "@togetherly/config";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface ApiRequest {
  method: string;
  path: string;
  query: Record<string, string | string[] | undefined>;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
  clientIp: string;
}

export interface ApiResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export function getHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

export function extractBearerToken(
  headers: Record<string, string | string[] | undefined>
): string | null {
  const auth = getHeader(headers, "authorization");
  if (!auth) return null;
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match?.[1] ?? null;
}

export function parseBody<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, rawBody: unknown): T {
  const result = schema.safeParse(rawBody ?? {});
  if (!result.success) {
    throw new ApiError(400, "VALIDATION_ERROR", "Invalid request payload", result.error.flatten());
  }
  return result.data;
}

export const UUID_PATTERN =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

export function isValidUuid(value: string): boolean {
  return new RegExp(`^${UUID_PATTERN}$`).test(value);
}

export function parsePagination(query: Record<string, string | string[] | undefined>): {
  page: number;
  limit: number;
  offset: number;
} {
  const rawPage = Array.isArray(query.page) ? query.page[0] : query.page;
  const rawLimit = Array.isArray(query.limit) ? query.limit[0] : query.limit;

  const parsedPage = rawPage && /^\d+$/.test(rawPage) ? Number.parseInt(rawPage, 10) : 1;
  const parsedLimit =
    rawLimit && /^\d+$/.test(rawLimit)
      ? Number.parseInt(rawLimit, 10)
      : PAGINATION_DEFAULTS.LIMIT;

  const page = Math.max(1, parsedPage);
  const limit = Math.min(PAGINATION_DEFAULTS.MAX_LIMIT, Math.max(1, parsedLimit));

  return {
    page,
    limit,
    offset: (page - 1) * limit,
  };
}

export function buildCorsHeaders(origin?: string): Record<string, string> {
  const allowedRaw = process.env.ALLOWED_ORIGIN ?? "";
  const allowed = allowedRaw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (process.env.VERCEL_URL) {
    allowed.push(`https://${process.env.VERCEL_URL}`);
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    allowed.push(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
  }
  if (process.env.NODE_ENV !== "production" && allowed.length === 0) {
    allowed.push("http://localhost:5173");
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Workspace-Id",
    Vary: "Origin",
  };

  if (origin && (allowed.includes(origin) || allowed.includes("*"))) {
    headers["Access-Control-Allow-Origin"] = origin;
  }

  return headers;
}

export function errorToResponse(err: unknown, corsHeaders: Record<string, string>): ApiResponse {
  if (err instanceof ApiError) {
    const body: ApiErrorBody = {
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    };
    return { status: err.status, headers: corsHeaders, body };
  }

  console.error("[errorToResponse] Unhandled internal error:", err instanceof Error ? err.message : "Unknown error");
  const body: ApiErrorBody = {
    error: {
      code: "INTERNAL_ERROR",
      message: "Unexpected server error",
    },
  };
  return { status: 500, headers: corsHeaders, body };
}
