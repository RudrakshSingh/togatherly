import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createApiHandler } from "../apps/api/src/router.js";
import { SupabaseStore } from "../apps/api/src/lib/supabase-store.js";
import { buildCorsHeaders, errorToResponse, getHeader } from "../apps/api/src/lib/http.js";

let cachedHandler: ReturnType<typeof createApiHandler> | null = null;

function getHandler() {
  if (!cachedHandler) {
    const store = new SupabaseStore();
    cachedHandler = createApiHandler(store);
  }
  return cachedHandler;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const origin = getHeader(req.headers, "origin");
  const corsHeaders = buildCorsHeaders(origin);

  try {
    const routeParam = req.query.route;
    const routeSegment = Array.isArray(routeParam) ? routeParam.join("/") : (routeParam ?? "");
    const resolvedPath = routeSegment ? `/api/v1/${routeSegment}` : (req.url ?? "/");

    const forwardedFor = getHeader(req.headers, "x-forwarded-for");
    const clientIp = forwardedFor ? forwardedFor.split(",")[0]!.trim() : "unknown";

    const apiResponse = await getHandler()({
      method: req.method ?? "GET",
      path: resolvedPath,
      query: req.query as Record<string, string | string[] | undefined>,
      headers: req.headers,
      body: req.body,
      clientIp,
    });

    for (const [key, value] of Object.entries(apiResponse.headers)) {
      res.setHeader(key, value);
    }
    res.status(apiResponse.status);
    if (apiResponse.status === 204 || apiResponse.body === null) {
      res.end();
    } else {
      res.json(apiResponse.body);
    }
  } catch (err) {
    const errRes = errorToResponse(err, corsHeaders);
    for (const [key, value] of Object.entries(errRes.headers)) {
      res.setHeader(key, value);
    }
    res.status(errRes.status).json(errRes.body);
  }
}
