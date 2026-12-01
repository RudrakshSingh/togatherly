import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage, MediaItem, Memory, UploadIntentResponse } from "@togetherly/types";
import { MEDIA_LIMITS } from "@togetherly/config";
import {
  runDirectUpload,
  uploadFileToSignedUrl,
  validateMediaFile,
  type UploadStatus,
} from "../lib/upload-client";
import { applySoftDeleteToMessages } from "../features/chat/chat-cache";
import { api } from "../services/api";

function makeFakeFile(name: string, type: string, size: number): File {
  const bytes = new Uint8Array(Math.min(size, 64));
  const file = new File([bytes], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

const SAMPLE_MEDIA: MediaItem = {
  id: "11111111-1111-4111-8111-111111111111",
  workspaceId: "22222222-2222-4222-8222-222222222222",
  conversationId: null,
  taskId: null,
  uploadedBy: "33333333-3333-4333-8333-333333333333",
  storageBucket: "togetherly-media",
  storagePath: "workspaces/w1/file.jpg",
  fileName: "sunset.jpg",
  mimeType: "image/jpeg",
  fileSizeBytes: 2048,
  kind: "image",
  caption: null,
  memoryDate: "2026-12-01",
  isMemory: true,
  createdAt: "2026-12-01T10:00:00.000Z",
};

describe("Phase D Frontend: Media Validation & Direct XHR Upload", () => {
  const originalXhr = globalThis.XMLHttpRequest;

  afterEach(() => {
    globalThis.XMLHttpRequest = originalXhr;
    vi.restoreAllMocks();
  });

  it("validates allowed image, video, and PDF files and rejects invalid files", () => {
    expect(validateMediaFile(makeFakeFile("photo.jpg", "image/jpeg", 1024))).toEqual({
      ok: true,
      kind: "image",
    });
    expect(validateMediaFile(makeFakeFile("clip.mp4", "video/mp4", 1024))).toEqual({
      ok: true,
      kind: "video",
    });
    expect(validateMediaFile(makeFakeFile("doc.pdf", "application/pdf", 1024))).toEqual({
      ok: true,
      kind: "document",
    });

    const empty = validateMediaFile(makeFakeFile("empty.jpg", "image/jpeg", 0));
    expect(empty.ok).toBe(false);

    const badMime = validateMediaFile(makeFakeFile("bad.exe", "application/x-msdownload", 500));
    expect(badMime.ok).toBe(false);

    const oversizedImg = validateMediaFile(
      makeFakeFile("huge.png", "image/png", MEDIA_LIMITS.MAX_IMAGE_BYTES + 1)
    );
    expect(oversizedImg.ok).toBe(false);

    const oversizedVideo = validateMediaFile(
      makeFakeFile("huge.mp4", "video/mp4", MEDIA_LIMITS.MAX_VIDEO_BYTES + 1)
    );
    expect(oversizedVideo.ok).toBe(false);
  });

  it("streams upload progress via XMLHttpRequest and supports abort cancellation", async () => {
    const progressEvents: number[] = [];
    let capturedMethod = "";
    let capturedUrl = "";
    let capturedContentType = "";
    let abortCalled = false;

    class MockXHR {
      status = 200;
      upload: { onprogress?: (evt: { lengthComputable: boolean; loaded: number; total: number }) => void } =
        {};
      onload?: () => void;
      onerror?: () => void;
      onabort?: () => void;

      open(method: string, url: string) {
        capturedMethod = method;
        capturedUrl = url;
      }

      setRequestHeader(name: string, value: string) {
        if (name.toLowerCase() === "content-type") {
          capturedContentType = value;
        }
      }

      send() {
        this.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
        if (capturedUrl.includes("abort-me")) {
          return;
        }
        this.onload?.();
      }

      abort() {
        abortCalled = true;
        this.onabort?.();
      }
    }

    // @ts-expect-error test mock for Node vitest environment
    globalThis.XMLHttpRequest = MockXHR;
    if (typeof DOMException === "undefined") {
      // Node 18+ has DOMException globally, fallback check
      expect(true).toBe(true);
    }

    const file = makeFakeFile("sunset.jpg", "image/jpeg", 2048);
    const handle = uploadFileToSignedUrl("https://storage.example/upload/1", file, (pct) => {
      progressEvents.push(pct);
    });
    await handle.promise;

    expect(capturedMethod).toBe("PUT");
    expect(capturedUrl).toBe("https://storage.example/upload/1");
    expect(capturedContentType).toBe("image/jpeg");
    expect(progressEvents).toEqual([50, 100]);

    const abortHandle = uploadFileToSignedUrl(
      "https://storage.example/abort-me",
      file,
      () => {}
    );
    abortHandle.abort();
    await expect(abortHandle.promise).rejects.toThrow("Upload cancelled");
    expect(abortCalled).toBe(true);
  });

  it("runs direct upload, supports retry without re-uploading, and guards duplicate completion", async () => {
    class InstantOkXHR {
      status = 200;
      upload: { onprogress?: (evt: { lengthComputable: boolean; loaded: number; total: number }) => void } =
        {};
      onload?: () => void;
      open() {}
      setRequestHeader() {}
      send() {
        this.upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 });
        this.onload?.();
      }
      abort() {}
    }

    // @ts-expect-error test mock for Node vitest environment
    globalThis.XMLHttpRequest = InstantOkXHR;

    const intentSpy = vi.spyOn(api, "createUploadIntent").mockResolvedValue({
      intentId: "intent-1",
      storagePath: "workspaces/w1/sunset.jpg",
      signedUrl: "https://storage.example/signed-put",
      token: "tok-1",
      expiresAt: "2026-12-01T12:00:00.000Z",
      uploadLeaseUntil: "2026-12-01T10:15:00.000Z",
    } satisfies UploadIntentResponse);

    const completeSpy = vi
      .spyOn(api, "completeUploadIntent")
      .mockResolvedValue({ media: SAMPLE_MEDIA });

    const statuses: UploadStatus[] = [];
    const inFlight = new Set<string>();
    const file = makeFakeFile("sunset.jpg", "image/jpeg", 2048);

    const media = await runDirectUpload({
      file,
      kind: "image",
      scope: "workspace",
      isMemory: true,
      inFlightCompletions: inFlight,
      onProgress: () => {},
      onStatus: (status) => statuses.push(status),
      registerAbort: () => {},
    });

    expect(media.id).toBe(SAMPLE_MEDIA.id);
    expect(intentSpy).toHaveBeenCalledTimes(1);
    expect(completeSpy).toHaveBeenCalledTimes(1);
    expect(statuses).toEqual(["uploading", "completing", "completed"]);

    // Retry when already uploaded to Storage should NOT create a new intent or PUT again
    intentSpy.mockClear();
    completeSpy.mockClear();
    await runDirectUpload({
      file,
      kind: "image",
      scope: "workspace",
      isMemory: true,
      existingIntentId: "intent-1",
      alreadyUploaded: true,
      inFlightCompletions: inFlight,
      onProgress: () => {},
      onStatus: () => {},
      registerAbort: () => {},
    });
    expect(intentSpy).not.toHaveBeenCalled();
    expect(completeSpy).toHaveBeenCalledTimes(1);
    expect(completeSpy).toHaveBeenCalledWith("intent-1", { isMemory: true });

    // Duplicate completion guard
    inFlight.add("intent-dup");
    await expect(
      runDirectUpload({
        file,
        kind: "image",
        scope: "workspace",
        existingIntentId: "intent-dup",
        alreadyUploaded: true,
        inFlightCompletions: inFlight,
        onProgress: () => {},
        onStatus: () => {},
        registerAbort: () => {},
      })
    ).rejects.toThrow("Completion already in progress");
  });
});

