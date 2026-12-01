import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Calendar,
  CheckCircle2,
  Circle,
  ExternalLink,
  MessageSquare,
  Paperclip,
  Pencil,
  Repeat,
  Send,
  Trash2,
} from "lucide-react";
import type { Task } from "@togetherly/types";
import { api, ApiClientError } from "../../services/api";
import { useAuthStore } from "../../stores/auth-store";
import { Avatar, Badge, Button, ConfirmDialog, Skeleton } from "../../components/ui/Primitives";
import { ResponsiveDrawer } from "../../components/ui/MotionPrimitives";
import { useToastStore } from "../../components/ui/ToastProvider";
import { isTaskOverdue, priorityTone } from "./TasksPage";

interface TaskDetailDrawerProps {
  taskId: string | null;
  onClose: () => void;
  onEdit: (task: Task) => void;
  onCompleted?: () => void;
}

export function TaskDetailDrawer({
  taskId,
  onClose,
  onEdit,
  onCompleted,
}: TaskDetailDrawerProps) {
  const navigate = useNavigate();
  const { workspace } = useAuthStore();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const [commentBody, setCommentBody] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const detailQuery = useQuery({
    queryKey: ["task", taskId],
    queryFn: () => api.getTask(taskId!),
    enabled: Boolean(taskId),
  });

  const completeMutation = useMutation({
    mutationFn: (completed: boolean) => api.completeTask(taskId!, completed),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["task", taskId] });
      queryClient.invalidateQueries({ queryKey: ["tasks", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["activity", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["analytics", workspace?.id] });
      if (res.task.status === "completed") {
        onCompleted?.();
      }
      pushToast("success", res.task.status === "completed" ? "Marked complete" : "Task reopened");
    },
    onError: (err) => {
      pushToast("error", err instanceof ApiClientError ? err.message : "Could not update task");
    },
  });

  const commentMutation = useMutation({
    mutationFn: (body: string) => api.addTaskComment(taskId!, body),
    onSuccess: () => {
      setCommentBody("");
      queryClient.invalidateQueries({ queryKey: ["task", taskId] });
    },
    onError: (err) => {
      pushToast("error", err instanceof ApiClientError ? err.message : "Could not add comment");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.deleteTask(taskId!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tasks", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["calendar", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["activity", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["analytics", workspace?.id] });
      pushToast("success", "Task deleted");
      setConfirmDelete(false);
      onClose();
    },
    onError: (err) => {
      pushToast("error", err instanceof ApiClientError ? err.message : "Could not delete task");
    },
  });

  const task = detailQuery.data?.task;
  const comments = detailQuery.data?.comments ?? [];
  const completed = task?.status === "completed";
  const overdue = task ? isTaskOverdue(task) : false;

  return (
    <>
      <ResponsiveDrawer
        open={Boolean(taskId)}
        title={task?.title ?? "Task details"}
        onClose={onClose}
      >
        {detailQuery.isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-8 w-3/4" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : detailQuery.isError || !task ? (
          <div className="py-8 text-center space-y-3">
            <p className="text-sm text-ink-muted">Could not load task details.</p>
            <Button variant="secondary" size="sm" onClick={() => detailQuery.refetch()}>
              Retry
            </Button>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Completion + Quick Toolbar */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => completeMutation.mutate(!completed)}
                  aria-label={completed ? "Reopen task" : "Complete task"}
                  className="mt-0.5 text-plum active:scale-90 transition-transform shrink-0"
                >
                  {completed ? (
                    <CheckCircle2 className="h-6 w-6 text-sage-dark" />
                  ) : (
                    <Circle className="h-6 w-6" />
                  )}
                </button>
                <div className="space-y-1.5 min-w-0">
                  <p
                    className={`text-base font-semibold break-words ${
                      completed ? "line-through text-ink-muted" : "text-ink"
                    }`}
                  >
                    {task.title}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge tone={priorityTone(task.priority)} className="capitalize">
                      {task.priority}
                    </Badge>
                    <Badge tone="neutral">{task.category}</Badge>
                    {task.dueDate && (
                      <Badge tone={overdue ? "danger" : "plum"}>
                        <Calendar className="h-3 w-3" />
                        {task.dueDate}
                        {task.dueTime ? ` · ${task.dueTime.slice(0, 5)}` : ""}
                      </Badge>
                    )}
                    {task.recurrence && task.recurrence.frequency !== "none" && (
                      <Badge tone="rose">
                        <Repeat className="h-3 w-3" />
                        Every {task.recurrence.interval} ({task.recurrence.frequency})
                      </Badge>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  onClose();
                  onEdit(task);
                }}
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit
              </Button>
              <Button
                variant="soft"
                size="sm"
                onClick={() => {
                  onClose();
                  navigate(`/notifications?taskId=${task.id}`);
                }}
              >
                Set reminder
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  onClose();
                  navigate(`/tasks/${task.id}`);
                }}
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Full view
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirmDelete(true)}
                className="ml-auto text-rose-600 hover:bg-rose-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </Button>
            </div>

            {task.description && (
              <div className="space-y-1">
                <p className="text-[11px] font-medium text-ink-muted uppercase tracking-wider">
                  Description
                </p>
                <p className="text-sm text-ink leading-relaxed whitespace-pre-wrap">
                  {task.description}
                </p>
              </div>
            )}

            {task.notes && (
              <div className="rounded-xl bg-ivory p-3.5 border border-ink/[0.08] space-y-1">
                <p className="text-[11px] font-medium text-ink-muted uppercase tracking-wider">
                  Notes
                </p>
                <p className="text-sm text-ink leading-relaxed whitespace-pre-wrap">{task.notes}</p>
              </div>
            )}

            {/* Assignees */}
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-ink/[0.08]">
              <span className="text-xs text-ink-muted">Assigned:</span>
              {task.assignees.length === 0 ? (
                <span className="text-xs text-ink">Unassigned</span>
              ) : (
                task.assignees.map((a) => (
                  <span
                    key={a.userId}
                    className="inline-flex items-center gap-1.5 rounded-full bg-rose-soft/70 px-2.5 py-1 text-xs font-medium text-plum-dark"
                  >
                    <Avatar name={a.displayName} url={a.avatarUrl} size="sm" />
                    {a.displayName}
                  </span>
                ))
              )}
            </div>

            {/* Attachments Section (Phase D: Chat Attachments & Shared Memories are live; task attachment listing deferred) */}
            <div className="rounded-xl bg-ivory/90 border border-dashed border-ink/15 p-3.5 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-medium text-ink">
                <Paperclip className="h-3.5 w-3.5 text-lavender" />
                <span>Photo & File Attachments</span>
              </div>
              <p className="text-[11px] text-ink-muted leading-relaxed">
                Private media uploads are live in Chat and Shared Memories. Per-task attachment
                listing will appear here once a task media listing endpoint is added.
              </p>
            </div>

            {/* Comments */}
            <div className="space-y-3 pt-2 border-t border-ink/[0.08]">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-plum" />
                <h3 className="text-sm font-semibold text-ink">Comments ({comments.length})</h3>
              </div>

              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {comments.length === 0 ? (
                  <p className="text-xs text-ink-muted">
                    No comments yet. Leave a note for your partner.
                  </p>
                ) : (
                  comments.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-xl bg-ivory border border-ink/[0.07] p-3 space-y-1"
                    >
                      <div className="flex items-center justify-between text-[11px] text-ink-muted">
                        <span className="font-semibold text-ink">{c.authorName || "Former member"}</span>
                        <span>{new Date(c.createdAt).toLocaleString()}</span>
                      </div>
                      <p className="text-xs text-ink leading-relaxed">{c.body}</p>
                    </div>
                  ))
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!commentBody.trim()) return;
                  commentMutation.mutate(commentBody.trim());
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  placeholder="Write a quick note..."
                  className="flex-1 min-w-0 h-10 rounded-xl border border-ink/15 bg-white px-3 text-sm text-ink focus:border-lavender"
                />
                <Button type="submit" size="md" loading={commentMutation.isPending}>
                  <Send className="h-4 w-4" />
                </Button>
              </form>
            </div>
          </div>
        )}
      </ResponsiveDrawer>

      <ConfirmDialog
        open={confirmDelete}
        title="Delete task?"
        message={`"${task?.title ?? ""}" will be permanently deleted for both of you.`}
        loading={deleteMutation.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => deleteMutation.mutate()}
      />
    </>
  );
}
