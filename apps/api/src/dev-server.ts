import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createApiHandler } from "./router.js";
import { SupabaseStore } from "./lib/supabase-store.js";
import { MemoryStore } from "./lib/memory-store.js";
import type { TogetherlyStore } from "./lib/store.js";

const rootEnvPath = path.resolve(import.meta.dirname, "../../../.env");
if (fs.existsSync(rootEnvPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(rootEnvPath);
}

function createDevStore(): { store: TogetherlyStore; mode: string } {
  const hasSupabase =
    Boolean(process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL) &&
    Boolean(
      process.env.SUPABASE_PUBLISHABLE_KEY ??
        process.env.SUPABASE_ANON_KEY ??
        process.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
        process.env.VITE_SUPABASE_ANON_KEY
    ) &&
    Boolean(process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY);

  if (hasSupabase) {
    return { store: new SupabaseStore(), mode: "supabase" };
  }

  return {
    store: new MemoryStore(),
    mode: "memory-dev-preview (set SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY for Supabase)",
  };
}

const port = Number.parseInt(process.env.API_PORT ?? "3001", 10);
const { store, mode } = createDevStore();
const handleApi = createApiHandler(store);

const server = http.createServer(async (req, res) => {
  const rawUrl = req.url ?? "/";
  const urlObj = new URL(rawUrl, `http://localhost:${port}`);
  const query: Record<string, string | string[] | undefined> = {};
  for (const [k, v] of urlObj.searchParams.entries()) {
    const prev = query[k];
    if (prev === undefined) query[k] = v;
    else if (Array.isArray(prev)) prev.push(v);
    else query[k] = [prev, v];
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const rawBody = Buffer.concat(chunks).toString("utf-8").trim();
  let body: unknown = undefined;
  if (rawBody) {
    try {
      body = JSON.parse(rawBody);
    } catch {
      body = rawBody;
    }
  }

  const response = await handleApi({
    method: req.method ?? "GET",
    path: urlObj.pathname,
    query,
    headers: req.headers,
    body,
    clientIp: req.socket.remoteAddress ?? "127.0.0.1",
  });

  res.writeHead(response.status, response.headers);
  if (response.status === 204 || response.body === null) {
    res.end();
  } else {
    res.end(JSON.stringify(response.body));
  }
});

server.listen(port, () => {
  console.log(`[togetherly-api] listening on http://localhost:${port} (${mode})`);
});
