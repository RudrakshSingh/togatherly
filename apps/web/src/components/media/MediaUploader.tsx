import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { ALLOWED_MEDIA_MIME_TYPES, type MediaItem, type MediaScope } from "@togetherly/types";
import { api } from "../../services/api";
import { useToastStore } from "../ui/ToastProvider";
import { Button, cn } from "../ui/Primitives";
import {
  runDirectUpload,
  validateMediaFile,
  type UploadEntry,
  type UploadStatus,
} from "../../lib/upload-client";

interface MediaUploaderProps {
  scope: MediaScope;
  conversationId?: string;
  isMemory?: boolean;
  maxFiles?: number;
  disabled?: boolean;
  compact?: boolean;
  uploadedMedia: MediaItem[];
  onUploadedChange: (media: MediaItem[]) => void;
  onActiveCountChange?: (activeCount: number) => void;
}

const ACCEPT_ATTR = ALLOWED_MEDIA_MIME_TYPES.join(",");

export function MediaUploader({
  scope,
  conversationId,
  isMemory = false,
  maxFiles = 10,
  disabled = false,
  compact = false,
  uploadedMedia,
  onUploadedChange,
  onActiveCountChange,
}: MediaUploaderProps) {
  const pushToast = useToastStore((s) => s.push);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortMapRef = useRef<Map<string, () => void>>(new Map());
  const inFlightCompletionsRef = useRef<Set<string>>(new Set());
  const uploadedMediaRef = useRef<MediaItem[]>(uploadedMedia);
  uploadedMediaRef.current = uploadedMedia;

  const [entries, setEntries] = useState<UploadEntry[]>([]);

  const activeCount = entries.filter(
    (e) => e.status === "queued" || e.status === "uploading" || e.status === "completing"
  ).length;

  useEffect(() => {
    onActiveCountChange?.(activeCount);
  }, [activeCount, onActiveCountChange]);

  // Warn before accidental navigation while uploads are active
  useEffect(() => {
    if (activeCount === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [activeCount]);

  // Abort any active XHRs on unmount
  useEffect(() => {
    const aborts = abortMapRef.current;
    return () => {
      for (const abortFn of aborts.values()) {
        abortFn();
      }
      aborts.clear();
    };
  }, []);

  const updateEntry = useCallback((clientId: string, patch: Partial<UploadEntry>) => {
    setEntries((prev) => prev.map((e) => (e.clientId === clientId ? { ...e, ...patch } : e)));
  }, []);

  const startUpload = useCallback(
    async (entry: UploadEntry) => {
      try {
        const media = await runDirectUpload({
          file: entry.file,
          kind: entry.kind,
          scope,
          conversationId,
          isMemory,
          existingIntentId: entry.intentId,
          alreadyUploaded: entry.uploadedToStorage,
          inFlightCompletions: inFlightCompletionsRef.current,
          onProgress: (pct) => {
            updateEntry(entry.clientId, {
              progress: pct,
              uploadedToStorage: pct === 100 ? true : entry.uploadedToStorage,
            });
          },
          onStatus: (status: UploadStatus, intentId: string | null) => {
            updateEntry(entry.clientId, {
              status,
              intentId,
              ...(status === "completing" ? { uploadedToStorage: true, progress: 100 } : {}),
            });
          },
          registerAbort: (abortFn) => {
            if (abortFn) abortMapRef.current.set(entry.clientId, abortFn);
            else abortMapRef.current.delete(entry.clientId);
          },
        });

        updateEntry(entry.clientId, {
          status: "completed",
          progress: 100,
          error: null,
          media,
        });
        const nextMedia = [...uploadedMediaRef.current, media];
        uploadedMediaRef.current = nextMedia;
        onUploadedChange(nextMedia);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          updateEntry(entry.clientId, { status: "cancelled", error: "Cancelled" });
          return;
        }
        const msg = err instanceof Error ? err.message : "Upload failed";
        updateEntry(entry.clientId, { status: "failed", error: msg });
      }
    },
    [scope, conversationId, isMemory, onUploadedChange, updateEntry]
  );

  const handleFilesSelected = (files: FileList | null) => {
    if (!files || files.length === 0 || disabled) return;

    const currentTotal = uploadedMedia.length + entries.filter((e) => e.status !== "cancelled").length;
    const remainingSlots = Math.max(0, maxFiles - currentTotal);
    if (remainingSlots === 0) {
      pushToast("error", `Maximum ${maxFiles} files allowed`);
      return;
    }

    const selected = Array.from(files).slice(0, remainingSlots);
    const nextEntries: UploadEntry[] = [];

    for (const file of selected) {
      const check = validateMediaFile(file);
      if (!check.ok) {
        pushToast("error", check.message);
        continue;
      }
      nextEntries.push({
        clientId: `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        kind: check.kind,
        progress: 0,
        status: "queued",
        error: null,
        intentId: null,
        uploadedToStorage: false,
        media: null,
      });
    }

    if (nextEntries.length === 0) return;
    setEntries((prev) => [...prev, ...nextEntries]);
    for (const entry of nextEntries) {
      void startUpload(entry);
    }
    if (inputRef.current) inputRef.current.value = "";
  };

  const handleCancel = (entry: UploadEntry) => {
    const abortFn = abortMapRef.current.get(entry.clientId);
    if (abortFn) abortFn();
    if (entry.intentId && entry.status !== "completed") {
      void api.cancelUploadIntent(entry.intentId).catch(() => undefined);
    }
    setEntries((prev) => prev.filter((e) => e.clientId !== entry.clientId));
  };

  const handleRetry = (entry: UploadEntry) => {
    updateEntry(entry.clientId, { status: "queued", error: null });
    void startUpload({ ...entry, status: "queued", error: null });
  };

  const handleRemoveUploaded = (mediaId: string) => {
    onUploadedChange(uploadedMedia.filter((m) => m.id !== mediaId));
    setEntries((prev) => prev.filter((e) => e.media?.id !== mediaId));
  };

  const visibleEntries = entries.filter((e) => e.status !== "completed" && e.status !== "cancelled");

  return (
    <div className="space-y-2.5">
      <input
        ref={inputRef}
        type="file"
        multiple={maxFiles > 1}
        accept={ACCEPT_ATTR}
        disabled={disabled}
        onChange={(e) => handleFilesSelected(e.target.files)}
        className="sr-only"
        aria-label="Choose media files"
      />

      {compact ? (
        <button
          type="button"
          disabled={disabled || uploadedMedia.length >= maxFiles}
          onClick={() => inputRef.current?.click()}
          title="Attach image, video, or PDF"
          aria-label="Attach media"
          className="h-10 w-10 rounded-xl border border-ink/12 bg-ivory hover:bg-rose-soft/50 text-ink-muted hover:text-plum flex items-center justify-center transition-colors disabled:opacity-50 shrink-0"
        >
          <Paperclip className="h-4 w-4" />
        </button>
      ) : (
        <button
          type="button"
          disabled={disabled || uploadedMedia.length >= maxFiles}
          onClick={() => inputRef.current?.click()}
          className="w-full rounded-2xl border-2 border-dashed border-plum/25 bg-ivory/70 hover:bg-rose-soft/30 px-4 py-5 text-center transition-colors disabled:opacity-50"
        >
          <Upload className="h-5 w-5 text-plum mx-auto mb-1.5" />
          <p className="text-xs font-semibold text-ink">Add photos, videos, or PDFs</p>
          <p className="text-[11px] text-ink-muted mt-0.5">
            Images &amp; PDFs up to 10 MiB · Videos up to 25 MiB (max {maxFiles})
          </p>
        </button>
      )}

      {/* Active / Failed Upload Rows */}
      {visibleEntries.length > 0 && (
        <div className="space-y-1.5" aria-live="polite">
          {visibleEntries.map((entry) => (
            <div
              key={entry.clientId}
              className="rounded-xl bg-ivory border border-ink/10 px-3 py-2 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {entry.status === "uploading" || entry.status === "completing" || entry.status === "queued" ? (
                    <Loader2 className="h-3.5 w-3.5 text-plum animate-spin shrink-0" />
                  ) : (
                    <X className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                  )}
                  <span className="text-xs font-medium text-ink truncate">{entry.file.name}</span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <span className="text-[11px] text-ink-muted">
                    {entry.status === "completing"
                      ? "Verifying…"
                      : entry.status === "failed"
                      ? "Failed"
                      : `${entry.progress}%`}
                  </span>
                  {entry.status === "failed" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => handleRetry(entry)}
                      aria-label={`Retry ${entry.file.name}`}
                      className="h-7 px-2"
                    >
                      <RotateCcw className="h-3 w-3" />
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => handleCancel(entry)}
                    aria-label={`Cancel ${entry.file.name}`}
                    className="h-7 px-2 text-rose-600 hover:bg-rose-50"
                  >
                    <X className="h-3 w-3" />
                  </Button>
                </div>
              </div>

              {(entry.status === "uploading" || entry.status === "completing") && (
                <div className="h-1.5 w-full rounded-full bg-ink/10 overflow-hidden">
                  <div
                    className="h-full bg-plum transition-all duration-150"
                    style={{ width: `${entry.progress}%` }}
                  />
                </div>
              )}

              {entry.error && <p className="text-[11px] text-rose-600">{entry.error}</p>}
            </div>
          ))}
        </div>
      )}

      {/* Completed Media Chips */}
      {uploadedMedia.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {uploadedMedia.map((m) => (
            <div
              key={m.id}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-xl bg-rose-soft/60 border border-plum/15 px-2.5 py-1 text-xs text-ink max-w-[220px]"
              )}
            >
              {m.kind === "video" ? (
                <Film className="h-3.5 w-3.5 text-plum shrink-0" />
              ) : m.kind === "document" ? (
                <FileText className="h-3.5 w-3.5 text-plum shrink-0" />
              ) : (
                <ImageIcon className="h-3.5 w-3.5 text-plum shrink-0" />
              )}
              <CheckCircle2 className="h-3 w-3 text-emerald-600 shrink-0" />
              <span className="truncate">{m.fileName}</span>
              <button
                type="button"
                onClick={() => handleRemoveUploaded(m.id)}
                aria-label={`Remove ${m.fileName}`}
                className="text-ink-muted hover:text-rose-600 shrink-0"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
