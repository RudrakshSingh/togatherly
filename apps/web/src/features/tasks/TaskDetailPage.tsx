import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Circle,
  MessageSquare,
  Pencil,
  Repeat,
  Send,
  Trash2,
} from "lucide-react";
import { api, ApiClientError } from "../../services/api";
import { useAuthStore } from "../../stores/auth-store";
import {
  Avatar,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Skeleton,
} from "../../components/ui/Primitives";
import { useToastStore } from "../../components/ui/ToastProvider";
import { TaskFormModal } from "./TaskFormModal";
import { isTaskOverdue, priorityTone } from "./TasksPage";

export function TaskDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { workspace } = useAuthStore();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const [commentBody, setCommentBody] = useState("");
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const detailQuery = useQuery({
    queryKey: ["task", id],
    queryFn: () => api.getTask(id!),
    enabled: Boolean(id),
  });

  const completeMutation = useMutation({
    mutationFn: (completed: boolean) => api.completeTask(id!, completed),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["task", id] });
      queryClient.invalidateQueries({ queryKey: ["tasks", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["activity", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["analytics", workspace?.id] });
      pushToast("success", res.task.status === "completed" ? "Marked complete" : "Task reopened");
    },
  });

  const commentMutation = useMutation({
    mutationFn: (body: string) => api.addTaskComment(id!, body),
    onSuccess: () => {
      setCommentBody("");
      queryClient.invalidateQueries({ queryKey: ["task", id] });
    },
    onError: (err) => {
      pushToast("error", err instanceof ApiClientError ? err.message : "Could not add comment");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.deleteTask(id!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tasks", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["activity", workspace?.id] });
      pushToast("success", "Task deleted");
      navigate("/tasks", { replace: true });
    },
  });

  if (detailQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-32" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <Card className="p-6 text-center space-y-3">
        <p className="text-sm font-medium text-ink">Task could not be loaded</p>
        <Button variant="secondary" size="sm" onClick={() => navigate("/tasks")}>
          Back to tasks
        </Button>
      </Card>
    );
  }

  const { task, comments } = detailQuery.data;
  const completed = task.status === "completed";
  const overdue = isTaskOverdue(task);

  return (
    <div className="space-y-5">
      <button
        type="button"
        onClick={() => navigate(-1)}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back
      </button>

      <Card className="p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={() => completeMutation.mutate(!completed)}
              className="mt-1 text-plum"
              aria-label={completed ? "Reopen task" : "Complete task"}
            >
              {completed ? (
                <CheckCircle2 className="h-6 w-6 text-sage-dark" />
              ) : (
                <Circle className="h-6 w-6" />
              )}
            </button>
            <div className="space-y-1">
              <h1
                className={`text-xl font-semibold ${
                  completed ? "line-through text-ink-muted" : "text-ink"
                }`}
              >
                {task.title}
              </h1>
              <div className="flex flex-wrap gap-1.5">
                <Badge tone={priorityTone(task.priority)} className="capitalize">
                  {task.priority}
                </Badge>
                <Badge tone="neutral">{task.category}</Badge>
                {task.dueDate && (
                  <Badge tone={overdue ? "danger" : "plum"}>
                    <Calendar className="h-3 w-3" />
                    {task.dueDate}
                    {task.dueTime ? ` at ${task.dueTime.slice(0, 5)}` : ""}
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

          <div className="flex items-center gap-1.5">
            <Button variant="secondary" size="sm" onClick={() => setEditOpen(true)}>
              <Pencil className="h-3.5 w-3.5" />
              Edit
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="h-3.5 w-3.5 text-rose-600" />
            </Button>
          </div>
        </div>

        {task.description && (
          <div className="space-y-1">
            <p className="text-xs font-medium text-ink-muted uppercase tracking-wider">Description</p>
            <p className="text-sm text-ink leading-relaxed whitespace-pre-wrap">{task.description}</p>
          </div>
        )}

        {task.notes && (
          <div className="rounded-xl bg-cream p-3.5 border border-plum/10 space-y-1">
            <p className="text-xs font-medium text-ink-muted uppercase tracking-wider">Notes</p>
            <p className="text-sm text-ink leading-relaxed whitespace-pre-wrap">{task.notes}</p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-plum/10">
          <div className="flex items-center gap-2">
            <span className="text-xs text-ink-muted">Assigned:</span>
            {task.assignees.length === 0 ? (
              <span className="text-xs text-ink">Unassigned</span>
            ) : (
              <div className="flex items-center gap-2">
                {task.assignees.map((a) => (
                  <span
                    key={a.userId}
                    className="inline-flex items-center gap-1.5 rounded-full bg-rose-soft/60 px-2.5 py-1 text-xs font-medium text-plum-dark"
                  >
                    <Avatar name={a.displayName} url={a.avatarUrl} size="sm" />
                    {a.displayName}
                  </span>
                ))}
              </div>
            )}
          </div>

          <Button
            variant="soft"
            size="sm"
            onClick={() => navigate(`/notifications?taskId=${task.id}`)}
          >
            Set reminder
          </Button>
        </div>
      </Card>

      {/* Comments */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-plum" />
          <h2 className="text-sm font-semibold text-ink">Comments ({comments.length})</h2>
        </div>

        <div className="space-y-2.5">
          {comments.length === 0 ? (
            <p className="text-xs text-ink-muted">No comments yet. Leave a note for your partner.</p>
          ) : (
            comments.map((c) => (
              <div key={c.id} className="rounded-xl bg-cream p-3 space-y-1">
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
            className="flex-1 h-10 rounded-xl border border-plum/20 bg-white px-3 text-sm text-ink focus:border-plum"
          />
          <Button type="submit" size="md" loading={commentMutation.isPending}>
            <Send className="h-4 w-4" />
          </Button>
        </form>
      </Card>

      <TaskFormModal open={editOpen} editingTask={task} onClose={() => setEditOpen(false)} />

      <ConfirmDialog
        open={confirmDelete}
        title="Delete task?"
        message={`"${task.title}" will be permanently deleted for both of you.`}
        loading={deleteMutation.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => deleteMutation.mutate()}
      />
    </div>
  );
}
