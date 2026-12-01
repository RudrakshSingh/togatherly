import React, { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Calendar, Check, Image as ImageIcon, Sparkles } from "lucide-react";
import type { MediaItem, Memory } from "@togetherly/types";
import { api, ApiClientError } from "../../services/api";
import { ResponsiveDrawer } from "../../components/ui/MotionPrimitives";
import { Button, Input, cn } from "../../components/ui/Primitives";
import { MediaUploader } from "../../components/media/MediaUploader";
import { useToastStore } from "../../components/ui/ToastProvider";

interface MemoryFormDrawerProps {
  open: boolean;
  onClose: () => void;
  memory?: Memory | null;
  onSaved?: (memory: Memory) => void;
}

function getTodayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

export function MemoryFormDrawer({ open, onClose, memory, onSaved }: MemoryFormDrawerProps) {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const isEditing = Boolean(memory);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [memoryDate, setMemoryDate] = useState(getTodayDateString());
  const [uploadedMedia, setUploadedMedia] = useState<MediaItem[]>([]);
  const [coverMediaId, setCoverMediaId] = useState<string | null>(null);
  const [activeUploads, setActiveUploads] = useState(0);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (memory) {
      setTitle(memory.title);
      setDescription(memory.description ?? "");
      setMemoryDate(memory.memoryDate.slice(0, 10));
      setUploadedMedia(memory.items.map((item) => item.media));
      setCoverMediaId(memory.coverMediaId);
    } else {
      setTitle("");
      setDescription("");
      setMemoryDate(getTodayDateString());
      setUploadedMedia([]);
      setCoverMediaId(null);
    }
    setActiveUploads(0);
    setErrorMsg(null);
  }, [open, memory]);

  // Keep coverMediaId valid if the selected cover is removed from uploadedMedia
  const handleUploadedChange = (nextMedia: MediaItem[]) => {
    setUploadedMedia(nextMedia);
    if (coverMediaId && !nextMedia.some((m) => m.id === coverMediaId)) {
      const firstImage = nextMedia.find((m) => m.kind === "image");
      setCoverMediaId(firstImage?.id ?? nextMedia[0]?.id ?? null);
    } else if (!coverMediaId && nextMedia.length > 0) {
      const firstImage = nextMedia.find((m) => m.kind === "image");
      if (firstImage) {
        setCoverMediaId(firstImage.id);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setErrorMsg("Please enter a title for this memory.");
      return;
    }
    if (activeUploads > 0) {
      setErrorMsg("Please wait for all uploads to finish before saving.");
      return;
    }

    setSaving(true);
    setErrorMsg(null);

    try {
      const mediaIds = uploadedMedia.map((m) => m.id);
      const resolvedCoverId =
        coverMediaId && mediaIds.includes(coverMediaId)
          ? coverMediaId
          : (uploadedMedia.find((m) => m.kind === "image")?.id ?? mediaIds[0] ?? null);

      const result = isEditing && memory
        ? await api.updateMemory(memory.id, {
            title: trimmedTitle,
            description: description.trim() || null,
            memoryDate,
            mediaIds,
            coverMediaId: resolvedCoverId,
          })
        : await api.createMemory({
            title: trimmedTitle,
            description: description.trim() || null,
            memoryDate,
            mediaIds,
            coverMediaId: resolvedCoverId,
          });

      await queryClient.invalidateQueries({ queryKey: ["memories"] });
      if (memory) {
        await queryClient.invalidateQueries({ queryKey: ["memory", memory.id] });
      }
      pushToast("success", isEditing ? "Memory updated." : "Memory saved.");
      onSaved?.(result.memory);
      onClose();
    } catch (err) {
      const message =
        err instanceof ApiClientError ? err.message : "Could not save memory. Please try again.";
      setErrorMsg(message);
      pushToast("error", message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <ResponsiveDrawer
      open={open}
      onClose={() => {
        if (!saving) onClose();
      }}
      title={isEditing ? "Edit Memory" : "New Shared Memory"}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          label="Title"
          placeholder="Sunday morning walk, anniversary dinner..."
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={120}
          required
        />

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-ink">Memory date</label>
          <div className="relative">
            <Calendar className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <input
              type="date"
              value={memoryDate}
              onChange={(e) => setMemoryDate(e.target.value)}
              className="w-full rounded-xl border border-ink/15 bg-white py-2.5 pl-9 pr-3 text-sm text-ink focus:border-ink focus:outline-none"
              required
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-ink">Story or notes</label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Write a few words about this moment..."
            rows={3}
            maxLength={2000}
            className="w-full resize-none rounded-xl border border-ink/15 bg-white px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted/60 focus:border-ink focus:outline-none"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-ink">Photos, videos & files</label>
            <span className="text-[11px] text-ink-muted">{uploadedMedia.length}/10 attached</span>
          </div>
          <MediaUploader
            scope="workspace"
            isMemory
            maxFiles={10}
            disabled={saving}
            uploadedMedia={uploadedMedia}
            onUploadedChange={handleUploadedChange}
            onActiveCountChange={setActiveUploads}
          />
        </div>

        {uploadedMedia.length > 0 && (
          <div className="space-y-2">
            <label className="flex items-center gap-1.5 text-xs font-medium text-ink">
              <ImageIcon className="h-3.5 w-3.5 text-lavender" />
              <span>Cover item</span>
            </label>
            <div className="flex flex-wrap gap-2">
              {uploadedMedia.map((item) => {
                const isSelected = coverMediaId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setCoverMediaId(item.id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition",
                      isSelected
                        ? "border-ink bg-ink text-ivory"
                        : "border-ink/15 bg-ivory text-ink-muted hover:border-ink/30 hover:text-ink"
                    )}
                  >
                    {isSelected && <Check className="h-3 w-3" />}
                    <span className="max-w-[140px] truncate">{item.fileName}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {errorMsg && (
          <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {errorMsg}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-ink/10 pt-3">
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="submit"
            loading={saving}
            disabled={activeUploads > 0 || !title.trim()}
          >
            <Sparkles className="h-4 w-4" />
            <span>{isEditing ? "Save changes" : "Save memory"}</span>
          </Button>
        </div>
      </form>
    </ResponsiveDrawer>
  );
}
