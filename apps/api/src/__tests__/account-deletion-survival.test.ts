import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MemoryStore } from "../lib/memory-store.js";
import { createApiHandler } from "../router.js";

async function invoke(
  handler: ReturnType<typeof createApiHandler>,
  method: string,
  reqPath: string,
  options: { token?: string; body?: unknown } = {}
) {
  return handler({
    method,
    path: `/api/v1${reqPath}`,
    query: {},
    headers: {
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body,
    clientIp: "127.0.0.1",
  });
}

function readSqlFile(relativeFromRepo: string): string {
  return fs.readFileSync(
    path.resolve(import.meta.dirname, "../../../../", relativeFromRepo),
    "utf8"
  );
}

interface QueueRow {
  id: string;
  storagePath: string;
  attempts: number;
  lastError: string | null;
  claimedUntilMs: number | null;
  nextRetryAtMs: number;
  createdAtMs: number;
}

/**
 * In-memory behavioral mirror of Migration 003's storage_cleanup_queue,
 * claim_storage_cleanup_batch(), complete_storage_cleanup_item(), and
 * prepare_account_deletion() enqueue guards.
 * (Pure JS behavioral verification; does NOT execute against live PostgreSQL.)
 */
class DurableCleanupQueueSimulator {
  private readonly rows = new Map<string, QueueRow>();
  private seq = 0;

  enqueue(storagePath: string, nowMs: number): void {
    const trimmed = storagePath.trim();
    if (!trimmed) throw new Error("Empty storage path rejected by CHECK");
    // ON CONFLICT (storage_path) DO NOTHING
    for (const existing of this.rows.values()) {
      if (existing.storagePath === trimmed) return;
    }
    const id = `q-${++this.seq}`;
    this.rows.set(id, {
      id,
      storagePath: trimmed,
      attempts: 0,
      lastError: null,
      claimedUntilMs: null,
      nextRetryAtMs: nowMs,
      createdAtMs: nowMs,
    });
  }

  claimBatch(
    nowMs: number,
    limit: number,
    leaseSeconds: number,
    referencedPaths: Set<string>
  ): QueueRow[] {
    const due = Array.from(this.rows.values())
      .filter(
        (r) =>
          r.nextRetryAtMs <= nowMs &&
          (r.claimedUntilMs === null || r.claimedUntilMs < nowMs)
      )
      .sort((a, b) => a.nextRetryAtMs - b.nextRetryAtMs || a.createdAtMs - b.createdAtMs)
      .slice(0, limit);

    const claimed: QueueRow[] = [];
    for (const row of due) {
      if (referencedPaths.has(row.storagePath)) {
        // Still referenced in DB -> drop queue entry without deleting Storage object
        this.rows.delete(row.id);
        continue;
      }
      row.claimedUntilMs = nowMs + leaseSeconds * 1000;
      claimed.push({ ...row });
    }
    return claimed;
  }

  completeItem(id: string, deleted: boolean, error: string | null, nowMs: number): void {
    const row = this.rows.get(id);
    if (!row) return;
    if (deleted) {
      this.rows.delete(id);
      return;
    }
    row.attempts += 1;
    row.lastError = (error ?? "Storage removal failed").slice(0, 500);
    row.claimedUntilMs = null;
    const backoffMins = Math.min(60, 1 << Math.min(row.attempts, 6));
    row.nextRetryAtMs = nowMs + backoffMins * 60_000;
  }

  listPending(): QueueRow[] {
    return Array.from(this.rows.values());
  }
}

describe("Account Deletion Survival, Lock Order & Durable Cleanup Queue Audit", () => {
  it("preserves User B workspace, ownership, tasks, comments, events, reminders and attributes User A content to 'Former member'", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const regA = await invoke(api, "POST", "/auth/register", {
      body: { email: "usera@example.com", password: "password123", displayName: "User A" },
    });
    const regB = await invoke(api, "POST", "/auth/register", {
      body: { email: "userb@example.com", password: "password123", displayName: "User B" },
    });
    expect(regA.status).toBe(201);
    expect(regB.status).toBe(201);

    const tokenA = (regA.body as { accessToken: string }).accessToken;
    const tokenB = (regB.body as { accessToken: string }).accessToken;
    const userAId = (regA.body as { user: { id: string } }).user.id;
    const userBId = (regB.body as { user: { id: string } }).user.id;

    const wsRes = await invoke(api, "POST", "/workspaces", {
      token: tokenA,
      body: { name: "Shared Home" },
    });
    expect(wsRes.status).toBe(201);

    const invRes = await invoke(api, "POST", "/workspaces/invite-codes", { token: tokenA });
    const inviteCode = (invRes.body as { code: string }).code;

    const joinRes = await invoke(api, "POST", "/workspaces/join", {
      token: tokenB,
      body: { code: inviteCode },
    });
    expect(joinRes.status).toBe(200);

    const taskARes = await invoke(api, "POST", "/tasks", {
      token: tokenA,
      body: {
        title: "Buy groceries",
        priority: "medium",
        category: "Home",
        assigneeIds: [userAId, userBId],
      },
    });
    expect(taskARes.status).toBe(201);
    const taskAId = (taskARes.body as { task: { id: string } }).task.id;

    const commentRes = await invoke(api, "POST", `/tasks/${taskAId}/comments`, {
      token: tokenA,
      body: { body: "Remember oat milk!" },
    });
    expect(commentRes.status).toBe(201);

    const evCreateRes = await invoke(api, "POST", "/calendar/events", {
      token: tokenA,
      body: { title: "Dinner Date", eventDate: "2026-12-05", allDay: true },
    });
    expect(evCreateRes.status).toBe(201);

    const remCreateRes = await invoke(api, "POST", "/reminders", {
      token: tokenA,
      body: { title: "Check reservation", remindAt: "2026-12-05T17:00:00.000Z" },
    });
    expect(remCreateRes.status).toBe(201);

    const taskBRes = await invoke(api, "POST", "/tasks", {
      token: tokenB,
      body: { title: "Pick up flowers", priority: "low", category: "Home", assigneeIds: [userBId] },
    });
    expect(taskBRes.status).toBe(201);
    const taskBId = (taskBRes.body as { task: { id: string } }).task.id;

    await invoke(api, "POST", `/tasks/${taskAId}/comments`, {
      token: tokenB,
      body: { body: "Got it!" },
    });

    // Wrong password reauthentication MUST abort
    await expect(
      store.simulateAccountDeletion(userAId, { password: "wrong-password" })
    ).rejects.toThrow("Reauthentication failed");

    const stillMeA = await invoke(api, "GET", "/auth/me", { token: tokenA });
    expect(stillMeA.status).toBe(200);

    // Valid User A deletion
    const delResult = await store.simulateAccountDeletion(userAId, { password: "password123" });
    expect(delResult.deletedWorkspaceIds).toEqual([]);
    expect(delResult.transferredWorkspaces).toHaveLength(1);
    expect(delResult.transferredToPartnerId).toBe(userBId);

    const postDeleteMeA = await invoke(api, "GET", "/auth/me", { token: tokenA });
    expect(postDeleteMeA.status).toBe(401);

    const meB = await invoke(api, "GET", "/auth/me", { token: tokenB });
    expect(meB.status).toBe(200);
    const bodyB = meB.body as {
      workspace: { id: string; name: string; createdBy: string | null };
      members: Array<{ userId: string; role: string }>;
    };
    expect(bodyB.workspace.name).toBe("Shared Home");
    expect(bodyB.workspace.createdBy).toBe(userBId);
    expect(bodyB.members).toHaveLength(1);
    expect(bodyB.members[0]).toMatchObject({ userId: userBId, role: "owner" });

    const taskADetail = await invoke(api, "GET", `/tasks/${taskAId}`, { token: tokenB });
    expect(taskADetail.status).toBe(200);
    const { task: fetchedTaskA, comments: fetchedComments } = taskADetail.body as {
      task: { createdBy: string | null; assignees: Array<{ userId: string }> };
      comments: Array<{ authorId: string | null; authorName: string; body: string }>;
    };
    expect(fetchedTaskA.createdBy).toBeNull();
    expect(fetchedTaskA.assignees.map((a) => a.userId)).toEqual([userBId]);

    expect(fetchedComments).toHaveLength(2);
    expect(fetchedComments[0]).toMatchObject({
      authorId: null,
      authorName: "Former member",
      body: "Remember oat milk!",
    });
    expect(fetchedComments[1]).toMatchObject({
      authorId: userBId,
      authorName: "User B",
      body: "Got it!",
    });

    const taskBDetail = await invoke(api, "GET", `/tasks/${taskBId}`, { token: tokenB });
    expect(taskBDetail.status).toBe(200);

    const calRes = await invoke(api, "GET", "/calendar", { token: tokenB });
    expect(calRes.status).toBe(200);
    const events = (calRes.body as { events: Array<{ title: string; createdBy: string | null }> }).events;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ title: "Dinner Date", createdBy: null });

    const remRes = await invoke(api, "GET", "/reminders", { token: tokenB });
    expect(remRes.status).toBe(200);
    const reminders = (remRes.body as { reminders: Array<{ title: string; createdBy: string | null }> })
      .reminders;
    expect(reminders).toHaveLength(1);
    expect(reminders[0]).toMatchObject({ title: "Check reservation", createdBy: null });

    const actRes = await invoke(api, "GET", "/activity", { token: tokenB });
    expect(actRes.status).toBe(200);
    const logs = (actRes.body as { data: Array<{ actorId: string | null; actorName: string }> }).data;
    const formerLogs = logs.filter((l) => l.actorId === null);
    expect(formerLogs.length).toBeGreaterThanOrEqual(4);
    for (const l of formerLogs) {
      expect(l.actorName).toBe("Former member");
    }
  });

  it("handles multiple workspace memberships safely: transfers paired workspaces and deletes only genuinely empty workspaces", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const regA = await invoke(api, "POST", "/auth/register", {
      body: { email: "multi_a@example.com", password: "password123", displayName: "Multi A" },
    });
    const regB = await invoke(api, "POST", "/auth/register", {
      body: { email: "multi_b@example.com", password: "password123", displayName: "Multi B" },
    });

    const tokenA = (regA.body as { accessToken: string }).accessToken;
    const tokenB = (regB.body as { accessToken: string }).accessToken;
    const userAId = (regA.body as { user: { id: string } }).user.id;
    const userBId = (regB.body as { user: { id: string } }).user.id;

    const ws1 = await invoke(api, "POST", "/workspaces", {
      token: tokenA,
      body: { name: "Paired Space" },
    });
    const ws1Id = (ws1.body as { workspace: { id: string } }).workspace.id;
    const inv = await invoke(api, "POST", "/workspaces/invite-codes", { token: tokenA });
    await invoke(api, "POST", "/workspaces/join", {
      token: tokenB,
      body: { code: (inv.body as { code: string }).code },
    });

    const ws2 = store.seedExtraWorkspaceForTest(userAId, "Solo Space", "owner");

    const result = await store.simulateAccountDeletion(userAId, { password: "password123" });
    expect(result.deletedWorkspaceIds).toEqual([ws2.id]);
    expect(result.transferredWorkspaces).toEqual([{ workspaceId: ws1Id, partnerId: userBId }]);

    const meB = await invoke(api, "GET", "/auth/me", { token: tokenB });
    expect(meB.status).toBe(200);
    const bodyB = meB.body as {
      workspace: { id: string; createdBy: string | null };
      members: Array<{ userId: string; role: string }>;
    };
    expect(bodyB.workspace.id).toBe(ws1Id);
    expect(bodyB.workspace.createdBy).toBe(userBId);
    expect(bodyB.members).toEqual([expect.objectContaining({ userId: userBId, role: "owner" })]);
  });

  it("simulates durable storage_cleanup_queue deduplication, timeout lease recovery, partial batch retry backoff, and referenced-path protection", () => {
    const queue = new DurableCleanupQueueSimulator();
    const deletedFromStorage: string[] = [];
    const referencedInDb = new Set<string>([
      // Shared workspace media uploaded by deleted user MUST remain protected
      "workspaces/ws-shared/userA/shared-photo.jpg",
    ]);

    const t0 = 1_000_000;
    // Duplicate path enqueue -> deduplicated
    queue.enqueue("avatars/userA/avatar.png", t0);
    queue.enqueue("avatars/userA/avatar.png", t0);
    // Solo workspace cover + media
    queue.enqueue("workspace-covers/ws-solo/cover.jpg", t0);
    queue.enqueue("workspaces/ws-solo/userA/solo-pic.jpg", t0);
    // Last-member conversation media
    queue.enqueue("conversations/conv-solo/userA/voice-note.mp4", t0);
    // Suppose shared path accidentally landed in queue -> guard must prevent Storage deletion
    queue.enqueue("workspaces/ws-shared/userA/shared-photo.jpg", t0);

    expect(queue.listPending()).toHaveLength(5);

    // Sweeper 1 claims batch with 30s lease (vs 2m failure backoff)
    const batch1 = queue.claimBatch(t0, 20, 30, referencedInDb);
    // Shared photo was dropped safely without deletion; 4 genuinely unreferenced paths remain
    expect(batch1.map((b) => b.storagePath)).toEqual([
      "avatars/userA/avatar.png",
      "workspace-covers/ws-solo/cover.jpg",
      "workspaces/ws-solo/userA/solo-pic.jpg",
      "conversations/conv-solo/userA/voice-note.mp4",
    ]);

    // Concurrent Sweeper 2 cannot claim any item while lease is active
    expect(queue.claimBatch(t0 + 10_000, 20, 30, referencedInDb)).toEqual([]);

    // Partial failure: item 0 & 1 succeed, item 2 fails (2m backoff), item 3 abandoned on simulated lambda timeout
    deletedFromStorage.push(batch1[0]!.storagePath, batch1[1]!.storagePath);
    queue.completeItem(batch1[0]!.id, true, null, t0 + 1000);
    queue.completeItem(batch1[1]!.id, true, null, t0 + 1000);
    queue.completeItem(batch1[2]!.id, false, "Storage 503", t0 + 1000);

    // At t0 + 35s: item 3 lease (30s) has expired and recovers immediately, while item 2 stays in 2m backoff
    const afterLease = queue.claimBatch(t0 + 35_000, 20, 30, referencedInDb);
    expect(afterLease.map((b) => b.storagePath)).toEqual([
      "conversations/conv-solo/userA/voice-note.mp4",
    ]);
    queue.completeItem(afterLease[0]!.id, true, null, t0 + 35_500);
    deletedFromStorage.push(afterLease[0]!.storagePath);

    // After 2m backoff elapses (t0 + 125s), item 2 retries and succeeds
    const retryAfterBackoff = queue.claimBatch(t0 + 125_000, 20, 30, referencedInDb);
    expect(retryAfterBackoff.map((b) => b.storagePath)).toEqual([
      "workspaces/ws-solo/userA/solo-pic.jpg",
    ]);
    queue.completeItem(retryAfterBackoff[0]!.id, true, null, t0 + 126_000);
    deletedFromStorage.push(retryAfterBackoff[0]!.storagePath);

    expect(queue.listPending()).toEqual([]);
    expect(deletedFromStorage).not.toContain("workspaces/ws-shared/userA/shared-photo.jpg");
    expect(deletedFromStorage).toHaveLength(4);
  });

  it("verifies canonical lock ordering, storage_cleanup_queue SQL guards, grants, and rollback safety statically", () => {
    const mig001 = readSqlFile("supabase/migrations/001_initial_schema.sql");
    const mig002 = readSqlFile("supabase/migrations/002_grants_and_consistency.sql");
    const sql = readSqlFile("supabase/migrations/003_expansion_chat_media_memories_settings.sql");
    const rollback = readSqlFile("supabase/rollbacks/003_rollback_expansion.sql");

    // 1. Canonical 64-bit advisory lock keyspace shared across enforce_max_two_workspace_members, redeem_invite_code, prepare_account_deletion
    expect(sql).toContain("CREATE OR REPLACE FUNCTION enforce_max_two_workspace_members()");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION redeem_invite_code(p_code_hash TEXT, p_user_id UUID)");
    expect(sql).toContain("hashtextextended('ws:' || NEW.workspace_id::text, 0)");
    expect(sql).toContain("hashtextextended('ws:' || v_ws_id::text, 0)");
    expect(sql).toContain("hashtextextended('conv:' || v_conv_id::text, 0)");

    // redeem_invite_code must acquire advisory lock -> workspaces FOR UPDATE -> workspace_members FOR UPDATE -> invite_codes FOR UPDATE
    const redeemIdx = sql.indexOf("CREATE OR REPLACE FUNCTION redeem_invite_code");
    const prepIdx = sql.indexOf("CREATE OR REPLACE FUNCTION prepare_account_deletion");
    const redeemSql = sql.slice(redeemIdx, prepIdx);
    const rAdv = redeemSql.indexOf("PERFORM pg_advisory_xact_lock");
    const rWs = redeemSql.indexOf("FROM workspaces");
    const rMem = redeemSql.indexOf("FROM workspace_members");
    const rInvLock = redeemSql.indexOf("FROM invite_codes\n  WHERE code_hash = p_code_hash\n  FOR UPDATE");
    expect(rAdv).toBeGreaterThan(-1);
    expect(rWs).toBeGreaterThan(rAdv);
    expect(rMem).toBeGreaterThan(rWs);
    expect(rInvLock).toBeGreaterThan(rMem);

    // prepare_account_deletion collects IDs without FOR UPDATE, re-reads membership after locking, and handles conversations strictly after workspaces
    const prepSql = sql.slice(prepIdx, sql.indexOf("CREATE OR REPLACE FUNCTION claim_storage_cleanup_batch"));
    const pWsLoop = prepSql.indexOf("FOREACH v_ws_id IN ARRAY v_ws_ids");
    const pConvLoop = prepSql.indexOf("FOREACH v_conv_id IN ARRAY v_conv_ids");
    expect(pConvLoop).toBeGreaterThan(pWsLoop);
    expect(prepSql).toContain("SELECT role INTO v_self_role");
    expect(prepSql).toContain("SELECT role INTO v_conv_role");
    expect(prepSql).toContain("avatar_url LIKE ('avatars/' || p_user_id::text || '/%')");
    expect(prepSql).toContain("ON CONFLICT (storage_path) DO NOTHING");

    // 2. storage_cleanup_queue schema, RLS, SKIP LOCKED claim RPC, backoff, and strictly service_role access
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS storage_cleanup_queue");
    expect(sql).toContain("ALTER TABLE storage_cleanup_queue ENABLE ROW LEVEL SECURITY;");
    expect(sql).toContain("REVOKE ALL ON TABLE storage_cleanup_queue FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE storage_cleanup_queue TO service_role;");
    expect(sql).not.toMatch(/TO\s+(authenticated|anon|PUBLIC)\s*;.*storage_cleanup_queue/i);
    expect(sql).not.toMatch(/ON\s+storage_cleanup_queue\s+FOR\s+/i);
    expect(sql).toContain("FOR UPDATE SKIP LOCKED");
    expect(sql).toContain("REVOKE ALL ON FUNCTION claim_storage_cleanup_batch(INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("REVOKE ALL ON FUNCTION complete_storage_cleanup_item(UUID, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;");

    // 3. No broad schema-wide or legacy table privileges altered
    expect(sql).not.toMatch(/ALL TABLES IN SCHEMA/i);
    expect(sql).not.toMatch(/ALL SEQUENCES IN SCHEMA/i);
    expect(sql).not.toMatch(/GRANT ALL ON TABLE/i);
    for (const legacyTable of [
      "profiles",
      "workspaces",
      "workspace_members",
      "invite_codes",
      "tasks",
      "task_assignees",
      "task_comments",
      "calendar_events",
      "reminders",
      "notifications",
      "activity_logs",
    ]) {
      expect(sql).not.toMatch(new RegExp(`(GRANT|REVOKE).*\\b${legacyTable}\\b`, "i"));
    }

    // 4. Rollback removes storage_cleanup_queue + indexes + RPCs, restores 001/002 modified functions, never drops pre-existing 001/002 functions/triggers
    expect(rollback).toContain("DROP INDEX IF EXISTS idx_storage_cleanup_created;");
    expect(rollback).toContain("DROP INDEX IF EXISTS idx_storage_cleanup_due;");
    expect(rollback).toContain("DROP TABLE IF EXISTS storage_cleanup_queue CASCADE;");
    expect(rollback).toContain("DROP FUNCTION IF EXISTS complete_storage_cleanup_item(UUID, BOOLEAN, TEXT);");
    expect(rollback).toContain("DROP FUNCTION IF EXISTS claim_storage_cleanup_batch(INTEGER, INTEGER);");
    expect(rollback).toContain("CREATE OR REPLACE FUNCTION enforce_max_two_workspace_members()");
    expect(rollback).toContain("CREATE OR REPLACE FUNCTION redeem_invite_code(");
    expect(rollback).toContain("CREATE OR REPLACE FUNCTION enforce_task_comment_consistency()");

    const legacyFunctions = Array.from(
      `${mig001}\n${mig002}`.matchAll(/CREATE OR REPLACE FUNCTION\s+([a-zA-Z0-9_]+)\s*\(/g)
    ).map((m) => m[1]!);
    const droppedFunctionsInRollback = Array.from(
      rollback.matchAll(/DROP FUNCTION IF EXISTS\s+([a-zA-Z0-9_]+)\s*\(/g)
    ).map((m) => m[1]!);
    for (const fn of legacyFunctions) {
      expect(droppedFunctionsInRollback).not.toContain(fn);
    }

    const legacyTriggers = Array.from(
      `${mig001}\n${mig002}`.matchAll(/CREATE TRIGGER\s+([a-zA-Z0-9_]+)\b/g)
    ).map((m) => m[1]!);
    const droppedTriggersInRollback = Array.from(
      rollback.matchAll(/DROP TRIGGER IF EXISTS\s+([a-zA-Z0-9_]+)\b/g)
    ).map((m) => m[1]!);
    for (const trg of legacyTriggers) {
      expect(droppedTriggersInRollback).not.toContain(trg);
    }
  });

  it("allows ON DELETE SET NULL for conversations.workspace_id and created_by while rejecting non-NULL changes and keeping trigger enabled", () => {
    const sql = readSqlFile("supabase/migrations/003_expansion_chat_media_memories_settings.sql");

    // 1. Verify SQL definition of enforce_conversation_immutability() and active trigger attachment
    const fnStart = sql.indexOf("CREATE OR REPLACE FUNCTION enforce_conversation_immutability()");
    const nextFnStart = sql.indexOf("CREATE OR REPLACE FUNCTION enforce_message_consistency()");
    expect(fnStart).toBeGreaterThan(-1);
    expect(nextFnStart).toBeGreaterThan(fnStart);
    const convBlock = sql.slice(fnStart, nextFnStart);

    expect(convBlock).toContain(
      "IF NEW.id <> OLD.id OR NEW.type <> OLD.type OR NEW.created_at <> OLD.created_at THEN"
    );
    expect(convBlock).toContain(
      "IF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id AND NEW.workspace_id IS NOT NULL THEN"
    );
    expect(convBlock).toContain("RAISE EXCEPTION 'Conversation workspace_id is immutable'");
    expect(convBlock).toContain(
      "IF NEW.created_by IS DISTINCT FROM OLD.created_by AND NEW.created_by IS NOT NULL THEN"
    );
    expect(convBlock).toContain("RAISE EXCEPTION 'Conversation created_by is immutable'");
    expect(convBlock).toMatch(
      /CREATE TRIGGER trg_enforce_conversation_immutability\s+BEFORE UPDATE ON conversations\s+FOR EACH ROW\s+EXECUTE FUNCTION enforce_conversation_immutability\(\);/
    );
    expect(sql).not.toMatch(/DISABLE TRIGGER\s+trg_enforce_conversation_immutability/i);
    expect(sql).toContain("GRANT UPDATE (name, image_path) ON TABLE conversations TO authenticated;");

    // 2. Behavioral mirror of enforce_conversation_immutability() + ON DELETE SET NULL workspace cascade
    interface ConversationRow {
      id: string;
      type: "direct" | "group";
      workspaceId: string | null;
      createdBy: string | null;
      name: string | null;
      createdAt: string;
      lastMessageAt: string;
    }

    const simulateTriggerUpdate = (
      oldRow: ConversationRow,
      newRow: ConversationRow,
      currentUser: "postgres" | "service_role" | "authenticated"
    ): ConversationRow => {
      if (
        newRow.id !== oldRow.id ||
        newRow.type !== oldRow.type ||
        newRow.createdAt !== oldRow.createdAt
      ) {
        throw new Error("Conversation identity, type, and created_at are immutable");
      }
      if (newRow.workspaceId !== oldRow.workspaceId && newRow.workspaceId !== null) {
        throw new Error("Conversation workspace_id is immutable");
      }
      if (newRow.createdBy !== oldRow.createdBy && newRow.createdBy !== null) {
        throw new Error("Conversation created_by is immutable");
      }
      if (
        !["postgres", "service_role"].includes(currentUser) &&
        newRow.lastMessageAt !== oldRow.lastMessageAt
      ) {
        throw new Error("Conversation last_message_at can only be updated by server processes");
      }
      return { ...newRow };
    };

    const initial: ConversationRow = {
      id: "conv-1",
      type: "group",
      workspaceId: "ws-1",
      createdBy: "user-a",
      name: "Weekend Trip",
      createdAt: "2026-11-30T10:00:00.000Z",
      lastMessageAt: "2026-11-30T10:05:00.000Z",
    };

    // Deleting parent workspace sets conversations.workspace_id to NULL cleanly via ON DELETE SET NULL
    const afterWorkspaceDelete = simulateTriggerUpdate(
      initial,
      { ...initial, workspaceId: null },
      "postgres"
    );
    expect(afterWorkspaceDelete.workspaceId).toBeNull();
    expect(afterWorkspaceDelete.createdBy).toBe("user-a");

    // Deleting creator profile continues to allow created_by -> NULL via ON DELETE SET NULL
    const afterProfileDelete = simulateTriggerUpdate(
      afterWorkspaceDelete,
      { ...afterWorkspaceDelete, createdBy: null },
      "postgres"
    );
    expect(afterProfileDelete.createdBy).toBeNull();

    // Normal UPDATE changing workspace_id to another non-NULL UUID is still rejected
    expect(() =>
      simulateTriggerUpdate(initial, { ...initial, workspaceId: "ws-other" }, "service_role")
    ).toThrow("Conversation workspace_id is immutable");

    // Re-attaching a non-NULL workspace_id after it became NULL is also rejected
    expect(() =>
      simulateTriggerUpdate(
        afterWorkspaceDelete,
        { ...afterWorkspaceDelete, workspaceId: "ws-other" },
        "service_role"
      )
    ).toThrow("Conversation workspace_id is immutable");

    // Changing created_by to another non-NULL UUID remains rejected
    expect(() =>
      simulateTriggerUpdate(initial, { ...initial, createdBy: "user-b" }, "service_role")
    ).toThrow("Conversation created_by is immutable");
  });
});
