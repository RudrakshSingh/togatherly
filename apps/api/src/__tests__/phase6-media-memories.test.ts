import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type {
  ChatMessage,
  MediaItem,
  Memory,
  PaginatedResponse,
  SignedMediaUrl,
  UploadIntentResponse,
} from "@togetherly/types";
import { MemoryStore } from "../lib/memory-store.js";
import { createApiHandler } from "../router.js";

const JPEG_MAGIC = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG_MAGIC = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const EXE_MAGIC = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);

async function invoke(
  handler: ReturnType<typeof createApiHandler>,
  method: string,
  apiPath: string,
  options: { token?: string; body?: unknown; query?: Record<string, string> } = {}
) {
  return handler({
    method,
    path: `/api/v1${apiPath}`,
    query: options.query ?? {},
    headers: {
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body,
    clientIp: "127.0.0.1",
  });
}

describe("Phase D Stage 1: Media, Upload Intents, Cleanup & Shared Memories", () => {
  async function setupWorkspace() {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const u1 = await store.register({
      email: "m1@example.com",
      password: "password123",
      displayName: "Partner A",
    });
    const u2 = await store.register({
      email: "m2@example.com",
      password: "password123",
      displayName: "Partner B",
    });
    const outsider = await store.register({
      email: "outsider-media@example.com",
      password: "password123",
      displayName: "Outsider",
    });

    await store.createWorkspace(u1.user.id, "Shared Home");
    const inv = await invoke(api, "POST", "/workspaces/invite-codes", { token: u1.accessToken });
    const code = (inv.body as { code: string }).code;
    await invoke(api, "POST", "/workspaces/join", { token: u2.accessToken, body: { code } });

    return { store, api, u1, u2, outsider };
  }

  it("enforces workspace/conversation auth, signed URL issuance failure, and size/MIME/magic-byte validation", async () => {
    const { store, api, u1, outsider } = await setupWorkspace();

    // Unauthenticated -> 401
    const unauth = await invoke(api, "POST", "/media/upload-intents", {
      body: {
        scope: "workspace",
        fileName: "photo.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: 1024,
        kind: "image",
      },
    });
    expect(unauth.status).toBe(401);

    // Outsider without workspace -> 403
    const noWs = await invoke(api, "POST", "/media/upload-intents", {
      token: outsider.accessToken,
      body: {
        scope: "workspace",
        fileName: "photo.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: 1024,
        kind: "image",
      },
    });
    expect(noWs.status).toBe(403);

    // Unsupported MIME -> 400
    const badMime = await invoke(api, "POST", "/media/upload-intents", {
      token: u1.accessToken,
      body: {
        scope: "workspace",
        fileName: "evil.svg",
        mimeType: "image/svg+xml",
        fileSizeBytes: 1024,
        kind: "image",
      },
    });
    expect(badMime.status).toBe(400);

    // Oversized image (>10 MiB) -> 400
    const tooBig = await invoke(api, "POST", "/media/upload-intents", {
      token: u1.accessToken,
      body: {
        scope: "workspace",
        fileName: "huge.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: 11 * 1024 * 1024,
        kind: "image",
      },
    });
    expect(tooBig.status).toBe(400);

    // Signed URL issuance failure -> 502 fail-closed
    store.setFailSignedUrlForTest(true);
    const failedUrl = await invoke(api, "POST", "/media/upload-intents", {
      token: u1.accessToken,
      body: {
        scope: "workspace",
        fileName: "photo.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: 1024,
        kind: "image",
      },
    });
    expect(failedUrl.status).toBe(502);
    store.setFailSignedUrlForTest(false);

    // Valid intent -> spoofed EXE magic bytes rejected -> 400
    const intentRes = await invoke(api, "POST", "/media/upload-intents", {
      token: u1.accessToken,
      body: {
        scope: "workspace",
        fileName: "spoofed.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: 1024,
        kind: "image",
      },
    });
    expect(intentRes.status).toBe(201);
    const intent = intentRes.body as UploadIntentResponse;
    store.setStorageObjectForTest(intent.storagePath, EXE_MAGIC, 512);

    const spoofedComplete = await invoke(
      api,
      "POST",
      `/media/upload-intents/${intent.intentId}/complete`,
      { token: u1.accessToken, body: { isMemory: true } }
    );
    expect(spoofedComplete.status).toBe(400);

    // Actual uploaded size exceeding maxSizeBytes -> 400
    const intentRes2 = await invoke(api, "POST", "/media/upload-intents", {
      token: u1.accessToken,
      body: {
        scope: "workspace",
        fileName: "oversized.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: 100,
        kind: "image",
      },
    });
    const intent2 = intentRes2.body as UploadIntentResponse;
    store.setStorageObjectForTest(intent2.storagePath, JPEG_MAGIC, 5000);

    const oversizedComplete = await invoke(
      api,
      "POST",
      `/media/upload-intents/${intent2.intentId}/complete`,
      { token: u1.accessToken, body: {} }
    );
    expect(oversizedComplete.status).toBe(400);
  });

  it("prevents duplicate completion, protects shared media across memories, and hides soft-deleted chat attachments", async () => {
    const { store, api, u1, u2, outsider } = await setupWorkspace();

    // 1. Upload a valid JPEG for memories
    const intentRes = await invoke(api, "POST", "/media/upload-intents", {
      token: u1.accessToken,
      body: {
        scope: "workspace",
        fileName: "sunset.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: 2048,
        kind: "image",
      },
    });
    expect(intentRes.status).toBe(201);
    const intent = intentRes.body as UploadIntentResponse;
    store.setStorageObjectForTest(intent.storagePath, JPEG_MAGIC, 1500);

    const comp1 = await invoke(api, "POST", `/media/upload-intents/${intent.intentId}/complete`, {
      token: u1.accessToken,
      body: { isMemory: true, caption: "Beach sunset" },
    });
    expect(comp1.status).toBe(201);
    const media = (comp1.body as { media: MediaItem }).media;

    // Duplicate completion -> idempotent 201 returning the same media record
    const compDup = await invoke(api, "POST", `/media/upload-intents/${intent.intentId}/complete`, {
      token: u1.accessToken,
      body: { isMemory: true },
    });
    expect(compDup.status).toBe(201);
    expect((compDup.body as { media: MediaItem }).media.id).toBe(media.id);

    // Signed URL: partner u2 allowed (200), outsider denied (403)
    const signU2 = await invoke(api, "POST", "/media/signed-urls", {
      token: u2.accessToken,
      body: { mediaIds: [media.id] },
    });
    expect(signU2.status).toBe(200);
    expect((signU2.body as { urls: SignedMediaUrl[] }).urls).toHaveLength(1);

    const signOut = await invoke(api, "POST", "/media/signed-urls", {
      token: outsider.accessToken,
      body: { mediaIds: [media.id] },
    });
    expect(signOut.status).toBe(403);

    // Create two memories sharing the same media_id
    const mem1Res = await invoke(api, "POST", "/memories", {
      token: u1.accessToken,
      body: { title: "Summer Trip", mediaIds: [media.id] },
    });
    expect(mem1Res.status).toBe(201);
    const mem1Id = (mem1Res.body as { memory: Memory }).memory.id;

    const mem2Res = await invoke(api, "POST", "/memories", {
      token: u2.accessToken,
      body: { title: "Best Photos", mediaIds: [media.id] },
    });
    expect(mem2Res.status).toBe(201);
    const mem2Id = (mem2Res.body as { memory: Memory }).memory.id;

    // Delete Memory 1 -> shared media MUST survive (deletedMediaCount = 0)
    const delMem1 = await invoke(api, "DELETE", `/memories/${mem1Id}`, { token: u1.accessToken });
    expect(delMem1.status).toBe(200);
    expect((delMem1.body as { deletedMediaCount: number }).deletedMediaCount).toBe(0);

    // Memory 2 still has the media item
    const getMem2 = await invoke(api, "GET", `/memories/${mem2Id}`, { token: u2.accessToken });
    expect(getMem2.status).toBe(200);
    expect((getMem2.body as { memory: Memory }).memory.items).toHaveLength(1);

    // Delete Memory 2 -> now unreferenced media is deleted (deletedMediaCount = 1)
    const delMem2 = await invoke(api, "DELETE", `/memories/${mem2Id}`, { token: u2.accessToken });
    expect(delMem2.status).toBe(200);
    expect((delMem2.body as { deletedMediaCount: number }).deletedMediaCount).toBe(1);

    // Cleanup drain removes the Storage object
    const drain = await store.drainStorageCleanup(10);
    expect(drain.deletedCount).toBe(1);

    // 2. Chat attachment + soft-delete hiding
    const directRes = await invoke(api, "POST", "/conversations/direct", { token: u1.accessToken });
    const convId = (directRes.body as { conversation: { id: string } }).conversation.id;

    const chatIntentRes = await invoke(api, "POST", "/media/upload-intents", {
      token: u1.accessToken,
      body: {
        scope: "conversation",
        conversationId: convId,
        fileName: "pic.png",
        mimeType: "image/png",
        fileSizeBytes: 2048,
        kind: "image",
      },
    });
    const chatIntent = chatIntentRes.body as UploadIntentResponse;
    store.setStorageObjectForTest(chatIntent.storagePath, PNG_MAGIC, 500);
    const chatComp = await invoke(
      api,
      "POST",
      `/media/upload-intents/${chatIntent.intentId}/complete`,
      { token: u1.accessToken, body: {} }
    );
    const chatMediaId = (chatComp.body as { media: MediaItem }).media.id;

    const sendRes = await invoke(api, "POST", `/conversations/${convId}/messages`, {
      token: u1.accessToken,
      body: { body: "Look at this!", attachmentMediaIds: [chatMediaId] },
    });
    expect(sendRes.status).toBe(201);
    const sentMsg = (sendRes.body as { message: ChatMessage }).message;
    expect(sentMsg.attachments).toHaveLength(1);

    // Soft-delete message -> attachments hidden and signed URL denied
    await invoke(api, "DELETE", `/conversations/${convId}/messages/${sentMsg.id}`, {
      token: u1.accessToken,
    });
    const msgsAfter = await invoke(api, "GET", `/conversations/${convId}/messages`, {
      token: u2.accessToken,
    });
    const deletedInList = (msgsAfter.body as { messages: ChatMessage[] }).messages.find(
      (m) => m.id === sentMsg.id
    );
    expect(deletedInList?.attachments).toBeUndefined();

    const deniedUrl = await invoke(api, "POST", "/media/signed-urls", {
      token: u2.accessToken,
      body: { mediaIds: [chatMediaId] },
    });
    expect([403, 404]).toContain(deniedUrl.status);
  });

  it("handles expired intent sweeping, cleanup retry backoff, and memory CRUD", async () => {
    const { store, api, u1 } = await setupWorkspace();

    // Expired intent gets swept and removed from Storage
    const expIntentRes = await invoke(api, "POST", "/media/upload-intents", {
      token: u1.accessToken,
      body: {
        scope: "workspace",
        fileName: "abandoned.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: 1024,
        kind: "image",
      },
    });
    const expIntent = expIntentRes.body as UploadIntentResponse;
    store.setStorageObjectForTest(expIntent.storagePath, JPEG_MAGIC, 200);
    store.expireUploadIntentForTest(expIntent.intentId, "2020-01-01T00:00:00.000Z");

    // Simulate first removal failing -> retry backoff keeps it queued
    store.setFailStorageRemovePathsForTest([expIntent.storagePath]);
    const drainFail = await store.drainStorageCleanup(10);
    expect(drainFail.sweptIntents).toBe(1);
    expect(drainFail.failedCount).toBe(1);
    expect(drainFail.deletedCount).toBe(0);

    // Clear failure; listMemories works
    store.setFailStorageRemovePathsForTest([]);
    const listMem = await invoke(api, "GET", "/memories", { token: u1.accessToken });
    expect(listMem.status).toBe(200);
    expect((listMem.body as PaginatedResponse<Memory>).data).toHaveLength(0);
  });

  it("verifies service-role credentials are never referenced in frontend source", () => {
    const webSrcDir = path.resolve(import.meta.dirname, "../../../web/src");
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? walk(full) : [full];
      });

    for (const file of walk(webSrcDir)) {
      const content = fs.readFileSync(file, "utf-8");
      expect(content).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SECRET_KEY/);
    }
  });

  it("A/B/C: retries completion after missing object, stays idempotent, and prevents duplicate media on concurrent calls", async () => {
    const { store, api, u1 } = await setupWorkspace();

    // A. Missing object -> 400 -> upload valid bytes -> retry -> 201
    const intentRes = await invoke(api, "POST", "/media/upload-intents", {
      token: u1.accessToken,
      body: {
        scope: "workspace",
        fileName: "retry-photo.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: 2048,
        kind: "image",
      },
    });
    expect(intentRes.status).toBe(201);
    const intent = intentRes.body as UploadIntentResponse;

    const firstAttempt = await invoke(api, "POST", `/media/upload-intents/${intent.intentId}/complete`, {
      token: u1.accessToken,
      body: { isMemory: true },
    });
    expect(firstAttempt.status).toBe(400);

    // Upload valid JPEG bytes now and retry
    store.setStorageObjectForTest(intent.storagePath, JPEG_MAGIC, 2048);
    const retryAttempt = await invoke(api, "POST", `/media/upload-intents/${intent.intentId}/complete`, {
      token: u1.accessToken,
      body: { isMemory: true },
    });
    expect(retryAttempt.status).toBe(201);
    const createdMedia = (retryAttempt.body as { media: MediaItem }).media;
    expect(createdMedia.storagePath).toBe(intent.storagePath);

    // B. Repeated completion returns idempotent result with same media ID
    const repeatAttempt = await invoke(api, "POST", `/media/upload-intents/${intent.intentId}/complete`, {
      token: u1.accessToken,
      body: { isMemory: true },
    });
    expect(repeatAttempt.status).toBe(201);
    expect((repeatAttempt.body as { media: MediaItem }).media.id).toBe(createdMedia.id);

    // C. Two simultaneous completion requests on a fresh intent -> single media_items row
    const concRes = await invoke(api, "POST", "/media/upload-intents", {
      token: u1.accessToken,
      body: {
        scope: "workspace",
        fileName: "concurrent.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: 2048,
        kind: "image",
      },
    });
    const concIntent = concRes.body as UploadIntentResponse;
    store.setStorageObjectForTest(concIntent.storagePath, JPEG_MAGIC, 2048);

    const [r1, r2] = await Promise.all([
      invoke(api, "POST", `/media/upload-intents/${concIntent.intentId}/complete`, {
        token: u1.accessToken,
        body: {},
      }),
      invoke(api, "POST", `/media/upload-intents/${concIntent.intentId}/complete`, {
        token: u1.accessToken,
        body: {},
      }),
    ]);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect((r1.body as { media: MediaItem }).media.id).toBe(
      (r2.body as { media: MediaItem }).media.id
    );
  });

  it("D/E/F: keeps cancelled, expired, and invalid-signature intents non-recoverable", async () => {
    const { store, api, u1 } = await setupWorkspace();

    // D. Missing object -> cancellation -> later upload -> rejected
    const cancelIntent = (
      await invoke(api, "POST", "/media/upload-intents", {
        token: u1.accessToken,
        body: {
          scope: "workspace",
          fileName: "cancel-after-miss.jpg",
          mimeType: "image/jpeg",
          fileSizeBytes: 1024,
          kind: "image",
        },
      })
    ).body as UploadIntentResponse;

    expect(
      (
        await invoke(api, "POST", `/media/upload-intents/${cancelIntent.intentId}/complete`, {
          token: u1.accessToken,
          body: {},
        })
      ).status
    ).toBe(400);

    expect(
      (
        await invoke(api, "POST", `/media/upload-intents/${cancelIntent.intentId}/cancel`, {
          token: u1.accessToken,
          body: {},
        })
      ).status
    ).toBe(200);

    store.setStorageObjectForTest(cancelIntent.storagePath, JPEG_MAGIC, 1024);
    expect(
      (
        await invoke(api, "POST", `/media/upload-intents/${cancelIntent.intentId}/complete`, {
          token: u1.accessToken,
          body: {},
        })
      ).status
    ).toBe(409);

    // E. Missing object -> expires -> rejected
    const expIntent = (
      await invoke(api, "POST", "/media/upload-intents", {
        token: u1.accessToken,
        body: {
          scope: "workspace",
          fileName: "expire-after-miss.jpg",
          mimeType: "image/jpeg",
          fileSizeBytes: 1024,
          kind: "image",
        },
      })
    ).body as UploadIntentResponse;

    expect(
      (
        await invoke(api, "POST", `/media/upload-intents/${expIntent.intentId}/complete`, {
          token: u1.accessToken,
          body: {},
        })
      ).status
    ).toBe(400);

    store.expireUploadIntentForTest(expIntent.intentId, "2020-01-01T00:00:00.000Z");
    store.setStorageObjectForTest(expIntent.storagePath, JPEG_MAGIC, 1024);
    expect(
      (
        await invoke(api, "POST", `/media/upload-intents/${expIntent.intentId}/complete`, {
          token: u1.accessToken,
          body: {},
        })
      ).status
    ).toBe(410);

    // F. Invalid magic bytes -> permanent rejection & Storage cleanup
    const badIntent = (
      await invoke(api, "POST", "/media/upload-intents", {
        token: u1.accessToken,
        body: {
          scope: "workspace",
          fileName: "bad-sig.jpg",
          mimeType: "image/jpeg",
          fileSizeBytes: 1024,
          kind: "image",
        },
      })
    ).body as UploadIntentResponse;

    store.setStorageObjectForTest(badIntent.storagePath, new Uint8Array([0x00, 0x01, 0x02, 0x03]), 1024);
    expect(
      (
        await invoke(api, "POST", `/media/upload-intents/${badIntent.intentId}/complete`, {
          token: u1.accessToken,
          body: {},
        })
      ).status
    ).toBe(400);
    // Retrying with valid bytes after permanent signature failure must remain rejected
    store.setStorageObjectForTest(badIntent.storagePath, JPEG_MAGIC, 1024);
    expect(
      (
        await invoke(api, "POST", `/media/upload-intents/${badIntent.intentId}/complete`, {
          token: u1.accessToken,
          body: {},
        })
      ).status
    ).toBe(409);
  });

  it("G: SupabaseStore releases claim on transient Storage error so retry succeeds", async () => {
    const { SupabaseStore } = await import("../lib/supabase-store.js");
    const updates: Array<Record<string, unknown>> = [];
    let infoCalls = 0;
    let status: "uploading" | "completing" | "completed" = "uploading";
    let claimToken: string | null = null;
    const storagePath = "ws/w1/transient.jpg";

    const fakeAdmin = {
      rpc: async (fn: string) => {
        if (fn === "claim_upload_intent_for_completion") {
          if (status !== "uploading") return { data: [], error: null };
          status = "completing";
          claimToken = "claim-tok-1";
          return {
            data: [
              {
                id: "intent-g",
                storage_path: storagePath,
                expected_mime_type: "image/jpeg",
                max_size_bytes: 10_000_000,
                claim_token: claimToken,
              },
            ],
            error: null,
          };
        }
        if (fn === "complete_upload_intent_and_create_media") {
          status = "completed";
          return {
            data: {
              id: "media-g",
              workspace_id: "w1",
              conversation_id: null,
              task_id: null,
              uploaded_by: "u1",
              storage_bucket: "togetherly-media",
              storage_path: storagePath,
              file_name: "transient.jpg",
              mime_type: "image/jpeg",
              file_size_bytes: 2048,
              kind: "image",
              caption: null,
              memory_date: "2026-12-01",
              is_memory: false,
              created_at: "2026-12-01T00:00:00.000Z",
            },
            error: null,
          };
        }
        return { data: null, error: null };
      },
      from: (table: string) => {
        if (table === "media_upload_intents") {
          return {
            update: (payload: Record<string, unknown>) => {
              updates.push(payload);
              if (payload.status === "uploading") {
                status = "uploading";
                claimToken = null;
              }
              const chain = {
                eq: () => chain,
                is: async () => ({ error: null }),
              };
              return chain;
            },
          };
        }
        return {};
      },
      storage: {
        from: () => ({
          info: async () => {
            infoCalls++;
            if (infoCalls === 1) {
              return { data: null, error: { message: "Transient 503" } };
            }
            return { data: { size: 2048 }, error: null };
          },
          createSignedUrl: async () => ({
            data: { signedUrl: "https://storage.example/read/transient.jpg" },
            error: null,
          }),
          remove: async () => ({ error: null }),
        }),
      },
    };

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JPEG_MAGIC, { status: 200 })) as unknown as typeof fetch;

    try {
      const store = Object.create(SupabaseStore.prototype) as InstanceType<typeof SupabaseStore>;
      // Inject fake admin client for deterministic transient Storage error test
      (store as unknown as { admin: unknown }).admin = fakeAdmin;

      await expect(
        store.completeUploadIntent("u1", "intent-g", { isMemory: false })
      ).rejects.toThrow("Uploaded object not found in Storage");
      expect(updates).toContainEqual({
        status: "uploading",
        claimed_until: null,
        claim_token: null,
      });

      const retried = await store.completeUploadIntent("u1", "intent-g", { isMemory: false });
      expect(retried.media.id).toBe("media-g");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("H: cleans up orphaned media on updateMemory and soft-delete message while preserving shared references", async () => {
    const { store, api, u1 } = await setupWorkspace();
    const workspaceId = (await store.getCurrentWorkspaceId(u1.user.id))!;

    const uploadImage = async (name: string) => {
      const i = (
        await invoke(api, "POST", "/media/upload-intents", {
          token: u1.accessToken,
          body: {
            scope: "workspace",
            fileName: name,
            mimeType: "image/jpeg",
            fileSizeBytes: 1024,
            kind: "image",
          },
        })
      ).body as UploadIntentResponse;
      store.setStorageObjectForTest(i.storagePath, JPEG_MAGIC, 1024);
      const c = await invoke(api, "POST", `/media/upload-intents/${i.intentId}/complete`, {
        token: u1.accessToken,
        body: { isMemory: true },
      });
      return { media: (c.body as { media: MediaItem }).media, storagePath: i.storagePath };
    };

    const mShared = await uploadImage("shared-cover.jpg");
    const mRemoved = await uploadImage("removed-cover.jpg");

    const mem1 = (
      await invoke(api, "POST", "/memories", {
        token: u1.accessToken,
        body: {
          title: "Memory A",
          mediaIds: [mShared.media.id, mRemoved.media.id],
          coverMediaId: mRemoved.media.id,
        },
      })
    ).body as { memory: Memory };

    const mem2 = (
      await invoke(api, "POST", "/memories", {
        token: u1.accessToken,
        body: {
          title: "Memory B",
          mediaIds: [mShared.media.id],
          coverMediaId: mShared.media.id,
        },
      })
    ).body as { memory: Memory };
    expect(mem2.memory.id).toBeTruthy();

    // Update Memory A to drop both items: mRemoved must be cleaned up, mShared preserved for Memory B
    const updRes = await invoke(api, "PATCH", `/memories/${mem1.memory.id}`, {
      token: u1.accessToken,
      body: { mediaIds: [] },
    });
    expect(updRes.status).toBe(200);
    expect((updRes.body as { memory: Memory }).memory.coverMediaId).toBeNull();

    await store.drainStorageCleanup(10);
    // mRemoved should no longer be signable (deleted), mShared still signable
    const signRemoved = await invoke(api, "POST", "/media/signed-urls", {
      token: u1.accessToken,
      body: { mediaIds: [mRemoved.media.id] },
    });
    expect(signRemoved.status).toBe(404);

    const signShared = await invoke(api, "POST", "/media/signed-urls", {
      token: u1.accessToken,
      body: { mediaIds: [mShared.media.id] },
    });
    expect(signShared.status).toBe(200);

    // Chat attachment soft-delete cleans up unreferenced chat attachment
    const conv = await store.getOrCreateDirectConversation(workspaceId, u1.user.id);
    const chatIntent = (
      await invoke(api, "POST", "/media/upload-intents", {
        token: u1.accessToken,
        body: {
          scope: "conversation",
          conversationId: conv.id,
          fileName: "chat-orphan.jpg",
          mimeType: "image/jpeg",
          fileSizeBytes: 1024,
          kind: "image",
        },
      })
    ).body as UploadIntentResponse;
    store.setStorageObjectForTest(chatIntent.storagePath, JPEG_MAGIC, 1024);
    const chatMedia = (
      (
        await invoke(api, "POST", `/media/upload-intents/${chatIntent.intentId}/complete`, {
          token: u1.accessToken,
          body: {},
        })
      ).body as { media: MediaItem }
    ).media;

    const sentMsg = (
      (
        await invoke(api, "POST", `/conversations/${conv.id}/messages`, {
          token: u1.accessToken,
          body: { body: "temp attachment", attachmentMediaIds: [chatMedia.id] },
        })
      ).body as { message: ChatMessage }
    ).message;

    const delMsg = await invoke(api, "DELETE", `/conversations/${conv.id}/messages/${sentMsg.id}`, {
      token: u1.accessToken,
    });
    expect(delMsg.status).toBe(200);

    await store.drainStorageCleanup(10);
    const signDeletedChatAtt = await invoke(api, "POST", "/media/signed-urls", {
      token: u1.accessToken,
      body: { mediaIds: [chatMedia.id] },
    });
    expect(signDeletedChatAtt.status).toBe(404);
  });
});
