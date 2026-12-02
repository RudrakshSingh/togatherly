import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Calendar, Film, FileText, Images, Plus, Sparkles, Trash2 } from "lucide-react";
import type { Memory, PaginatedResponse } from "@togetherly/types";
import { useAuthStore } from "../../stores/auth-store";
import { api, ApiClientError } from "../../services/api";
import { useSignedMediaUrls } from "../../hooks/useSignedMediaUrls";
import { PageTransition, StaggerContainer, StaggerItem } from "../../components/ui/MotionPrimitives";
import { Badge, Button, Card, Skeleton } from "../../components/ui/Primitives";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { useToastStore } from "../../components/ui/ToastProvider";
import { MemoryFormDrawer } from "./MemoryFormDrawer";

function formatMemoryDate(dateStr: string): string {
  const parsed = new Date(`${dateStr.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function getCoverMedia(memory: Memory) {
  if (memory.coverMediaId) {
    const match = memory.items.find((i) => i.mediaId === memory.coverMediaId);
    if (match) return match;
  }
  return memory.items.find((i) => i.media.kind === "image") ?? memory.items[0] ?? null;
}

export function MemoriesPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const workspaceId = useAuthStore((s) => s.workspace?.id);
  const [page, setPage] = useState(1);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pendingDeleteMemory, setPendingDeleteMemory] = useState<Memory | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["memories", workspaceId, page],
    queryFn: () => api.listMemories(page, 20),
    enabled: Boolean(workspaceId),
  });

  const deleteMutation = useMutation({
    mutationFn: (memoryId: string) => api.deleteMemory(memoryId),
    onSuccess: (_res, memoryId) => {
      queryClient.setQueriesData<PaginatedResponse<Memory>>(
        { queryKey: ["memories"] },
        (prev) =>
          prev
            ? {
                ...prev,
                data: prev.data.filter((m) => m.id !== memoryId),
                pagination: {
                  ...prev.pagination,
                  total: Math.max(0, prev.pagination.total - 1),
                },
              }
            : prev
      );
      queryClient.removeQueries({ queryKey: ["memory", memoryId] });
      void queryClient.invalidateQueries({ queryKey: ["memories"] });
      setPendingDeleteMemory(null);
      pushToast("success", "Memory deleted.");
    },
    onError: (err) => {
      const msg = err instanceof ApiClientError ? err.message : "Failed to delete memory.";
      pushToast("error", msg);
    },
  });

  const memories = useMemo(() => data?.data ?? [], [data?.data]);
  const total = data?.pagination.total ?? 0;
  const hasMore = (data?.pagination.page ?? 1) < (data?.pagination.totalPages ?? 1);

  const coverMediaIds = useMemo(() => {
    const ids: string[] = [];
    for (const memory of memories) {
      if (memory.coverSignedUrl) continue;
      const cover = getCoverMedia(memory);
      if (cover) ids.push(cover.mediaId);
    }
    return ids;
  }, [memories]);

  const { urlMap } = useSignedMediaUrls(coverMediaIds, coverMediaIds.length > 0);

  return (
    <PageTransition>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-serif text-2xl font-semibold text-ink sm:text-3xl">
              Shared Memories
            </h1>
            <p className="mt-1 text-sm text-ink-muted">
              Your private timeline of photos, videos, and milestones together.
            </p>
          </div>
          <Button onClick={() => setDrawerOpen(true)}>
            <Plus className="h-4 w-4" />
            <span>New memory</span>
          </Button>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((idx) => (
              <Card key={idx} className="overflow-hidden p-0">
                <Skeleton className="h-44 w-full rounded-none" />
                <div className="space-y-2 p-4">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-5 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </Card>
            ))}
          </div>
        ) : isError ? (
          <Card className="py-10 text-center">
            <p className="text-sm text-ink-muted">Could not load your shared memories.</p>
            <Button variant="secondary" size="sm" className="mt-3" onClick={() => refetch()}>
              Try again
            </Button>
          </Card>
        ) : memories.length === 0 ? (
          <Card className="py-12 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-lavender/15 text-lavender">
              <Images className="h-6 w-6" />
            </div>
            <h2 className="font-serif text-lg font-medium text-ink">No memories yet</h2>
            <p className="mx-auto mt-1 max-w-sm text-sm text-ink-muted">
              Capture moments, trip photos, and special dates in your private shared album.
            </p>
            <Button className="mt-4" onClick={() => setDrawerOpen(true)}>
              <Sparkles className="h-4 w-4" />
              <span>Create your first memory</span>
            </Button>
          </Card>
        ) : (
          <>
            <StaggerContainer className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {memories.map((memory) => {
                const cover = getCoverMedia(memory);
                const coverUrl =
                  memory.coverSignedUrl ??
                  cover?.signedUrl ??
                  (cover ? urlMap.get(cover.mediaId)?.signedUrl : null);

                return (
                  <StaggerItem key={memory.id}>
                    <div className="group relative h-full">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!deleteMutation.isPending) {
                            setPendingDeleteMemory(memory);
                          }
                        }}
                        disabled={deleteMutation.isPending}
                        aria-label={`Delete memory ${memory.title}`}
                        title="Delete memory"
                        className="absolute left-2.5 top-2.5 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-ink-muted shadow-sm backdrop-blur-sm transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => navigate(`/memories/${memory.id}`)}
                        className="block h-full w-full text-left rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lavender"
                      >
                        <Card className="h-full overflow-hidden p-0 transition duration-200 group-hover:-translate-y-0.5 group-hover:shadow-md">
                        <div className="relative h-44 w-full overflow-hidden bg-ivory">
                          {cover && cover.media.kind === "image" && coverUrl ? (
                            <img
                              src={coverUrl}
                              alt={memory.title}
                              className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                              loading="lazy"
                            />
                          ) : cover && cover.media.kind === "video" ? (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-ink/5 text-ink-muted">
                              <Film className="h-7 w-7 text-lavender" />
                              <span className="text-xs font-medium">Video memory</span>
                            </div>
                          ) : cover && cover.media.kind === "document" ? (
                            <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-ink/5 text-ink-muted">
                              <FileText className="h-7 w-7 text-lavender" />
                              <span className="max-w-[200px] truncate text-xs font-medium">
                                {cover.media.fileName}
                              </span>
                            </div>
                          ) : (
                            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-blush/20 via-ivory to-lavender/20 text-ink-muted">
                              <Images className="h-7 w-7 opacity-60" />
                            </div>
                          )}

                          <div className="absolute right-2.5 top-2.5">
                            <Badge tone="neutral" className="bg-white/90 backdrop-blur-sm">
                              {memory.items.length}{" "}
                              {memory.items.length === 1 ? "item" : "items"}
                            </Badge>
                          </div>
                        </div>

                        <div className="space-y-1.5 p-4">
                          <div className="flex items-center gap-1.5 text-[11px] text-ink-muted">
                            <Calendar className="h-3 w-3" />
                            <span>{formatMemoryDate(memory.memoryDate)}</span>
                          </div>
                          <h2 className="truncate font-serif text-lg font-medium text-ink">
                            {memory.title}
                          </h2>
                          {memory.description && (
                            <p className="line-clamp-2 text-xs leading-relaxed text-ink-muted">
                              {memory.description}
                            </p>
                          )}
                        </div>
                      </Card>
                      </button>
                    </div>
                  </StaggerItem>
                );
              })}
            </StaggerContainer>

            {(page > 1 || hasMore) && (
              <div className="flex items-center justify-between pt-2">
                <span className="text-xs text-ink-muted">
                  Page {page} · {total} total
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!hasMore}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <MemoryFormDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onSaved={(created) => navigate(`/memories/${created.id}`)}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteMemory)}
        title="Delete memory?"
        description={
          pendingDeleteMemory
            ? `Delete "${pendingDeleteMemory.title}"? Unreferenced media will be queued for cleanup, while media shared elsewhere is preserved.`
            : ""
        }
        confirmLabel="Delete memory"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (pendingDeleteMemory && !deleteMutation.isPending) {
            deleteMutation.mutate(pendingDeleteMemory.id);
          }
        }}
        onCancel={() => {
          if (!deleteMutation.isPending) {
            setPendingDeleteMemory(null);
          }
        }}
      />
    </PageTransition>
  );
}
