import { describe, expect, it, vi } from "vitest";
import type {
  ChatMessage,
  DeleteAccountResult,
  MediaItem,
  Memory,
  UploadIntentResponse,
  Workspace,
} from "@togetherly/types";
import type { AuthSessionResult } from "../lib/store.js";
import { MemoryStore } from "../lib/memory-store.js";
import { SupabaseStore } from "../lib/supabase-store.js";
import { createApiHandler } from "../router.js";

const JPEG_MAGIC = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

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
  return {
    ...(res.body as AuthSessionResult),
    password,
  };
}

async function uploadImage(
  store: MemoryStore,
  handler: ReturnType<typeof createApiHandler>,
  token: string,
  fileName: string,
  scope: "workspace" | "conversation" = "workspace",
  conversationId?: string
) {
  const intentRes = await invoke(handler, "POST", "/media/upload-intents", {
    token,
    body: {
      scope,
      ...(conversationId ? { conversationId } : {}),
      fileName,
      mimeType: "image/jpeg",
      fileSizeBytes: 1024,
      kind: "image",
    },
  });
  expect(intentRes.status).toBe(201);
  const intent = intentRes.body as UploadIntentResponse;
  store.setStorageObjectForTest(intent.storagePath, JPEG_MAGIC, 1024);

  const compRes = await invoke(handler, "POST", `/media/upload-intents/${intent.intentId}/complete`, {
    token,
    body: { isMemory: scope === "workspace" },
  });
  expect(compRes.status).toBe(201);
  return {
    media: (compRes.body as { media: MediaItem }).media,
    storagePath: intent.storagePath,
  };
}

