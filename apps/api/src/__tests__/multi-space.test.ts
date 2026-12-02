import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type {
  ConversationSummary,
  MediaItem,
  Memory,
  NotificationItem,
  PaginatedResponse,
  Task,
  UploadIntentResponse,
  Workspace,
  WorkspaceSummary,
} from "@togetherly/types";
import type { AuthSessionResult } from "../lib/store.js";
import { MemoryStore } from "../lib/memory-store.js";
import { createApiHandler } from "../router.js";

const JPEG_MAGIC = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

async function invoke(
  handler: ReturnType<typeof createApiHandler>,
  method: string,
  reqPath: string,
  options: { token?: string; workspaceId?: string; body?: unknown } = {}
) {
  return handler({
    method,
    path: `/api/v1${reqPath}`,
    query: {},
    headers: {
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...(options.workspaceId ? { "x-workspace-id": options.workspaceId } : {}),
    },
    body: options.body,
    clientIp: "127.0.0.1",
  });
}

async function registerUser(
  handler: ReturnType<typeof createApiHandler>,
  email: string,
  displayName: string,
  password = "Password123!"
) {
  const res = await invoke(handler, "POST", "/auth/register", {
    body: { email, displayName, password },
  });
  expect(res.status).toBe(201);
  return { ...(res.body as AuthSessionResult), password };
}