describe("Phase D Frontend: Chat Soft-Delete Hiding & Memories/Signed-URL API", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("clears chat attachments when a message is soft-deleted", () => {
    const messages: ChatMessage[] = [
      {
        id: "msg-1",
        conversationId: "conv-1",
        senderId: "user-1",
        senderName: "Alex",
        senderAvatarUrl: null,
        replyToId: null,
        replyTo: null,
        body: "Look at this photo",
        deletedAt: null,
        attachments: [
          {
            id: "att-1",
            mediaId: SAMPLE_MEDIA.id,
            kind: "image",
            mimeType: "image/jpeg",
            fileName: "sunset.jpg",
            fileSizeBytes: 2048,
            signedUrl: "https://storage.example/read/1",
          },
        ],
        createdAt: "2026-12-01T10:00:00.000Z",
        updatedAt: "2026-12-01T10:00:00.000Z",
      },
    ];

    const updated = applySoftDeleteToMessages(
      messages,
      "msg-1",
      "2026-12-01T10:05:00.000Z",
      "2026-12-01T10:05:00.000Z"
    );
    expect(updated[0]?.deletedAt).toBe("2026-12-01T10:05:00.000Z");
    expect(updated[0]?.body).toBeNull();
    expect(updated[0]?.attachments).toBeUndefined();
  });

  it("calls signed-URL refresh and Memories CRUD endpoints through typed api client", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const sampleMemory: Memory = {
      id: "44444444-4444-4444-8444-444444444444",
      workspaceId: "22222222-2222-4222-8222-222222222222",
      createdBy: "33333333-3333-4333-8333-333333333333",
      title: "Beach Sunset",
      description: "Golden hour walk",
      memoryDate: "2026-12-01",
      coverMediaId: SAMPLE_MEDIA.id,
      items: [],
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      calls.push({ url, method });

      if (url.includes("/media/signed-urls")) {
        return new Response(
          JSON.stringify({
            urls: [
              {
                mediaId: SAMPLE_MEDIA.id,
                signedUrl: "https://storage.example/read/refreshed",
                expiresAt: "2026-12-01T10:15:00.000Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.endsWith("/memories") && method === "POST") {
        return new Response(JSON.stringify({ memory: sampleMemory }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (url.includes("/memories?") && method === "GET") {
        return new Response(
          JSON.stringify({
            data: [sampleMemory],
            pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.endsWith(`/memories/${sampleMemory.id}`) && method === "GET") {
        return new Response(JSON.stringify({ memory: sampleMemory }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (url.endsWith(`/memories/${sampleMemory.id}`) && method === "PATCH") {
        return new Response(
          JSON.stringify({ memory: { ...sampleMemory, title: "Updated Sunset" } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.endsWith(`/memories/${sampleMemory.id}`) && method === "DELETE") {
        return new Response(JSON.stringify({ deletedMediaCount: 1 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ error: { message: "Unexpected URL" } }), { status: 404 });
    }) as typeof fetch;

    const signed = await api.createSignedReadUrls([SAMPLE_MEDIA.id]);
    expect(signed.urls[0]?.signedUrl).toBe("https://storage.example/read/refreshed");

    const created = await api.createMemory({
      title: "Beach Sunset",
      description: "Golden hour walk",
      memoryDate: "2026-12-01",
      mediaIds: [SAMPLE_MEDIA.id],
      coverMediaId: SAMPLE_MEDIA.id,
    });
    expect(created.memory.title).toBe("Beach Sunset");

    const listed = await api.listMemories(1, 20);
    expect(listed.data).toHaveLength(1);

    const fetched = await api.getMemory(sampleMemory.id);
    expect(fetched.memory.id).toBe(sampleMemory.id);

    const updated = await api.updateMemory(sampleMemory.id, { title: "Updated Sunset" });
    expect(updated.memory.title).toBe("Updated Sunset");

    const deleted = await api.deleteMemory(sampleMemory.id);
    expect(deleted.deletedMediaCount).toBe(1);

    expect(calls.map((c) => c.method)).toEqual(["POST", "POST", "GET", "GET", "PATCH", "DELETE"]);
  });

  it("wires Memories routes and 6-tab mobile navigation in App and AppShell", () => {
    const appSource = fs.readFileSync(
      path.resolve(__dirname, "../App.tsx"),
      "utf8"
    );
    const shellSource = fs.readFileSync(
      path.resolve(__dirname, "../components/layout/AppShell.tsx"),
      "utf8"
    );

    expect(appSource).toContain('path="/memories"');
    expect(appSource).toContain('path="/memories/:memoryId"');
    expect(shellSource).toContain('to: "/memories", label: "Memories"');
    expect(shellSource).toContain("grid-cols-6");
  });
});
