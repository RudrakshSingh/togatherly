import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  CheckCircle2,
  Circle,
  Search,
  Plus,
  Trash2,
  Pencil,
  Calendar,
  AlertTriangle,
  CheckSquare,
} from "lucide-react";
import type { Task, TaskPriority, TaskStatus } from "@togetherly/types";
import { api, ApiClientError } from "../../services/api";
import { useAuthStore } from "../../stores/auth-store";
import {
  Avatar,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Skeleton,
} from "../../components/ui/Primitives";
import { CelebrationConfetti, PageTransition } from "../../components/ui/MotionPrimitives";
import { useToastStore } from "../../components/ui/ToastProvider";
import { TaskFormModal } from "./TaskFormModal";
import { TaskDetailDrawer } from "./TaskDetailDrawer";

export function priorityTone(priority: TaskPriority): "danger" | "amber" | "sage" {
  if (priority === "high") return "danger";
  if (priority === "medium") return "amber";
  return "sage";
}

export function isTaskOverdue(task: Task): boolean {
  if (task.status !== "pending" || !task.dueDate) return false;
  const today = new Date().toISOString().slice(0, 10);
  return task.dueDate < today;
}

export function TasksPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { workspace, members } = useAuthStore();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<TaskStatus | "">("");

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const [dueFilter, setDueFilter] = useState<"all" | "today" | "upcoming" | "overdue">("all");
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | "">("");
  const [assigneeFilter, setAssigneeFilter] = useState("");
  const [sortBy, setSortBy] = useState<"due_date" | "priority" | "created_at">("due_date");

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [deletingTask, setDeletingTask] = useState<Task | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [celebrationKey, setCelebrationKey] = useState(0);

  useEffect(() => {
    if (searchParams.get("new") === "1") {
      setEditingTask(null);
      setModalOpen(true);
      searchParams.delete("new");
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const tasksQuery = useQuery({
    queryKey: [
      "tasks",
      workspace?.id,
      { search: debouncedSearch, statusFilter, dueFilter, priorityFilter, assigneeFilter, sortBy },
    ],
    queryFn: () =>
      api.listTasks({
        search: debouncedSearch || undefined,
        status: statusFilter || undefined,
        dueFilter,
        priority: priorityFilter || undefined,
        assigneeId: assigneeFilter || undefined,
        sortBy,
        sortOrder: sortBy === "priority" ? "desc" : "asc",
        limit: 50,
      }),
    enabled: Boolean(workspace?.id),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, completed }: { id: string; completed: boolean }) =>
      api.completeTask(id, completed),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["tasks", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["activity", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["analytics", workspace?.id] });
      if (res.task.status === "completed") {
        setCelebrationKey((k) => k + 1);
      }
      pushToast(
        "success",
        res.task.status === "completed" ? "Task completed!" : "Task reopened"
      );
    },
    onError: (err) => {
      pushToast("error", err instanceof ApiClientError ? err.message : "Could not update task");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteTask(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tasks", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["calendar", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["activity", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["analytics", workspace?.id] });
      pushToast("success", "Task deleted");
      setDeletingTask(null);
    },
    onError: (err) => {
      pushToast("error", err instanceof ApiClientError ? err.message : "Could not delete task");
    },
  });

  const tasks = tasksQuery.data?.data ?? [];

  return (
    <PageTransition>
      <div className="space-y-5 relative">
        <CelebrationConfetti triggerKey={celebrationKey} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink">Shared Tasks</h1>
            <p className="text-xs text-ink-muted">Everything here is shared equally with your partner.</p>
          </div>
          <Button
            onClick={() => {
              setEditingTask(null);
              setModalOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            Add task
          </Button>
        </div>

        {/* Filters & Search */}
        <Card className="p-3.5 sm:p-4 space-y-3">
          <div className="relative">
            <Search className="h-4 w-4 text-ink-muted absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              aria-label="Search tasks"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tasks, descriptions, or notes..."
              className="w-full h-10 rounded-xl border border-ink/15 bg-ivory/70 pl-9 pr-3 text-sm text-ink placeholder:text-ink-muted/70 focus:bg-white focus:border-lavender"
            />
          </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as TaskStatus | "")}
            className="h-9 rounded-xl border border-plum/15 bg-white px-2.5 text-xs text-ink"
          >
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="completed">Completed</option>
          </select>

          <select
            aria-label="Filter by due date"
            value={dueFilter}
            onChange={(e) =>
              setDueFilter(e.target.value as "all" | "today" | "upcoming" | "overdue")
            }
            className="h-9 rounded-xl border border-plum/15 bg-white px-2.5 text-xs text-ink"
          >
            <option value="all">Any due date</option>
            <option value="today">Due today</option>
            <option value="upcoming">Upcoming</option>
            <option value="overdue">Overdue</option>
          </select>

          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as TaskPriority | "")}
            className="h-9 rounded-xl border border-plum/15 bg-white px-2.5 text-xs text-ink"
          >
            <option value="">All priorities</option>
            <option value="high">High priority</option>
            <option value="medium">Medium priority</option>
            <option value="low">Low priority</option>
          </select>

          <select
            aria-label="Filter by assignee"
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
            className="h-9 rounded-xl border border-plum/15 bg-white px-2.5 text-xs text-ink"
          >
            <option value="">Anyone</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.profile.displayName}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center justify-between text-xs text-ink-muted pt-1">
          <span>{tasksQuery.data?.pagination.total ?? 0} task(s)</span>
          <div className="flex items-center gap-1.5">
            <span>Sort:</span>
            <select
              aria-label="Sort tasks"
              value={sortBy}
              onChange={(e) =>
                setSortBy(e.target.value as "due_date" | "priority" | "created_at")
              }
              className="rounded-lg border border-plum/15 bg-cream/70 px-2 py-1 text-xs text-ink"
            >
              <option value="due_date">Due date</option>
              <option value="priority">Priority</option>
              <option value="created_at">Newest</option>
            </select>
          </div>
        </div>
      </Card>

      {/* Task List */}
      {tasksQuery.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : tasksQuery.isError ? (
        <Card className="p-6 text-center space-y-2">
          <p className="text-sm font-medium text-rose-700">Failed to load tasks</p>
          <Button variant="secondary" size="sm" onClick={() => tasksQuery.refetch()}>
            Try again
          </Button>
        </Card>
      ) : tasks.length === 0 ? (
        <EmptyState
          icon={<CheckSquare className="h-5 w-5" />}
          title="No matching tasks"
          description="Create a shared task for errands, bills, or weekend plans together."
          action={
            <Button
              size="sm"
              onClick={() => {
                setEditingTask(null);
                setModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              New task
            </Button>
          }
        />
      ) : (
        <div className="space-y-2.5">
          {tasks.map((task) => {
            const overdue = isTaskOverdue(task);
            const isCompleted = task.status === "completed";
            return (
              <motion.div
                layout
                key={task.id}
                whileHover={{ y: -1 }}
                transition={{ duration: 0.16 }}
              >
                <Card
                  className={`p-3.5 sm:p-4 transition-all ${
                    isCompleted ? "opacity-75 bg-white/75" : "hover:border-lavender/40"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        toggleMutation.mutate({ id: task.id, completed: !isCompleted })
                      }
                      aria-label={isCompleted ? `Reopen ${task.title}` : `Complete ${task.title}`}
                      className="mt-0.5 text-plum hover:text-plum-dark shrink-0 active:scale-90 transition-transform"
                    >
                      {isCompleted ? (
                        <CheckCircle2 className="h-5 w-5 text-sage-dark" />
                      ) : (
                        <Circle className="h-5 w-5" />
                      )}
                    </button>

                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedTaskId(task.id)}
                          className={`text-left text-sm font-semibold hover:text-plum transition-colors break-words ${
                            isCompleted ? "line-through text-ink-muted" : "text-ink"
                          }`}
                        >
                          {task.title}
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTask(task);
                              setModalOpen(true);
                            }}
                            aria-label={`Edit ${task.title}`}
                            className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-ivory"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingTask(task)}
                            aria-label={`Delete ${task.title}`}
                            className="p-1.5 rounded-lg text-ink-muted hover:text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {task.description && (
                        <p className="text-xs text-ink-muted line-clamp-2">{task.description}</p>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <Badge tone={priorityTone(task.priority)} className="capitalize">
                          {task.priority}
                        </Badge>
                        <Badge tone="neutral">{task.category}</Badge>
                        {task.dueDate && (
                          <Badge tone={overdue ? "danger" : "plum"}>
                            {overdue ? (
                              <AlertTriangle className="h-3 w-3" />
                            ) : (
                              <Calendar className="h-3 w-3" />
                            )}
                            {task.dueDate}
                            {task.dueTime ? ` · ${task.dueTime.slice(0, 5)}` : ""}
                          </Badge>
                        )}
                        {task.assignees.length > 0 && (
                          <div className="flex -space-x-1.5 ml-auto">
                            {task.assignees.map((a) => (
                              <Avatar key={a.userId} name={a.displayName} url={a.avatarUrl} size="sm" />
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </Card>
              </motion.div>
            );
          })}
        </div>
      )}

      <TaskDetailDrawer
        taskId={selectedTaskId}
        onClose={() => setSelectedTaskId(null)}
        onEdit={(task) => {
          setEditingTask(task);
          setModalOpen(true);
        }}
        onCompleted={() => setCelebrationKey((k) => k + 1)}
      />

      <TaskFormModal
        open={modalOpen}
        editingTask={editingTask}
        onClose={() => {
          setModalOpen(false);
          setEditingTask(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(deletingTask)}
        title="Delete shared task?"
        message={`"${deletingTask?.title ?? ""}" will be removed for both members.`}
        loading={deleteMutation.isPending}
        onCancel={() => setDeletingTask(null)}
        onConfirm={() => deletingTask && deleteMutation.mutate(deletingTask.id)}
      />
      </div>
    </PageTransition>
  );
}