describe("Multi-Space Architecture (2-8 Members, Isolation & Lifecycle)", () => {
  it("1 & 5. allows one user to create, join, list, and switch between multiple spaces", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);
    const alice = await registerUser(api, "alice@example.com", "Alice");
    const bob = await registerUser(api, "bob@example.com", "Bob");

    const s1 = (
      (
        await invoke(api, "POST", "/workspaces", {
          token: alice.accessToken,
          body: { name: "Space Alpha", theme: "blush" },
        })
      ).body as { workspace: Workspace }
    ).workspace;

    const s2 = (
      (
        await invoke(api, "POST", "/workspaces", {
          token: bob.accessToken,
          body: { name: "Space Beta", theme: "sage" },
        })
      ).body as { workspace: Workspace }
    ).workspace;

    const inv = await invoke(api, "POST", "/workspaces/invite-codes", {
      token: bob.accessToken,
      workspaceId: s2.id,
      body: {},
    });
    expect(inv.status).toBe(201);

    const joinRes = await invoke(api, "POST", "/workspaces/join", {
      token: alice.accessToken,
      body: { code: (inv.body as { code: string }).code },
    });
    expect(joinRes.status).toBe(200);

    const listRes = await invoke(api, "GET", "/workspaces", { token: alice.accessToken });
    expect(listRes.status).toBe(200);
    const spaces = (listRes.body as { spaces: WorkspaceSummary[] }).spaces;
    expect(spaces).toHaveLength(2);
    expect(spaces.map((s) => s.workspace.id).sort()).toEqual([s1.id, s2.id].sort());

    // Switch context via X-Workspace-Id header
    const cur1 = await invoke(api, "GET", "/workspaces/current", {
      token: alice.accessToken,
      workspaceId: s1.id,
    });
    expect((cur1.body as { workspace: Workspace }).workspace.id).toBe(s1.id);

    const cur2 = await invoke(api, "GET", "/workspaces/current", {
      token: alice.accessToken,
      workspaceId: s2.id,
    });
    expect((cur2.body as { workspace: Workspace }).workspace.id).toBe(s2.id);
  });

  it("2, 3 & 4. enforces min 2 / max 8 members and rejects 9th member including concurrent joins", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);
    const owner = await registerUser(api, "owner8@example.com", "Owner");

    const space = (
      (
        await invoke(api, "POST", "/workspaces", {
          token: owner.accessToken,
          body: { name: "Eight Member Space" },
        })
      ).body as { workspace: Workspace }
    ).workspace;

    // 2. Last member cannot leave (min 2 rule / no silent deletion)
    const leaveAlone = await invoke(api, "POST", "/workspaces/current/leave", {
      token: owner.accessToken,
      workspaceId: space.id,
      body: {},
    });
    expect(leaveAlone.status).toBe(409);

    // 3. Join 7 more members (total 8)
    for (let i = 2; i <= 8; i++) {
      const member = await registerUser(api, `m${i}@example.com`, `Member ${i}`);
      const inv = await invoke(api, "POST", "/workspaces/invite-codes", {
        token: owner.accessToken,
        workspaceId: space.id,
        body: {},
      });
      expect(inv.status).toBe(201);
      const j = await invoke(api, "POST", "/workspaces/join", {
        token: member.accessToken,
        body: { code: (inv.body as { code: string }).code },
      });
      expect(j.status).toBe(200);
    }

    // 4a. Invite generation for 9th member fails (409 WORKSPACE_FULL)
    const ninthInv = await invoke(api, "POST", "/workspaces/invite-codes", {
      token: owner.accessToken,
      workspaceId: space.id,
      body: {},
    });
    expect(ninthInv.status).toBe(409);

    // 4b. Concurrent join race for 8th slot -> at most 8 members
    const owner2 = await registerUser(api, "owner-race@example.com", "Owner Race");
    const raceSpace = (
      (
        await invoke(api, "POST", "/workspaces", {
          token: owner2.accessToken,
          body: { name: "Race Space" },
        })
      ).body as { workspace: Workspace }
    ).workspace;

    for (let i = 2; i <= 7; i++) {
      const m = await registerUser(api, `r${i}@example.com`, `Race ${i}`);
      const inv = await invoke(api, "POST", "/workspaces/invite-codes", {
        token: owner2.accessToken,
        workspaceId: raceSpace.id,
        body: {},
      });
      await invoke(api, "POST", "/workspaces/join", {
        token: m.accessToken,
        body: { code: (inv.body as { code: string }).code },
      });
    }

    const inv8 = await invoke(api, "POST", "/workspaces/invite-codes", {
      token: owner2.accessToken,
      workspaceId: raceSpace.id,
      body: {},
    });
    const code8 = (inv8.body as { code: string }).code;
    const candA = await registerUser(api, "candA@example.com", "Cand A");
    const candB = await registerUser(api, "candB@example.com", "Cand B");

    const [joinA, joinB] = await Promise.all([
      invoke(api, "POST", "/workspaces/join", { token: candA.accessToken, body: { code: code8 } }),
      invoke(api, "POST", "/workspaces/join", { token: candB.accessToken, body: { code: code8 } }),
    ]);
    const statuses = [joinA.status, joinB.status].sort();
    expect(statuses).toEqual([200, 409]);
    const finalMembers = await store.getWorkspaceMembers(raceSpace.id);
    expect(finalMembers).toHaveLength(8);
  });

  it("6, 7, 8, 9, 11 & 12. enforces strict space isolation across tasks, memories, chat, media, notifications, and group invites", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const alice = await registerUser(api, "iso-a@example.com", "Alice");
    const bob = await registerUser(api, "iso-b@example.com", "Bob");

    const spaceA = (
      (
        await invoke(api, "POST", "/workspaces", {
          token: alice.accessToken,
          body: { name: "Space A" },
        })
      ).body as { workspace: Workspace }
    ).workspace;

    const spaceB = (
      (
        await invoke(api, "POST", "/workspaces", {
          token: bob.accessToken,
          body: { name: "Space B" },
        })
      ).body as { workspace: Workspace }
    ).workspace;

    // Bob creates task, memory, media, and group conversation in Space B
    await invoke(api, "POST", "/tasks", {
      token: bob.accessToken,
      workspaceId: spaceB.id,
      body: { title: "Secret Space B Task" },
    });

    const intentB = (
      await invoke(api, "POST", "/media/upload-intents", {
        token: bob.accessToken,
        workspaceId: spaceB.id,
        body: {
          scope: "workspace",
          fileName: "secret-b.jpg",
          mimeType: "image/jpeg",
          fileSizeBytes: 1024,
          kind: "image",
        },
      })
    ).body as UploadIntentResponse;
    store.setStorageObjectForTest(intentB.storagePath, JPEG_MAGIC, 1024);
    const mediaB = (
      (
        await invoke(api, "POST", `/media/upload-intents/${intentB.intentId}/complete`, {
          token: bob.accessToken,
          workspaceId: spaceB.id,
          body: { isMemory: true },
        })
      ).body as { media: MediaItem }
    ).media;

    const memB = (
      (
        await invoke(api, "POST", "/memories", {
          token: bob.accessToken,
          workspaceId: spaceB.id,
          body: { title: "Secret B Memory", mediaIds: [mediaB.id], coverMediaId: mediaB.id },
        })
      ).body as { memory: Memory }
    ).memory;

    const convB = (
      (
        await invoke(api, "POST", "/conversations/groups", {
          token: bob.accessToken,
          workspaceId: spaceB.id,
          body: { name: "Space B Group", memberEmails: [] },
        })
      ).body as { conversation: ConversationSummary }
    ).conversation;

    await invoke(api, "POST", `/conversations/${convB.id}/messages`, {
      token: bob.accessToken,
      workspaceId: spaceB.id,
      body: { body: "Secret B Message" },
    });

    // 6. Space A member cannot read Space B tasks (403 on X-Workspace-Id: SpaceB; empty in Space A)
    expect(
      (await invoke(api, "GET", "/tasks", { token: alice.accessToken, workspaceId: spaceB.id }))
        .status
    ).toBe(403);
    const aliceTasks = await invoke(api, "GET", "/tasks", {
      token: alice.accessToken,
      workspaceId: spaceA.id,
    });
    expect((aliceTasks.body as PaginatedResponse<Task>).data).toHaveLength(0);

    // 7. Space A member cannot read Space B memories
    expect(
      (
        await invoke(api, "GET", `/memories/${memB.id}`, {
          token: alice.accessToken,
          workspaceId: spaceA.id,
        })
      ).status
    ).toBe(404);

    // 8. Space A member cannot read Space B messages
    expect(
      (
        await invoke(api, "GET", `/conversations/${convB.id}/messages`, {
          token: alice.accessToken,
          workspaceId: spaceA.id,
        })
      ).status
    ).toBe(404);

    // 9. Space A member cannot access Space B media URLs
    expect(
      (
        await invoke(api, "POST", "/media/signed-urls", {
          token: alice.accessToken,
          workspaceId: spaceA.id,
          body: { mediaIds: [mediaB.id] },
        })
      ).status
    ).toBe(403);

    // 11. Notification isolation (Space A member never sees Space B notifications)
    const aliceNotifs = await invoke(api, "GET", "/notifications", {
      token: alice.accessToken,
      workspaceId: spaceA.id,
    });
    expect((aliceNotifs.body as PaginatedResponse<NotificationItem>).data).toHaveLength(0);

    // 12. Cross-space conversation membership rejected
    const crossGroup = await invoke(api, "POST", "/conversations/groups", {
      token: alice.accessToken,
      workspaceId: spaceA.id,
      body: { name: "Cross Space Attempt", memberEmails: ["iso-b@example.com"] },
    });
    expect(crossGroup.status).toBe(403);
  });

  it("13, 14 & 15. supports leaving, deleting one space, and account deletion across multiple spaces", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);
    const alice = await registerUser(api, "multi-a@example.com", "Alice");
    const bob = await registerUser(api, "multi-b@example.com", "Bob");

    const spaceA = (
      (
        await invoke(api, "POST", "/workspaces", {
          token: alice.accessToken,
          body: { name: "Alice Solo" },
        })
      ).body as { workspace: Workspace }
    ).workspace;

    const spaceB = (
      (
        await invoke(api, "POST", "/workspaces", {
          token: alice.accessToken,
          body: { name: "Alice & Bob" },
        })
      ).body as { workspace: Workspace }
    ).workspace;

    const invB = await invoke(api, "POST", "/workspaces/invite-codes", {
      token: alice.accessToken,
      workspaceId: spaceB.id,
      body: {},
    });
    await invoke(api, "POST", "/workspaces/join", {
      token: bob.accessToken,
      body: { code: (invB.body as { code: string }).code },
    });

    const spaceC = (
      (
        await invoke(api, "POST", "/workspaces", {
          token: bob.accessToken,
          body: { name: "Bob & Alice" },
        })
      ).body as { workspace: Workspace }
    ).workspace;

    const invC = await invoke(api, "POST", "/workspaces/invite-codes", {
      token: bob.accessToken,
      workspaceId: spaceC.id,
      body: {},
    });
    await invoke(api, "POST", "/workspaces/join", {
      token: alice.accessToken,
      body: { code: (invC.body as { code: string }).code },
    });

    // 13. Alice leaves Space C -> preserves Space A and Space B
    const leaveC = await invoke(api, "POST", "/workspaces/current/leave", {
      token: alice.accessToken,
      workspaceId: spaceC.id,
      body: {},
    });
    expect(leaveC.status).toBe(200);
    const aliceSpacesAfterLeave = (
      (await invoke(api, "GET", "/workspaces", { token: alice.accessToken })).body as {
        spaces: WorkspaceSummary[];
      }
    ).spaces;
    expect(aliceSpacesAfterLeave.map((s) => s.workspace.id).sort()).toEqual(
      [spaceA.id, spaceB.id].sort()
    );

    // 14. Alice deletes Space A -> Space B & Bob's Space C remain intact
    const delA = await invoke(api, "DELETE", "/workspaces/current", {
      token: alice.accessToken,
      workspaceId: spaceA.id,
    });
    expect(delA.status).toBe(200);
    expect(
      (await invoke(api, "GET", "/workspaces/current", { token: alice.accessToken, workspaceId: spaceB.id }))
        .status
    ).toBe(200);

    // 15. Alice deletes her account -> Space B transfers ownership to Bob, Bob's Space C intact
    const delAcc = await invoke(api, "DELETE", "/account", {
      token: alice.accessToken,
      body: { password: alice.password, confirmation: "DELETE MY ACCOUNT" },
    });
    expect(delAcc.status).toBe(200);

    const bobSpaces = (
      (await invoke(api, "GET", "/workspaces", { token: bob.accessToken })).body as {
        spaces: WorkspaceSummary[];
      }
    ).spaces;
    expect(bobSpaces).toHaveLength(2);
    expect(bobSpaces.every((s) => s.role === "owner")).toBe(true);
  });

  it("10 & 16. verifies Realtime channel isolation and cache clearing on space switch in frontend sources", () => {
    const chatRt = fs.readFileSync(
      path.resolve(import.meta.dirname, "../../../web/src/hooks/useChatRealtime.ts"),
      "utf8"
    );
    const switchHook = fs.readFileSync(
      path.resolve(import.meta.dirname, "../../../web/src/hooks/useSwitchSpace.ts"),
      "utf8"
    );

    expect(chatRt).toContain("`chat-list-${workspaceId}`");
    expect(chatRt).toContain("`workspace_id=eq.${workspaceId}`");
    expect(switchHook).toContain("clearSpaceScopedCaches");
    expect(switchHook).toContain("queryClient.cancelQueries()");
  });

  it("17. enforces pending_setup -> active -> pending_setup lifecycle, concurrent 8-member capacity, and unauthorized RPC rejection", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const owner = await registerUser(api, "m6owner@example.com", "Owner M6");
    const created = await invoke(api, "POST", "/workspaces", {
      token: owner.accessToken,
      body: { name: "Lifecycle Space" },
    });
    expect(created.status).toBe(201);
    const space = (created.body as { workspace: Workspace }).workspace;
    expect(space.status).toBe("pending_setup");

    // 2nd member joins -> transitions pending_setup -> active
    const m2 = await registerUser(api, "m6user2@example.com", "User 2");
    const inv2 = await invoke(api, "POST", "/workspaces/invite-codes", {
      token: owner.accessToken,
      workspaceId: space.id,
      body: {},
    });
    const join2 = await invoke(api, "POST", "/workspaces/join", {
      token: m2.accessToken,
      body: { code: (inv2.body as { code: string }).code },
    });
    expect(join2.status).toBe(200);
    expect((join2.body as { workspace: Workspace }).workspace.status).toBe("active");

    // Unauthenticated RPC/API access is rejected (401)
    const unauthCreate = await invoke(api, "POST", "/workspaces", {
      body: { name: "Hacker Space" },
    });
    expect(unauthCreate.status).toBe(401);

    // Fill space up to 7 members, then race two users for the 8th slot
    for (let i = 3; i <= 7; i++) {
      const u = await registerUser(api, `m6user${i}@example.com`, `User ${i}`);
      const inv = await invoke(api, "POST", "/workspaces/invite-codes", {
        token: owner.accessToken,
        workspaceId: space.id,
        body: {},
      });
      const j = await invoke(api, "POST", "/workspaces/join", {
        token: u.accessToken,
        body: { code: (inv.body as { code: string }).code },
      });
      expect(j.status).toBe(200);
    }

    const u8 = await registerUser(api, "m6user8@example.com", "User 8");
    const u9 = await registerUser(api, "m6user9@example.com", "User 9");
    const inv8 = await invoke(api, "POST", "/workspaces/invite-codes", {
      token: owner.accessToken,
      workspaceId: space.id,
      body: {},
    });
    const code8 = (inv8.body as { code: string }).code;

    const [r8, r9] = await Promise.all([
      invoke(api, "POST", "/workspaces/join", { token: u8.accessToken, body: { code: code8 } }),
      invoke(api, "POST", "/workspaces/join", { token: u9.accessToken, body: { code: code8 } }),
    ]);
    const statuses = [r8.status, r9.status].sort();
    expect(statuses).toEqual([200, 409]);

    // When 2-member active space loses a member via leave or account deletion, it returns to pending_setup
    const space2Res = await invoke(api, "POST", "/workspaces", {
      token: owner.accessToken,
      body: { name: "Two Member Lifecycle" },
    });
    const space2 = (space2Res.body as { workspace: Workspace }).workspace;
    expect(space2.status).toBe("pending_setup");

    const invS2 = await invoke(api, "POST", "/workspaces/invite-codes", {
      token: owner.accessToken,
      workspaceId: space2.id,
      body: {},
    });
    const joinS2 = await invoke(api, "POST", "/workspaces/join", {
      token: u9.accessToken,
      body: { code: (invS2.body as { code: string }).code },
    });
    expect(joinS2.status).toBe(200);
    expect((joinS2.body as { workspace: Workspace }).workspace.status).toBe("active");

    const delU9 = await invoke(api, "DELETE", "/account", {
      token: u9.accessToken,
      body: { password: u9.password, confirmation: "DELETE MY ACCOUNT" },
    });
    expect(delU9.status).toBe(200);

    const ownerSpace2 = await invoke(api, "GET", "/workspaces/current", {
      token: owner.accessToken,
      workspaceId: space2.id,
    });
    expect(ownerSpace2.status).toBe(200);
    expect((ownerSpace2.body as { workspace: Workspace }).workspace.status).toBe("pending_setup");
  });

  it("18. verifies Migration 006 SQL hardening invariants (SECURITY DEFINER, grants, unique indexes, triggers, lifecycle)", () => {
    const sql = fs.readFileSync(
      path.resolve(import.meta.dirname, "../../../../supabase/migrations/006_multi_space_architecture.sql"),
      "utf8"
    );

    // 1. Preflight data integrity assertions
    expect(sql).toContain("HAVING COUNT(*) > 8");
    expect(sql).toContain("Migration 006 aborted: workspace");
    expect(sql).toContain("Migration 006 aborted: conversation_members contains cross-workspace inconsistency");

    // 2. SECURITY DEFINER safety, session_user/jwt role check, & grants
    expect(sql).toContain("v_caller_uid := auth.uid()");
    expect(sql).toContain("session_user NOT IN ('service_role', 'postgres', 'supabase_admin')");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.create_workspace_with_owner(TEXT, UUID) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.create_workspace_with_owner(TEXT, UUID) TO service_role;");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.redeem_invite_code(TEXT, UUID) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.redeem_invite_code(TEXT, UUID) TO service_role;");
    expect(sql).toContain("REVOKE ALL ON FUNCTION public.prepare_account_deletion(UUID) FROM PUBLIC, anon, authenticated;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.prepare_account_deletion(UUID) TO service_role;");

    // 3. Idempotent workspaces constraints & lifecycle triggers
    expect(sql).toContain("chk_workspaces_status_valid");
    expect(sql).toContain("ALTER COLUMN status SET NOT NULL");
    expect(sql).toContain("trg_enforce_workspace_insert_pending_setup");
    expect(sql).toContain("trg_enforce_workspace_active_min_members");
    expect(sql).toContain("pg_catalog.pg_try_advisory_xact_lock");
    expect(sql).toContain("trg_reconcile_workspace_lifecycle");

    // 4. Reject workspace_id moves + max 8 members on INSERT and UPDATE OF workspace_id
    expect(sql).toContain("trg_a_enforce_workspace_member_ws_immutable");
    expect(sql).toContain("BEFORE INSERT OR UPDATE OF workspace_id ON public.workspace_members");
    expect(sql).toContain("member_count >= 8");

    // 5. Standalone unique index & exact {workspace_id, user_id} composite constraint preservation
    expect(sql).toContain("pg_catalog.pg_index");
    expect(sql).toContain("i.indnkeyatts = 2");
    expect(sql).toContain("i.indexprs IS NULL");
    expect(sql).toContain("DROP INDEX IF EXISTS public.%I");
    expect(sql).toContain("ARRAY['user_id', 'workspace_id']::text[]");
    expect(sql).toContain("uq_workspace_member UNIQUE (workspace_id, user_id)");

    // 6. Chat isolation: missing conversation check + FOR KEY SHARE + strict workspace_id immutability
    expect(sql).toContain("Conversation does not exist");
    expect(sql).toContain("FOR KEY SHARE");
    expect(sql).toContain("trg_enforce_conversation_workspace_immutability");
    expect(sql).not.toContain("pg_trigger_depth");
    expect(sql).toContain("trg_cleanup_workspace_conversations");
  });

  it("19. cleans up conversations/messages on solo & multi-conv workspace deletion and preserves multi-space isolation (MemoryStore)", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const alice = await registerUser(api, "delconv-alice@example.com", "Alice");
    const bob = await registerUser(api, "delconv-bob@example.com", "Bob");

    // Solo workspace WITH multiple conversations and messages
    const soloWithChat = (
      (await invoke(api, "POST", "/workspaces", { token: alice.accessToken, body: { name: "Solo Chat" } }))
        .body as { workspace: Workspace }
    ).workspace;

    const grp1 = (
      (
        await invoke(api, "POST", "/conversations/groups", {
          token: alice.accessToken,
          workspaceId: soloWithChat.id,
          body: { name: "Notes 1", memberUserIds: [] },
        })
      ).body as { conversation: { id: string } }
    ).conversation;
    const grp2 = (
      (
        await invoke(api, "POST", "/conversations/groups", {
          token: alice.accessToken,
          workspaceId: soloWithChat.id,
          body: { name: "Notes 2", memberUserIds: [] },
        })
      ).body as { conversation: { id: string } }
    ).conversation;

    await invoke(api, "POST", `/conversations/${grp1.id}/messages`, {
      token: alice.accessToken,
      workspaceId: soloWithChat.id,
      body: { body: "Message in Notes 1" },
    });
    await invoke(api, "POST", `/conversations/${grp2.id}/messages`, {
      token: alice.accessToken,
      workspaceId: soloWithChat.id,
      body: { body: "Message in Notes 2" },
    });

    // Solo workspace WITHOUT conversations
    const soloEmpty = (
      (await invoke(api, "POST", "/workspaces", { token: alice.accessToken, body: { name: "Solo Empty" } }))
        .body as { workspace: Workspace }
    ).workspace;

    // Shared workspace between Alice & Bob
    const shared = (
      (await invoke(api, "POST", "/workspaces", { token: alice.accessToken, body: { name: "Shared Space" } }))
        .body as { workspace: Workspace }
    ).workspace;
    const inv = await invoke(api, "POST", "/workspaces/invite-codes", {
      token: alice.accessToken,
      workspaceId: shared.id,
      body: {},
    });
    await invoke(api, "POST", "/workspaces/join", {
      token: bob.accessToken,
      body: { code: (inv.body as { code: string }).code },
    });

    // Delete empty workspace cleanly
    const delEmpty = await invoke(api, "DELETE", "/workspaces/current", {
      token: alice.accessToken,
      workspaceId: soloEmpty.id,
    });
    expect(delEmpty.status).toBe(200);

    // Delete solo workspace with multiple conversations -> conversations become inaccessible from other spaces
    const delWithChat = await invoke(api, "DELETE", "/workspaces/current", {
      token: alice.accessToken,
      workspaceId: soloWithChat.id,
    });
    expect(delWithChat.status).toBe(200);

    // Other workspace cannot access deleted workspace's conversations
    const crossRead = await invoke(api, "GET", `/conversations/${grp1.id}`, {
      token: bob.accessToken,
      workspaceId: shared.id,
    });
    expect([403, 404]).toContain(crossRead.status);

    // Another solo workspace with a conversation deleted via Alice's account deletion
    const soloAccDel = (
      (await invoke(api, "POST", "/workspaces", { token: alice.accessToken, body: { name: "Solo Account Del" } }))
        .body as { workspace: Workspace }
    ).workspace;
    const grpAccDel = (
      (
        await invoke(api, "POST", "/conversations/groups", {
          token: alice.accessToken,
          workspaceId: soloAccDel.id,
          body: { name: "Private Before Delete", memberUserIds: [] },
        })
      ).body as { conversation: { id: string } }
    ).conversation;
    await invoke(api, "POST", `/conversations/${grpAccDel.id}/messages`, {
      token: alice.accessToken,
      workspaceId: soloAccDel.id,
      body: { body: "Secret msg" },
    });

    const delAlice = await invoke(api, "DELETE", "/account", {
      token: alice.accessToken,
      body: { password: alice.password, confirmation: "DELETE MY ACCOUNT" },
    });
    expect(delAlice.status).toBe(200);

    // Bob's shared space remains intact (now pending_setup with Bob as owner), and deleted workspace conv is inaccessible
    const bobShared = await invoke(api, "GET", "/workspaces/current", {
      token: bob.accessToken,
      workspaceId: shared.id,
    });
    expect(bobShared.status).toBe(200);
    expect((bobShared.body as { workspace: Workspace }).workspace.status).toBe("pending_setup");

    const bobReadDeleted = await invoke(api, "GET", `/conversations/${grpAccDel.id}`, {
      token: bob.accessToken,
      workspaceId: shared.id,
    });
    expect([403, 404]).toContain(bobReadDeleted.status);
  });

  it("20. enforces CORS X-Workspace-Id header, strict UUID validation, /auth/me error propagation, and cross-space media isolation", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const opt = await api({
      method: "OPTIONS",
      path: "/api/v1/tasks",
      headers: { origin: "http://localhost:5173" },
      query: {},
      body: undefined,
      clientIp: "127.0.0.1",
    });
    expect(opt.status).toBe(204);
    expect(opt.headers["Access-Control-Allow-Headers"]).toContain("X-Workspace-Id");

    const alice = await registerUser(api, "sec-alice@example.com", "Alice");
    const spaceA = (
      (await invoke(api, "POST", "/workspaces", { token: alice.accessToken, body: { name: "Space A" } }))
        .body as { workspace: Workspace }
    ).workspace;
    const spaceB = (
      (await invoke(api, "POST", "/workspaces", { token: alice.accessToken, body: { name: "Space B" } }))
        .body as { workspace: Workspace }
    ).workspace;

    // Malformed 36-char string must not pass UUID route regex
    const badTask = await invoke(api, "GET", "/tasks/------------------------------------", {
      token: alice.accessToken,
      workspaceId: spaceA.id,
    });
    expect(badTask.status).toBe(404);

    // /auth/me must propagate invalid X-Workspace-Id instead of masking it
    const badMe = await invoke(api, "GET", "/auth/me", {
      token: alice.accessToken,
      workspaceId: "not-a-valid-uuid",
    });
    expect(badMe.status).toBe(400);

    // Cross-space upload intent targeting Space B conversation while active workspace is Space A must fail
    const convB = (
      (
        await invoke(api, "POST", "/conversations/groups", {
          token: alice.accessToken,
          workspaceId: spaceB.id,
          body: { name: "B Group", memberUserIds: [] },
        })
      ).body as { conversation: { id: string } }
    ).conversation;

    const crossUpload = await invoke(api, "POST", "/media/upload-intents", {
      token: alice.accessToken,
      workspaceId: spaceA.id,
      body: {
        scope: "conversation",
        conversationId: convB.id,
        kind: "image",
        fileName: "photo.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: 1024,
      },
    });
    expect(crossUpload.status).toBe(404);

    // Legitimate Space B upload -> Space A cannot request signed URL for Space B conversation media
    const okIntent = await invoke(api, "POST", "/media/upload-intents", {
      token: alice.accessToken,
      workspaceId: spaceB.id,
      body: {
        scope: "conversation",
        conversationId: convB.id,
        kind: "image",
        fileName: "photo.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: 1024,
      },
    });
    expect(okIntent.status).toBe(201);
    const intentBody = okIntent.body as { intentId: string; storagePath: string };
    store.setStorageObjectForTest(intentBody.storagePath, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]));
    const completed = await invoke(api, "POST", `/media/upload-intents/${intentBody.intentId}/complete`, {
      token: alice.accessToken,
      body: {},
    });
    expect(completed.status).toBe(201);
    const mediaId = (completed.body as { media: { id: string } }).media.id;

    const crossSigned = await invoke(api, "POST", "/media/signed-urls", {
      token: alice.accessToken,
      workspaceId: spaceA.id,
      body: { mediaIds: [mediaId] },
    });
    expect(crossSigned.status).toBe(403);
  });
});