describe("Delete Account End-to-End Lifecycle", () => {
  it("1 & 11. deletes sole-member account, revokes session, and blocks old token access", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);
    const u1 = await registerUser(api, "solo@example.com", "Solo User");

    const wsRes = await invoke(api, "POST", "/workspaces", {
      token: u1.accessToken,
      body: { name: "Solo Space" },
    });
    expect(wsRes.status).toBe(201);

    const delRes = await invoke(api, "DELETE", "/account", {
      token: u1.accessToken,
      body: { password: u1.password, confirmation: "DELETE MY ACCOUNT" },
    });
    expect(delRes.status).toBe(200);
    expect((delRes.body as DeleteAccountResult).deleted).toBe(true);

    // 11. Old token cannot access any protected endpoint
    expect((await invoke(api, "GET", "/auth/me", { token: u1.accessToken })).status).toBe(401);
    expect((await invoke(api, "GET", "/tasks", { token: u1.accessToken })).status).toBe(401);
    expect((await invoke(api, "GET", "/memories", { token: u1.accessToken })).status).toBe(401);
  });

  it("2. rejects wrong password and preserves account", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);
    const u1 = await registerUser(api, "wrongpw@example.com", "User");

    const badRes = await invoke(api, "DELETE", "/account", {
      token: u1.accessToken,
      body: { password: "WrongPassword999!", confirmation: "DELETE MY ACCOUNT" },
    });
    expect(badRes.status).toBe(401);

    // Account still active
    expect((await invoke(api, "GET", "/auth/me", { token: u1.accessToken })).status).toBe(200);
  });

  it("3. rejects unauthenticated deletion attempt", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const res = await invoke(api, "DELETE", "/account", {
      body: { password: "Password123!", confirmation: "DELETE MY ACCOUNT" },
    });
    expect(res.status).toBe(401);
  });

  it("4. ignores userId in request body and never deletes another user's account", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);
    const u1 = await registerUser(api, "attacker@example.com", "User One");
    const u2 = await registerUser(api, "victim@example.com", "User Two");

    const res = await invoke(api, "DELETE", "/account", {
      token: u1.accessToken,
      body: {
        userId: u2.user.id,
        password: u1.password,
        confirmation: "DELETE MY ACCOUNT",
      },
    });
    expect(res.status).toBe(200);

    // u1 is deleted, u2 remains completely intact
    expect((await invoke(api, "GET", "/auth/me", { token: u1.accessToken })).status).toBe(401);
    expect((await invoke(api, "GET", "/auth/me", { token: u2.accessToken })).status).toBe(200);
  });

  it("5 & 6. preserves two-member workspace, transfers ownership, and preserves shared media", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);
    const u1 = await registerUser(api, "owner@example.com", "Owner");
    const u2 = await registerUser(api, "partner@example.com", "Partner");

    const wsRes = await invoke(api, "POST", "/workspaces", {
      token: u1.accessToken,
      body: { name: "Shared Home" },
    });
    const ws = (wsRes.body as { workspace: Workspace }).workspace;

    const inv = await invoke(api, "POST", "/workspaces/invite-codes", {
      token: u1.accessToken,
      body: {},
    });
    await invoke(api, "POST", "/workspaces/join", {
      token: u2.accessToken,
      body: { code: (inv.body as { code: string }).code },
    });

    const sharedImg = await uploadImage(store, api, u1.accessToken, "shared-trip.jpg");
    const memRes = await invoke(api, "POST", "/memories", {
      token: u1.accessToken,
      body: {
        title: "Our Trip",
        mediaIds: [sharedImg.media.id],
        coverMediaId: sharedImg.media.id,
      },
    });
    const mem = (memRes.body as { memory: Memory }).memory;

    // Owner deletes account
    const delRes = await invoke(api, "DELETE", "/account", {
      token: u1.accessToken,
      body: { password: u1.password, confirmation: "DELETE MY ACCOUNT" },
    });
    expect(delRes.status).toBe(200);

    // Partner survives and becomes owner; shared memory & media remain accessible
    const meU2 = await invoke(api, "GET", "/auth/me", { token: u2.accessToken });
    expect(meU2.status).toBe(200);
    const bodyU2 = meU2.body as {
      workspace: Workspace;
      members: Array<{ userId: string; role: string }>;
    };
    expect(bodyU2.workspace.id).toBe(ws.id);
    expect(bodyU2.members).toHaveLength(1);
    expect(bodyU2.members[0]?.userId).toBe(u2.user.id);
    expect(bodyU2.members[0]?.role).toBe("owner");

    const memView = await invoke(api, "GET", `/memories/${mem.id}`, { token: u2.accessToken });
    expect(memView.status).toBe(200);

    const signShared = await invoke(api, "POST", "/media/signed-urls", {
      token: u2.accessToken,
      body: { mediaIds: [sharedImg.media.id] },
    });
    expect(signShared.status).toBe(200);
  });

  it("7 & 8. cleans up message attachments and memory media when sole workspace is deleted", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);
    const u1 = await registerUser(api, "mediaowner@example.com", "Media Owner");

    await invoke(api, "POST", "/workspaces", {
      token: u1.accessToken,
      body: { name: "Media Space" },
    });
    const convRes = await invoke(api, "POST", "/conversations/groups", {
      token: u1.accessToken,
      body: { name: "Solo Group", memberEmails: [] },
    });
    const conv = (convRes.body as { conversation: { id: string } }).conversation;

    const memImg = await uploadImage(store, api, u1.accessToken, "mem.jpg");
    await invoke(api, "POST", "/memories", {
      token: u1.accessToken,
      body: { title: "Solo Memory", mediaIds: [memImg.media.id], coverMediaId: memImg.media.id },
    });

    const chatImg = await uploadImage(
      store,
      api,
      u1.accessToken,
      "chat.jpg",
      "conversation",
      conv.id
    );
    const msgRes = await invoke(api, "POST", `/conversations/${conv.id}/messages`, {
      token: u1.accessToken,
      body: { body: "Attachment", attachmentMediaIds: [chatImg.media.id] },
    });
    expect((msgRes.body as { message: ChatMessage }).message.attachments).toHaveLength(1);

    const delRes = await invoke(api, "DELETE", "/account", {
      token: u1.accessToken,
      body: { password: u1.password, confirmation: "DELETE MY ACCOUNT" },
    });
    expect(delRes.status).toBe(200);
    const result = delRes.body as DeleteAccountResult;
    expect(result.cleanup.deletedCount).toBe(2);
    expect(result.cleanup.failedCount).toBe(0);
  });

  it("9. handles Storage cleanup failure during account deletion and succeeds on retry", async () => {
    vi.useFakeTimers();
    try {
      const store = new MemoryStore();
      const api = createApiHandler(store);
      const u1 = await registerUser(api, "failstorage@example.com", "Fail Storage");

      await invoke(api, "POST", "/workspaces", {
        token: u1.accessToken,
        body: { name: "Retry Space" },
      });
      const img = await uploadImage(store, api, u1.accessToken, "stuck.jpg");

      store.setFailStorageRemovePathsForTest([img.storagePath]);
      const delRes = await invoke(api, "DELETE", "/account", {
        token: u1.accessToken,
        body: { password: u1.password, confirmation: "DELETE MY ACCOUNT" },
      });
      expect(delRes.status).toBe(200);
      const body = delRes.body as DeleteAccountResult;
      expect(body.cleanup.failedCount).toBe(1);
      expect(body.cleanup.deletedCount).toBe(0);

      // Retry cleanup after backoff elapses and Storage recovers
      store.setFailStorageRemovePathsForTest([]);
      vi.advanceTimersByTime(3 * 60_000);
      const retry = await store.drainStorageCleanup(10);
      expect(retry.deletedCount).toBe(1);
      expect(retry.failedCount).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("10. handles repeated and concurrent deletion requests safely", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);
    const u1 = await registerUser(api, "repeat@example.com", "Repeat");

    const first = await invoke(api, "DELETE", "/account", {
      token: u1.accessToken,
      body: { password: u1.password, confirmation: "DELETE MY ACCOUNT" },
    });
    expect(first.status).toBe(200);

    // Repeated request with deleted session returns 401
    const second = await invoke(api, "DELETE", "/account", {
      token: u1.accessToken,
      body: { password: u1.password, confirmation: "DELETE MY ACCOUNT" },
    });
    expect(second.status).toBe(401);

    // Concurrent deletion guard
    const u2 = await registerUser(api, "conc@example.com", "Concurrent");
    const [c1, c2] = await Promise.all([
      invoke(api, "DELETE", "/account", {
        token: u2.accessToken,
        body: { password: u2.password, confirmation: "DELETE MY ACCOUNT" },
      }),
      invoke(api, "DELETE", "/account", {
        token: u2.accessToken,
        body: { password: u2.password, confirmation: "DELETE MY ACCOUNT" },
      }),
    ]);
    const statuses = [c1.status, c2.status].sort();
    expect(statuses[0]).toBe(200);
    expect([401, 409]).toContain(statuses[1]);
  });

  it("12. SupabaseStore handles transient deleteUser failure & recovery without leaving lock stuck", async () => {
    let deleteCalls = 0;
    const store = Object.create(SupabaseStore.prototype) as InstanceType<typeof SupabaseStore>;
    (store as unknown as { deletingUsers: Set<string> }).deletingUsers = new Set<string>();
    (store as unknown as { authClient: unknown }).authClient = {
      auth: {
        signInWithPassword: async () => ({
          data: { user: { id: "u-supa" }, session: { access_token: "temp-tok" } },
          error: null,
        }),
      },
    };
    (store as unknown as { admin: unknown }).admin = {
      from: (table: string) => {
        if (table === "profiles") {
          const chain = {
            select: () => chain,
            eq: () => chain,
            single: async () => ({
              data: {
                id: "u-supa",
                email: "supa@example.com",
                display_name: "Supa",
                avatar_url: null,
                created_at: "2026-12-01T00:00:00.000Z",
                updated_at: "2026-12-01T00:00:00.000Z",
              },
              error: null,
            }),
          };
          return chain;
        }
        return {};
      },
      auth: {
        admin: {
          signOut: async () => ({ error: null }),
          deleteUser: async () => {
            deleteCalls++;
            if (deleteCalls === 1) {
              return { error: { message: "Transient DB timeout" } };
            }
            return { error: null };
          },
        },
      },
    };
    (store as unknown as { drainStorageCleanup: () => Promise<DeleteAccountResult["cleanup"]> }).drainStorageCleanup =
      async () => ({ sweptIntents: 0, claimedCount: 0, deletedCount: 0, failedCount: 0 });

    // First attempt fails transiently -> 500 and releases lock
    await expect(
      store.deleteAccount("u-supa", "caller-tok", {
        password: "Password123!",
        confirmation: "DELETE MY ACCOUNT",
      })
    ).rejects.toThrow("Unable to delete account");

    // Retry succeeds
    const recovered = await store.deleteAccount("u-supa", "caller-tok", {
      password: "Password123!",
      confirmation: "DELETE MY ACCOUNT",
    });
    expect(recovered.deleted).toBe(true);
  });
});
