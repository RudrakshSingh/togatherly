import { MEDIA_LIMITS } from "@togetherly/config";
import type { MediaItem, MediaKind, MediaScope, UploadIntentResponse } from "@togetherly/types";
import { api, ApiClientError } from "../services/api";

export type UploadStatus =
  | "queued"
  | "uploading"
  | "completing"
  | "completed"
  | "failed"
  | "cancelled";

export interface UploadEntry {
  clientId: string;
  file: File;
  kind: MediaKind;
  progress: number;
  status: UploadStatus;
  error: string | null;
  intentId: string | null;
  uploadedToStorage: boolean;
  media: MediaItem | null;
}

export interface ValidationResult {
  ok: true;
  kind: MediaKind;
}

export interface ValidationError {
  ok: false;
  message: string;
}

export function validateMediaFile(file: File): ValidationResult | ValidationError {
  const mime = file.type.toLowerCase();
  if (!mime) {
    return { ok: false, message: `${file.name}: Unknown file type` };
  }
  if (file.size <= 0) {
    return { ok: false, message: `${file.name}: File is empty` };
  }

  if ((MEDIA_LIMITS.ALLOWED_IMAGE_MIMES as readonly string[]).includes(mime)) {
    if (file.size > MEDIA_LIMITS.MAX_IMAGE_BYTES) {
      return { ok: false, message: `${file.name}: Images must be 10 MiB or less` };
    }
    return { ok: true, kind: "image" };
  }

  if ((MEDIA_LIMITS.ALLOWED_VIDEO_MIMES as readonly string[]).includes(mime)) {
    if (file.size > MEDIA_LIMITS.MAX_VIDEO_BYTES) {
      return { ok: false, message: `${file.name}: Videos must be 25 MiB or less` };
    }
    return { ok: true, kind: "video" };
  }

  if ((MEDIA_LIMITS.ALLOWED_DOCUMENT_MIMES as readonly string[]).includes(mime)) {
    if (file.size > MEDIA_LIMITS.MAX_DOCUMENT_BYTES) {
      return { ok: false, message: `${file.name}: PDFs must be 10 MiB or less` };
    }
    return { ok: true, kind: "document" };
  }

  return { ok: false, message: `${file.name}: Unsupported file type (${mime})` };
}

export interface XhrUploadHandle {
  promise: Promise<void>;
  abort: () => void;
}

/**
 * Uploads binary file directly to Supabase Storage signed upload URL using XMLHttpRequest
 * so real-time upload.onprogress and abort() are supported without proxying through Vercel.
 */
export function uploadFileToSignedUrl(
  signedUrl: string,
  file: File,
  onProgress: (percent: number) => void
): XhrUploadHandle {
  const xhr = new XMLHttpRequest();

  const promise = new Promise<void>((resolve, reject) => {
    xhr.open("PUT", signedUrl, true);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        const pct = Math.min(100, Math.max(0, Math.round((evt.loaded / evt.total) * 100)));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error(`Storage upload failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    xhr.send(file);
  });

  return {
    promise,
    abort: () => xhr.abort(),
  };
}

export interface RunDirectUploadOptions {
  file: File;
  kind: MediaKind;
  scope: MediaScope;
  conversationId?: string;
  isMemory?: boolean;
  existingIntentId?: string | null;
  alreadyUploaded?: boolean;
  inFlightCompletions: Set<string>;
  onProgress: (percent: number) => void;
  onStatus: (status: UploadStatus, intentId: string | null) => void;
  registerAbort: (abortFn: (() => void) | null) => void;
}

export async function runDirectUpload(opts: RunDirectUploadOptions): Promise<MediaItem> {
  let intentId = opts.existingIntentId ?? null;
  let uploaded = Boolean(opts.alreadyUploaded);

  if (!uploaded || !intentId) {
    const intent: UploadIntentResponse = await api.createUploadIntent({
      scope: opts.scope,
      ...(opts.conversationId ? { conversationId: opts.conversationId } : {}),
      fileName: opts.file.name,
      mimeType: opts.file.type as Parameters<typeof api.createUploadIntent>[0]["mimeType"],
      fileSizeBytes: opts.file.size,
      kind: opts.kind,
    });
    intentId = intent.intentId;
    opts.onStatus("uploading", intentId);

    const handle = uploadFileToSignedUrl(intent.signedUrl, opts.file, opts.onProgress);
    opts.registerAbort(handle.abort);
    try {
      await handle.promise;
      uploaded = true;
    } finally {
      opts.registerAbort(null);
    }
  }

  // Prevent duplicate completion calls for the same intentId
  if (opts.inFlightCompletions.has(intentId)) {
    throw new ApiClientError(409, "DUPLICATE_COMPLETION", "Completion already in progress");
  }

  opts.inFlightCompletions.add(intentId);
  opts.onStatus("completing", intentId);

  try {
    const { media } = await api.completeUploadIntent(intentId, {
      isMemory: Boolean(opts.isMemory),
    });
    opts.onStatus("completed", intentId);
    return media;
  } finally {
    opts.inFlightCompletions.delete(intentId);
  }
}
