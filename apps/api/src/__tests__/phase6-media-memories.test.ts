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

    // Duplicate completion -> 409
    const compDup = await invoke(api, "POST", `/media/upload-intents/${intent.intentId}/complete`, {
      token: u1.accessToken,
      body: { isMemory: true },
    });
    expect(compDup.status).toBe(409);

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
    expect(deniedUrl.status).toBe(403);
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
});
