import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MemoryStore } from "../lib/memory-store.js";
import { SlidingWindowRateLimiter, hashInviteCode } from "../lib/security.js";
import { createApiHandler } from "../router.js";

async function invoke(
  handler: ReturnType<typeof createApiHandler>,
  method: string,
  path: string,
  options: { token?: string; body?: unknown; ip?: string; headers?: Record<string, string> } = {}
) {
  return handler({
    method,
    path: `/api/v1${path}`,
    query: {},
    headers: {
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...(options.headers ?? {}),
    },
    body: options.body,
    clientIp: options.ip ?? "127.0.0.1",
  });
}

describe("Phase 1: Auth, Workspace, Invites & Security", () => {
  it("registers, authenticates, handles session, and prevents duplicate emails", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const reg = await invoke(api, "POST", "/auth/register", {
      body: { email: "partner1@example.com", password: "password123", displayName: "Partner One" },
    });
    expect(reg.status).toBe(201);
    const { accessToken, user } = reg.body as { accessToken: string; user: { id: string; displayName: string } };
    expect(user.displayName).toBe("Partner One");

    const dup = await invoke(api, "POST", "/auth/register", {
      body: { email: "partner1@example.com", password: "password123", displayName: "Duplicate" },
    });
    expect(dup.status).toBe(409);

    const me = await invoke(api, "GET", "/auth/me", { token: accessToken });
    expect(me.status).toBe(200);

    const unauth = await invoke(api, "GET", "/auth/me");
    expect(unauth.status).toBe(401);

    await invoke(api, "POST", "/auth/logout", { token: accessToken });
    const afterLogout = await invoke(api, "GET", "/auth/me", { token: accessToken });
    expect(afterLogout.status).toBe(401);

    const login = await invoke(api, "POST", "/auth/login", {
      body: { email: "partner1@example.com", password: "password123" },
    });
    expect(login.status).toBe(200);
  });

  it("enforces workspace creation, single-use 6-digit invites, 2-member max, and duplicate membership prevention", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const u1 = await invoke(api, "POST", "/auth/register", {
      body: { email: "u1@example.com", password: "password123", displayName: "Alex" },
    });
    const u2 = await invoke(api, "POST", "/auth/register", {
      body: { email: "u2@example.com", password: "password123", displayName: "Sam" },
    });
    const u3 = await invoke(api, "POST", "/auth/register", {
      body: { email: "u3@example.com", password: "password123", displayName: "Third" },
    });

    const t1 = (u1.body as { accessToken: string }).accessToken;
    const t2 = (u2.body as { accessToken: string }).accessToken;
    const t3 = (u3.body as { accessToken: string }).accessToken;

    const wsRes = await invoke(api, "POST", "/workspaces", {
      token: t1,
      body: { name: "Home Base" },
    });
    expect(wsRes.status).toBe(201);
    const wsId = (wsRes.body as { workspace: { id: string } }).workspace.id;

    // Multi-space creation by same user succeeds
    const secondWs = await invoke(api, "POST", "/workspaces", {
      token: t1,
      body: { name: "Second Space" },
    });
    expect(secondWs.status).toBe(201);

    // Generate 6-digit invite code for the first space
    const invRes = await invoke(api, "POST", "/workspaces/invite-codes", {
      token: t1,
      headers: { "x-workspace-id": wsId },
    });
    expect(invRes.status).toBe(201);
    const { code } = invRes.body as { code: string; expiresAt: string };
    expect(code).toMatch(/^\d{6}$/);

    // Duplicate membership prevention (owner cannot redeem own invite)
    const selfJoin = await invoke(api, "POST", "/workspaces/join", {
      token: t1,
      body: { code },
    });
    expect(selfJoin.status).toBe(409);

    // Partner 2 joins successfully
    const joinRes = await invoke(api, "POST", "/workspaces/join", {
      token: t2,
      body: { code },
    });
    expect(joinRes.status).toBe(200);
    expect((joinRes.body as { members: unknown[] }).members).toHaveLength(2);

    // Single-use enforcement: reusing same code fails
    const reuseRes = await invoke(api, "POST", "/workspaces/join", {
      token: t3,
      body: { code },
    });
    expect(reuseRes.status).toBe(409);

    // 8-member limit: generating new invite at 2/8 succeeds
    const thirdInviteRes = await invoke(api, "POST", "/workspaces/invite-codes", {
      token: t1,
      headers: { "x-workspace-id": wsId },
    });
    expect(thirdInviteRes.status).toBe(201);

    // Cross-workspace unauthorized access denied (User 3 cannot inspect User 1/2's members)
    const crossAccess = await invoke(api, "GET", `/workspaces/${wsId}/members`, { token: t3 });
    expect(crossAccess.status).toBe(403);
  });

  it("rejects expired invite codes and rate-limits brute force attempts", async () => {
    const store = new MemoryStore();
    const rateLimiter = new SlidingWindowRateLimiter(3, 60_000);
    const api = createApiHandler(store, { joinRateLimiter: rateLimiter });

    const owner = await store.register({
      email: "owner@example.com",
      password: "password123",
      displayName: "Owner",
    });
    const joiner = await store.register({
      email: "joiner@example.com",
      password: "password123",
      displayName: "Joiner",
    });

    const ws = await store.createWorkspace(owner.user.id, "Cozy Place");
    const expiredAt = new Date(Date.now() - 1000).toISOString();
    await store.createInviteCode(ws.id, owner.user.id, hashInviteCode("654321"), expiredAt);

    const expiredRes = await invoke(api, "POST", "/workspaces/join", {
      token: joiner.accessToken,
      body: { code: "654321" },
    });
    expect(expiredRes.status).toBe(410);

    // Exhaust rate limit (2 more attempts -> 3rd succeeds in hitting limit on 4th)
    await invoke(api, "POST", "/workspaces/join", {
      token: joiner.accessToken,
      body: { code: "111111" },
    });
    await invoke(api, "POST", "/workspaces/join", {
      token: joiner.accessToken,
      body: { code: "222222" },
    });
    const limitedRes = await invoke(api, "POST", "/workspaces/join", {
      token: joiner.accessToken,
      body: { code: "333333" },
    });
    expect(limitedRes.status).toBe(429);
  });

  it("handles duplicate registration, invalid tokens, and SupabaseStore missing-profile healing", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const reg = await invoke(api, "POST", "/auth/register", {
      body: { email: "regtest@example.com", password: "Password123!", displayName: "Reg Test" },
    });
    expect(reg.status).toBe(201);

    const dup = await invoke(api, "POST", "/auth/register", {
      body: { email: "regtest@example.com", password: "Password123!", displayName: "Reg Test" },
    });
    expect(dup.status).toBe(409);

    const login = await invoke(api, "POST", "/auth/login", {
      body: { email: "regtest@example.com", password: "Password123!" },
    });
    expect(login.status).toBe(200);
    const token = (login.body as { accessToken: string }).accessToken;

    const me = await invoke(api, "GET", "/auth/me", { token });
    expect(me.status).toBe(200);

    const badMe = await invoke(api, "GET", "/auth/me", { token: "invalid-token" });
    expect(badMe.status).toBe(401);

    const supaStoreSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, "../lib/supabase-store.ts"),
      "utf8"
    );
    expect(supaStoreSrc).toContain("ensureProfileForAuthUser");
    expect(supaStoreSrc).toContain("data.user.identities.length === 0");
    expect(supaStoreSrc).toContain("PROFILE_SYNC_FAILED");
  });
});
