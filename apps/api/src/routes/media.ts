import {
  completeUploadIntentSchema,
  createSignedUrlsSchema,
  createUploadIntentSchema,
} from "@togetherly/types";
import { parseBody } from "../lib/http.js";
import type { RouteContext } from "./auth.js";

const UUID_PATTERN = "[0-9a-fA-F-]{36}";

export async function handleMediaRoutes(
  path: string,
  method: string,
  ctx: RouteContext
): Promise<{ status: number; body: unknown } | null> {
  if (path === "/media/upload-intents" && method === "POST") {
    const user = await ctx.requireUser();
    const input = parseBody(createUploadIntentSchema, ctx.req.body);
    const intent = await ctx.store.createUploadIntent(user.id, input);
    return { status: 201, body: intent };
  }

  const completeMatch = new RegExp(`^/media/upload-intents/(${UUID_PATTERN})/complete$`).exec(
    path
  );
  if (completeMatch && method === "POST") {
    const intentId = completeMatch[1]!;
    const user = await ctx.requireUser();
    const input = parseBody(completeUploadIntentSchema, ctx.req.body);
    const result = await ctx.store.completeUploadIntent(user.id, intentId, input);
    return { status: 201, body: result };
  }

  const cancelMatch = new RegExp(`^/media/upload-intents/(${UUID_PATTERN})/cancel$`).exec(path);
  if (cancelMatch && method === "POST") {
    const intentId = cancelMatch[1]!;
    const user = await ctx.requireUser();
    const result = await ctx.store.cancelUploadIntent(user.id, intentId);
    return { status: 200, body: result };
  }

  if (path === "/media/signed-urls" && method === "POST") {
    const user = await ctx.requireUser();
    const input = parseBody(createSignedUrlsSchema, ctx.req.body);
    const result = await ctx.store.createSignedReadUrls(user.id, input.mediaIds);
    return { status: 200, body: result };
  }

  const mediaMatch = new RegExp(`^/media/(${UUID_PATTERN})$`).exec(path);
  if (mediaMatch && method === "DELETE") {
    const mediaId = mediaMatch[1]!;
    const user = await ctx.requireUser();
    const result = await ctx.store.deleteMediaItem(user.id, mediaId);
    return { status: 200, body: result };
  }

  return null;
}
