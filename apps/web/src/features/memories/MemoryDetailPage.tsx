import React, { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Calendar,
  Edit3,
  FileText,
  Film,
  Images,
  RefreshCw,
  Trash2,
} from "lucide-react";
import type { Memory, PaginatedResponse } from "@togetherly/types";
import { api, ApiClientError } from "../../services/api";
import { useSignedMediaUrls } from "../../hooks/useSignedMediaUrls";
import { PageTransition } from "../../components/ui/MotionPrimitives";
import { Badge, Button, Card, Skeleton } from "../../components/ui/Primitives";
import { MediaViewer, type ViewerMediaTarget } from "../../components/media/MediaViewer";
import { useToastStore } from "../../components/ui/ToastProvider";
import { MemoryFormDrawer } from "./MemoryFormDrawer";

function formatMemoryDate(dateStr: string): string {
  const parsed = new Date(`${dateStr.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString(undefined, {
    weekday: "short",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export function MemoryDetailPage() {
  const { memoryId } = useParams<{ memoryId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [viewerTarget, setViewerTarget] = useState<ViewerMediaTarget | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["memory", memoryId],
    queryFn: () => api.getMemory(memoryId!),
    enabled: Boolean(memoryId),
  });

  const memory = data?.memory ?? null;

  const mediaIds = useMemo(
    () => (memory?.items ?? []).map((item) => item.mediaId),
    [memory?.items]
  );

  const {
    urlMap,
    isLoading: urlsLoading,
    isError: urlsError,
    refreshUrls,
  } = useSignedMediaUrls(mediaIds, mediaIds.length > 0);

  const activeViewerTarget = useMemo(() => {
    if (!viewerTarget) return null;
    const latestUrl = urlMap.get(viewerTarget.mediaId)?.signedUrl ?? viewerTarget.signedUrl;
    return {
      ...viewerTarget,
      signedUrl: latestUrl ?? null,
    };
  }, [viewerTarget, urlMap]);

  const handleDelete = async () => {
    if (!memory || deleting) return;
    setDeleting(true);
    try {
      await api.deleteMemory(memory.id);
      queryClient.setQueriesData<PaginatedResponse<Memory>>(
        { queryKey: ["memories"] },
        (prev) =>
          prev
            ? {
                ...prev,
                data: prev.data.filter((m) => m.id !== memory.id),
                pagination: {
                  ...prev.pagination,
                  total: Math.max(0, prev.pagination.total - 1),
                },
              }
            : prev
      );
      await queryClient.invalidateQueries({ queryKey: ["memories"] });
      queryClient.removeQueries({ queryKey: ["memory", memory.id] });
      pushToast("success", "Memory deleted.");
      navigate("/memories", { replace: true });
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : "Failed to delete memory.";
      pushToast("error", msg);
    } finally {
      setDeleting(false);
    }
  };

  if (isLoading) {
    return (
      <PageTransition>
        <div className="space-y-4">
          <Skeleton className="h-8 w-36" />
          <Skeleton className="h-10 w-2/3" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-52 w-full rounded-2xl" />
            ))}
          </div>
        </div>
      </PageTransition>
    );
  }

  if (isError || !memory) {
    return (
      <PageTransition>
        <Card className="py-12 text-center">
          <p className="text-sm text-ink-muted">Memory not found or could not be loaded.</p>
          <div className="mt-4 flex items-center justify-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => navigate("/memories")}>
              <ArrowLeft className="h-4 w-4" />
              <span>Back to Memories</span>
            </Button>
            <Button variant="ghost" size="sm" onClick={() => refetch()}>
              <RefreshCw className="h-4 w-4" />
              <span>Retry</span>
            </Button>
          </div>
        </Card>
      </PageTransition>
    );
  }

  return (
    <PageTransition>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button variant="ghost" size="sm" onClick={() => navigate("/memories")}>
            <ArrowLeft className="h-4 w-4" />
            <span>All memories</span>
          </Button>

          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setEditOpen(true)}>
              <Edit3 className="h-4 w-4" />
              <span>Edit</span>
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => setConfirmDelete(true)}
              disabled={deleting}
            >
              <Trash2 className="h-4 w-4" />
              <span>Delete</span>
            </Button>
          </div>
        </div>

        {confirmDelete && (
          <Card className="border-red-200 bg-red-50/70">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-red-900">Delete this memory?</p>
                <p className="text-xs text-red-700">
                  This removes the memory and queues its attached media for cleanup.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmDelete(false)}
                  disabled={deleting}
                >
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  loading={deleting}
                  onClick={handleDelete}
                >
                  Confirm delete
                </Button>
              </div>
            </div>
          </Card>
        )}

        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            <span className="inline-flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5" />
              {formatMemoryDate(memory.memoryDate)}
            </span>
            <Badge tone="neutral">
              {memory.items.length} {memory.items.length === 1 ? "item" : "items"}
            </Badge>
          </div>
          <h1 className="font-serif text-2xl font-semibold text-ink sm:text-3xl">
            {memory.title}
          </h1>
          {memory.description && (
            <p className="max-w-2xl whitespace-pre-wrap text-sm leading-relaxed text-ink-muted">
              {memory.description}
            </p>
          )}
        </div>

        {memory.items.length === 0 ? (
          <Card className="py-10 text-center">
            <Images className="mx-auto h-7 w-7 text-ink-muted/60" />
            <p className="mt-2 text-sm text-ink-muted">
              No media items attached to this memory yet.
            </p>
            <Button
              variant="secondary"
              size="sm"
              className="mt-3"
              onClick={() => setEditOpen(true)}
            >
              Add photos or files
            </Button>
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {memory.items.map((item) => {
              const signedUrl = item.signedUrl ?? urlMap.get(item.mediaId)?.signedUrl ?? null;
              const isCover = memory.coverMediaId === item.mediaId;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() =>
                    setViewerTarget({
                      mediaId: item.mediaId,
                      kind: item.media.kind,
                      fileName: item.media.fileName,
                      mimeType: item.media.mimeType,
                      signedUrl,
                    })
                  }
                  className="group relative overflow-hidden rounded-2xl border border-ink/10 bg-white text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus:outline-none"
                >
                  {isCover && (
                    <div className="absolute left-2.5 top-2.5 z-10">
                      <Badge tone="plum">Cover</Badge>
                    </div>
                  )}

                  {item.media.kind === "image" ? (
                    signedUrl ? (
                      <img
                        src={signedUrl}
                        alt={item.media.fileName}
                        className="h-56 w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                        loading="lazy"
                      />
                    ) : (
                      <Skeleton className="h-56 w-full rounded-none" />
                    )
                  ) : item.media.kind === "video" ? (
                    <div className="flex h-56 w-full flex-col items-center justify-center gap-2 bg-ink/5 text-ink-muted">
                      <Film className="h-8 w-8 text-lavender" />
                      <span className="max-w-[80%] truncate px-2 text-xs font-medium text-ink">
                        {item.media.fileName}
                      </span>
                      <span className="text-[11px] text-ink-muted">Tap to play video</span>
                    </div>
                  ) : (
                    <div className="flex h-56 w-full flex-col items-center justify-center gap-2 bg-ink/5 text-ink-muted">
                      <FileText className="h-8 w-8 text-lavender" />
                      <span className="max-w-[80%] truncate px-2 text-xs font-medium text-ink">
                        {item.media.fileName}
                      </span>
                      <span className="text-[11px] text-ink-muted">Tap to preview document</span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <MemoryFormDrawer
        open={editOpen}
        onClose={() => setEditOpen(false)}
        memory={memory}
      />

      <MediaViewer
        open={Boolean(activeViewerTarget)}
        target={activeViewerTarget}
        isLoadingUrl={urlsLoading}
        urlError={urlsError}
        onRefreshUrl={() => {
          void refreshUrls();
        }}
        onClose={() => setViewerTarget(null)}
      />
    </PageTransition>
  );
}
