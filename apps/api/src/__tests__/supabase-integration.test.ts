import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { SupabaseStore } from "../lib/supabase-store.js";
import { hashInviteCode } from "../lib/security.js";
import { createApiHandler } from "../router.js";

const rootEnvPath = path.resolve(import.meta.dirname, "../../../../.env");
if (fs.existsSync(rootEnvPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(rootEnvPath);
}

const supabaseUrl = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
const supabaseAnonKey =
  process.env.SUPABASE_PUBLISHABLE_KEY ??
  process.env.SUPABASE_ANON_KEY ??
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  process.env.VITE_SUPABASE_ANON_KEY;
const supabaseServiceRoleKey =
  process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;

const hasLiveSupabase = Boolean(supabaseUrl && supabaseAnonKey && supabaseServiceRoleKey);

const EXPECTED_TABLES = [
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
] as const;

describe.runIf(hasLiveSupabase)("Live Supabase Integration (PostgreSQL + RLS + RPCs)", () => {
  it(
    "verifies schema metadata, RLS isolation, RPC privileges, atomic invites, 2-member cap, consistency & CRUD",
    async () => {
    const store = new SupabaseStore();
    const api = createApiHandler(store);
    const admin = createClient(supabaseUrl!, supabaseServiceRoleKey!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const anonClient = createClient(supabaseUrl!, supabaseAnonKey!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const u1Email = `audit_u1_${suffix}@example.com`;
    const u2Email = `audit_u2_${suffix}@example.com`;
    const u3Email = `audit_u3_${suffix}@example.com`;
    const password = "Password123!";
    const createdIds: string[] = [];

    try {
      // 1. Verify schema, RLS, triggers, indexes & RPC privileges via read-only audit RPC
      const { data: meta, error: metaErr } = await admin.rpc("audit_schema_metadata");
      expect(metaErr, `audit_schema_metadata failed: ${metaErr?.message}`).toBeNull();

      const audit = meta as {
        tables: Array<{ table_name: string; rls_enabled: boolean }>;
        policies: Array<{ tablename: string; policyname: string; cmd: string }>;
        triggers: Array<{ table_name: string; trigger_name: string }>;
        indexes: string[];
        rpc_privileges: Record<string, boolean>;
      };

      for (const table of EXPECTED_TABLES) {
        const found = audit.tables.find((t) => t.table_name === table);
        expect(found, `Missing table ${table}`).toBeDefined();
        expect(found?.rls_enabled, `RLS not enabled on ${table}`).toBe(true);
        const { error } = await admin.from(table).select("*").limit(1);
        expect(error, `Table ${table} inaccessible: ${error?.message}`).toBeNull();
      }

      // Verify RPC privileges on live DB
      expect(audit.rpc_privileges.create_workspace_anon).toBe(false);
      expect(audit.rpc_privileges.create_workspace_authenticated).toBe(false);
      expect(audit.rpc_privileges.create_workspace_service_role).toBe(true);
      expect(audit.rpc_privileges.redeem_invite_anon).toBe(false);
      expect(audit.rpc_privileges.redeem_invite_authenticated).toBe(false);
      expect(audit.rpc_privileges.redeem_invite_service_role).toBe(true);
      expect(audit.rpc_privileges.is_workspace_member_anon).toBe(false);
      expect(audit.rpc_privileges.is_workspace_member_authenticated).toBe(true);

      // Verify critical integrity triggers exist
      const triggerNames = new Set(audit.triggers.map((t) => t.trigger_name));
      expect(triggerNames.has("trg_enforce_max_two_members")).toBe(true);
      expect(triggerNames.has("trg_enforce_task_assignee_membership")).toBe(true);
      expect(triggerNames.has("trg_enforce_task_comment_consistency")).toBe(true);
      expect(triggerNames.has("trg_enforce_reminder_task_consistency")).toBe(true);

      console.info(
        "[LIVE_SCHEMA_AUDIT]",
        JSON.stringify({
          tableCount: audit.tables.length,
          allRlsEnabled: audit.tables.every((t) => t.rls_enabled),
          policyCount: audit.policies.length,
          policies: audit.policies.map((p) => `${p.tablename}:${p.policyname}:${p.cmd}`),
          triggerCount: audit.triggers.length,
          triggers: Array.from(triggerNames),
          indexCount: audit.indexes.length,
          rpcPrivileges: audit.rpc_privileges,
        })
      );

      // 2. Verify anon client cannot call SECURITY DEFINER RPCs or read private tables
      const anonRpc1 = await anonClient.rpc("create_workspace_with_owner", {
        p_name: "Hacker Space",
        p_user_id: "00000000-0000-0000-0000-000000000000",
      });
      expect(anonRpc1.error).not.toBeNull();

      const anonTasks = await anonClient.from("tasks").select("*").limit(1);
      expect(anonTasks.error).not.toBeNull();

      // 3. Create 3 temporary confirmed auth users
      const r1 = await admin.auth.admin.createUser({
        email: u1Email,
        password,
        email_confirm: true,
        user_metadata: { display_name: "Audit One" },
      });
      if (r1.error) throw new Error(`createUser u1 failed: ${r1.error.message}`);

      const r2 = await admin.auth.admin.createUser({
        email: u2Email,
        password,
        email_confirm: true,
        user_metadata: { display_name: "Audit Two" },
      });
      if (r2.error) throw new Error(`createUser u2 failed: ${r2.error.message}`);

      const r3 = await admin.auth.admin.createUser({
        email: u3Email,
        password,
        email_confirm: true,
        user_metadata: { display_name: "Audit Three" },
      });
      if (r3.error) throw new Error(`createUser u3 failed: ${r3.error.message}`);

      const u1Id = r1.data.user!.id;
      const u2Id = r2.data.user!.id;
      const u3Id = r3.data.user!.id;
      createdIds.push(u1Id, u2Id, u3Id);

      // Login as u1 & u3 via Supabase Auth to obtain real JWTs
      const login1 = await store.login({ email: u1Email, password });
      const login3 = await store.login({ email: u3Email, password });

      // 4. Verify authenticated non-service-role client CANNOT call locked-down RPCs
      const u3AuthClient = createClient(supabaseUrl!, supabaseAnonKey!, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { headers: { Authorization: `Bearer ${login3.accessToken}` } },
      });
      const authRpcErr = await u3AuthClient.rpc("create_workspace_with_owner", {
        p_name: "Bypass Attempt",
        p_user_id: u1Id,
      });
      expect(authRpcErr.error).not.toBeNull();

      // 5. Atomic workspace creation & invite flow
      const ws = await store.createWorkspace(u1Id, "Audit Space");
      expect(ws.name).toBe("Audit Space");

      const ws3 = await store.createWorkspace(u3Id, "Outsider Space");
      expect(ws3.name).toBe("Outsider Space");

      // Short-lived invite satisfies chk_invite_expiry (expires_at > created_at), then expires
      const expiredHash = hashInviteCode(`exp_${suffix}`);
      await store.createInviteCode(ws.id, u1Id, expiredHash, new Date(Date.now() + 700).toISOString());
      await new Promise((r) => setTimeout(r, 950));
      await expect(store.redeemInviteCode(expiredHash, u2Id)).rejects.toThrow(/expired/i);

      // Valid invite created & redeemed by u2
      const validHash = hashInviteCode(`ok_${suffix}`);
      await store.createInviteCode(ws.id, u1Id, validHash, new Date(Date.now() + 3600_000).toISOString());

      // Owner cannot redeem own invite (duplicate membership prevention)
      await expect(store.redeemInviteCode(validHash, u1Id)).rejects.toThrow();

      const joinedWs = await store.redeemInviteCode(validHash, u2Id);
      expect(joinedWs.id).toBe(ws.id);

      // Single-use & 2-member DB enforcement blocks u3 (even directly via admin insert on workspace_members!)
      await expect(store.redeemInviteCode(validHash, u3Id)).rejects.toThrow();
      const extraMember = await admin
        .from("workspace_members")
        .insert({ workspace_id: ws.id, user_id: u3Id, role: "partner" });
      expect(extraMember.error).not.toBeNull();

      // 6. Outsider u3 receives 403 on workspace members endpoint & 0 rows via direct RLS client
      const outsiderApiRes = await api({
        method: "GET",
        path: `/api/v1/workspaces/${ws.id}/members`,
        query: {},
        headers: { authorization: `Bearer ${login3.accessToken}` },
        body: undefined,
        clientIp: "127.0.0.1",
      });
      expect(outsiderApiRes.status).toBe(403);

      // 7. Task CRUD + assignee enforcement + cross-workspace comment/reminder consistency
      const task = await store.createTask(ws.id, u1Id, {
        title: "Verify live Supabase",
        priority: "high",
        category: "Home",
        dueDate: "2026-12-20",
        assigneeIds: [u1Id, u2Id],
      });
      expect(task.assignees).toHaveLength(2);

      // Direct RLS client for outsider u3 sees 0 tasks in ws
      const { data: rlsTasks } = await u3AuthClient.from("tasks").select("*").eq("workspace_id", ws.id);
      expect(rlsTasks ?? []).toHaveLength(0);

      // Outsider u3 cannot insert a comment into their own workspace referencing ws's task_id!
      const crossCommentRls = await u3AuthClient.from("task_comments").insert({
        task_id: task.id,
        workspace_id: ws3.id,
        author_id: u3Id,
        body: "Cross-workspace probe",
      });
      expect(crossCommentRls.error).not.toBeNull();

      // Trigger also blocks even privileged mismatch between task_comments.workspace_id and tasks.workspace_id
      const crossCommentTrigger = await admin.from("task_comments").insert({
        task_id: task.id,
        workspace_id: ws3.id,
        author_id: u3Id,
        body: "Trigger probe",
      });
      expect(crossCommentTrigger.error).not.toBeNull();

      // Trigger blocks mismatched reminder task_id/workspace_id
      const crossReminderTrigger = await admin.from("reminders").insert({
        workspace_id: ws3.id,
        task_id: task.id,
        created_by: u3Id,
        title: "Cross-workspace reminder",
        remind_at: "2026-12-20T09:00:00Z",
      });
      expect(crossReminderTrigger.error).not.toBeNull();

      // Valid comment by partner u2 succeeds
      const comment = await store.addTaskComment(ws.id, u2Id, task.id, "Partner comment verified");
      expect(comment.body).toBe("Partner comment verified");

      // Bad assignee (u3) rejected
      await expect(
        store.createTask(ws.id, u1Id, {
          title: "Bad assignee",
          priority: "low",
          category: "Home",
          assigneeIds: [u3Id],
        })
      ).rejects.toThrow();

      const completed = await store.setTaskCompletion(ws.id, u2Id, task.id, true);
      expect(completed.status).toBe("completed");

      const ev = await store.createCalendarEvent(ws.id, u1Id, {
        title: "Audit Event",
        eventDate: "2026-12-20",
        allDay: true,
      });
      expect(ev.title).toBe("Audit Event");

      const rem = await store.createReminder(ws.id, u1Id, {
        taskId: task.id,
        title: "Audit Reminder",
        remindAt: "2026-12-20T09:00:00Z",
      });
      expect(rem.title).toBe("Audit Reminder");

      const notifs = await store.listNotifications(ws.id, u1Id, 1, 20);
      expect(notifs.data.length).toBeGreaterThanOrEqual(1);
      const marked = await store.markNotificationRead(ws.id, u1Id, notifs.data[0]!.id, true);
      expect(marked.isRead).toBe(true);

      const act = await store.listActivity(ws.id, 1, 20);
      expect(act.data.length).toBeGreaterThanOrEqual(4);

      const analytics = await store.getWeeklyAnalytics(ws.id);
      expect(analytics.summary.totalTasks).toBe(1);
      expect(analytics.summary.completedTasks).toBe(1);

      // Verify /auth/me through API handler with real JWT
      const meRes = await api({
        method: "GET",
        path: "/api/v1/auth/me",
        query: {},
        headers: { authorization: `Bearer ${login1.accessToken}` },
        body: undefined,
        clientIp: "127.0.0.1",
      });
      expect(meRes.status).toBe(200);
    } finally {
      for (const id of createdIds) {
        await admin.auth.admin.deleteUser(id).catch(() => undefined);
      }
      // Also sweep any orphaned audit_u* test users left by an aborted timeout run
      const listed = await admin.auth.admin.listUsers({ page: 1, perPage: 100 });
      for (const u of listed.data?.users ?? []) {
        if (u.email && /^audit_u[123]_\d+_[a-z0-9]+@example\.com$/.test(u.email)) {
          await admin.auth.admin.deleteUser(u.id).catch(() => undefined);
        }
      }
    }
  },
  30_000
  );
});
