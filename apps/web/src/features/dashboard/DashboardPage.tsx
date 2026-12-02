import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  CheckCircle2,
  Circle,
  Clock,
  AlertTriangle,
  Plus,
  UserPlus,
  Sparkles,
  ArrowRight,
  CalendarPlus,
  BellPlus,
  Users,
} from "lucide-react";
import { WORKSPACE_LIMITS } from "@togetherly/config";
import type { Task } from "@togetherly/types";
import { api } from "../../services/api";
import { useAuthStore } from "../../stores/auth-store";
import { Avatar, Badge, Button, Card, Skeleton } from "../../components/ui/Primitives";
import {
  CelebrationConfetti,
  PageTransition,
  ProgressRing,
  StaggerContainer,
  StaggerItem,
} from "../../components/ui/MotionPrimitives";
import { useToastStore } from "../../components/ui/ToastProvider";
import { priorityTone } from "../tasks/TasksPage";

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export function DashboardPage() {
  const navigate = useNavigate();
  const { user, workspace, members } = useAuthStore();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [celebrationKey, setCelebrationKey] = useState(0);

  const partner = members.find((m) => m.userId !== user?.id) ?? null;

  const tasksQuery = useQuery({
    queryKey: ["tasks", workspace?.id, "dashboard"],
    queryFn: () => api.listTasks({ limit: 100, sortBy: "due_date", sortOrder: "asc" }),
    enabled: Boolean(workspace?.id),
  });

  const analyticsQuery = useQuery({
    queryKey: ["analytics", workspace?.id],
    queryFn: () => api.getWeeklyAnalytics(),
    enabled: Boolean(workspace?.id),
  });

  const activityQuery = useQuery({
    queryKey: ["activity", workspace?.id, 1],
    queryFn: () => api.listActivity(1, 6),
    enabled: Boolean(workspace?.id),
  });

  const completeMutation = useMutation({
    mutationFn: ({ id, completed }: { id: string; completed: boolean }) =>
      api.completeTask(id, completed),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["tasks", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["analytics", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["activity", workspace?.id] });
      if (res.task.status === "completed") {
        setCelebrationKey((k) => k + 1);
      }
      pushToast("success", res.task.status === "completed" ? "Task done!" : "Task reopened");
    },
    onError: (err) => {
      pushToast("error", err instanceof Error ? err.message : "Could not update task");
    },
  });

  const today = new Date().toISOString().slice(0, 10);
  const formattedDate = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

  const allTasks = tasksQuery.data?.data ?? [];
  const todayTasks = allTasks.filter((t) => t.status === "pending" && t.dueDate === today);
  const overdueTasks = allTasks.filter(
    (t) => t.status === "pending" && t.dueDate !== null && t.dueDate < today
  );
  const upcomingTasks = allTasks.filter(
    (t) => t.status === "pending" && (t.dueDate === null || t.dueDate > today)
  );
  const completedTasks = allTasks.filter((t) => t.status === "completed");

  const summary = analyticsQuery.data?.summary;
  const completionRate = summary?.completionRate ?? 0;

  const renderTaskRow = (task: Task, tone: "normal" | "overdue" = "normal") => (
    <motion.div
      layout
      key={task.id}
      whileHover={{ y: -1 }}
      transition={{ duration: 0.16 }}
      className={`flex items-center justify-between gap-2.5 rounded-xl border p-3 transition-colors ${
        tone === "overdue" ? "bg-rose-50/70 border-rose-200" : "bg-ivory/90 border-ink/[0.08] hover:bg-white"
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={() =>
            completeMutation.mutate({ id: task.id, completed: task.status !== "completed" })
          }
          aria-label={`Toggle ${task.title}`}
          className="text-plum shrink-0 active:scale-90 transition-transform"
        >
          {task.status === "completed" ? (
            <CheckCircle2 className="h-5 w-5 text-sage-dark" />
          ) : (
            <Circle className="h-5 w-5" />
          )}
        </button>
        <Link
          to={`/tasks/${task.id}`}
          className={`text-sm font-medium truncate hover:text-plum ${
            task.status === "completed" ? "line-through text-ink-muted" : "text-ink"
          }`}
        >
          {task.title}
        </Link>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <Badge tone={priorityTone(task.priority)} className="capitalize">
          {task.priority}
        </Badge>
        {task.dueDate && (
          <span className="text-[11px] text-ink-muted hidden sm:inline">{task.dueDate}</span>
        )}
      </div>
    </motion.div>
  );

  return (
    <PageTransition>
      <div className="space-y-5 relative">
        <CelebrationConfetti triggerKey={celebrationKey} />

        {/* Greeting Header + Partner Indicator */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-ink-muted">{formattedDate}</p>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
              {getGreeting()}, {user?.displayName}
            </h1>
          </div>

          <div className="flex items-center gap-2.5">
            {partner && (
              <Link
                to="/together"
                className="flex items-center gap-2 rounded-full bg-white border border-ink/[0.08] shadow-soft pl-1.5 pr-3 py-1 hover:border-lavender/40 transition-colors"
              >
                <div className="relative">
                  <Avatar name={partner.profile.displayName} url={partner.profile.avatarUrl} size="sm" />
                  <span
                    className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-sage-dark ring-2 ring-white"
                    aria-hidden="true"
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-ink truncate max-w-[110px]">
                    {partner.profile.displayName}
                  </p>
                  <p className="text-[10px] text-ink-muted">Connected</p>
                </div>
              </Link>
            )}
            <Button onClick={() => navigate("/tasks?new=1")} className="hidden sm:inline-flex">
              <Plus className="h-4 w-4" />
              New task
            </Button>
          </div>
        </div>

        {/* Quick Actions Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <button
            type="button"
            onClick={() => navigate("/tasks?new=1")}
            className="flex items-center gap-2.5 rounded-2xl bg-white border border-ink/[0.08] px-3.5 py-2.5 text-left shadow-soft hover:border-rose-muted/40 active:scale-[0.98] transition-all"
          >
            <span className="h-8 w-8 rounded-xl bg-rose-soft text-plum-dark flex items-center justify-center shrink-0">
              <Plus className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-ink truncate">New Task</p>
              <p className="text-[10px] text-ink-muted truncate">Add to list</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate("/calendar")}
            className="flex items-center gap-2.5 rounded-2xl bg-white border border-ink/[0.08] px-3.5 py-2.5 text-left shadow-soft hover:border-lavender/40 active:scale-[0.98] transition-all"
          >
            <span className="h-8 w-8 rounded-xl bg-lavender/20 text-plum-dark flex items-center justify-center shrink-0">
              <CalendarPlus className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-ink truncate">Add Event</p>
              <p className="text-[10px] text-ink-muted truncate">Plan together</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate("/notifications")}
            className="flex items-center gap-2.5 rounded-2xl bg-white border border-ink/[0.08] px-3.5 py-2.5 text-left shadow-soft hover:border-sage-dark/30 active:scale-[0.98] transition-all"
          >
            <span className="h-8 w-8 rounded-xl bg-sage/60 text-sage-dark flex items-center justify-center shrink-0">
              <BellPlus className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-ink truncate">Reminders</p>
              <p className="text-[10px] text-ink-muted truncate">Gentle nudges</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate("/together")}
            className="flex items-center gap-2.5 rounded-2xl bg-white border border-ink/[0.08] px-3.5 py-2.5 text-left shadow-soft hover:border-rose-muted/40 active:scale-[0.98] transition-all"
          >
            <span className="h-8 w-8 rounded-xl bg-ivory text-ink flex items-center justify-center shrink-0 border border-ink/[0.08]">
              <Users className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-ink truncate">Workspace</p>
              <p className="text-[10px] text-ink-muted truncate">
                {members.length}/{WORKSPACE_LIMITS.MAX_MEMBERS} joined
              </p>
            </div>
          </button>
        </div>

      {/* Invite Partner Prompt when workspace only has 1 member */}
      {tasksQuery.isError && (
        <Card className="p-4 border-rose-200 bg-rose-50/70 flex items-center justify-between gap-3">
          <p className="text-xs font-medium text-rose-800">Could not load your shared tasks.</p>
          <Button variant="secondary" size="sm" onClick={() => tasksQuery.refetch()}>
            Retry
          </Button>
        </Card>
      )}

      {members.length < 2 && (
        <Card className="bg-gradient-to-r from-rose-soft/80 to-cream border-plum/20 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-white text-plum flex items-center justify-center shrink-0">
              <UserPlus className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-ink">Invite your partner to {workspace?.name}</p>
              <p className="text-xs text-ink-muted">
                Generate a 6-digit single-use code to share this space.
              </p>
            </div>
          </div>
          <Button size="sm" onClick={() => navigate("/together")}>
            Get invite code
          </Button>
        </Card>
      )}

      {/* Shared Progress & KPI Summary */}
      <StaggerContainer className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StaggerItem>
          <Card className="p-4 space-y-1 h-full">
            <p className="text-xs text-ink-muted">Pending</p>
            {tasksQuery.isLoading ? (
              <Skeleton className="h-8 w-12" />
            ) : (
              <p className="text-2xl font-semibold text-ink">
                {summary?.pendingTasks ?? todayTasks.length + upcomingTasks.length + overdueTasks.length}
              </p>
            )}
          </Card>
        </StaggerItem>
        <StaggerItem>
          <Card className="p-4 space-y-1 h-full">
            <p className="text-xs text-ink-muted">Overdue</p>
            {tasksQuery.isLoading ? (
              <Skeleton className="h-8 w-12" />
            ) : (
              <p className="text-2xl font-semibold text-rose-600">{overdueTasks.length}</p>
            )}
          </Card>
        </StaggerItem>
        <StaggerItem>
          <Card className="p-4 space-y-1 h-full">
            <p className="text-xs text-ink-muted">Completed</p>
            {tasksQuery.isLoading ? (
              <Skeleton className="h-8 w-12" />
            ) : (
              <p className="text-2xl font-semibold text-sage-dark">{completedTasks.length}</p>
            )}
          </Card>
        </StaggerItem>
        <StaggerItem>
          <Card className="p-4 flex items-center justify-between gap-2 h-full">
            <div className="space-y-0.5">
              <p className="text-xs text-ink-muted">Shared</p>
              <p className="text-xs font-medium text-ink">Progress</p>
            </div>
            <ProgressRing percentage={completionRate} size={52} strokeWidth={5} />
          </Card>
        </StaggerItem>
      </StaggerContainer>

      {/* Overdue Alert Section */}
      {overdueTasks.length > 0 && (
        <Card className="p-4 sm:p-5 border-rose-200 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-rose-700">
              <AlertTriangle className="h-4 w-4" />
              <h2 className="text-sm font-semibold">Needs attention ({overdueTasks.length})</h2>
            </div>
            <Link to="/tasks" className="text-xs text-plum hover:underline">
              See all
            </Link>
          </div>
          <div className="space-y-2">{overdueTasks.slice(0, 4).map((t) => renderTaskRow(t, "overdue"))}</div>
        </Card>
      )}

      {/* Today & Upcoming */}
      <div className="grid md:grid-cols-2 gap-4">
        <Card className="p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-plum" />
              <h2 className="text-sm font-semibold text-ink">Today&apos;s tasks ({todayTasks.length})</h2>
            </div>
            <Link to="/tasks" className="text-xs text-plum hover:underline inline-flex items-center gap-1">
              Tasks <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          {tasksQuery.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : todayTasks.length === 0 ? (
            <p className="text-xs text-ink-muted py-4">Nothing due today — enjoy a calm day together.</p>
          ) : (
            <div className="space-y-2">{todayTasks.slice(0, 5).map((t) => renderTaskRow(t))}</div>
          )}
        </Card>

        <Card className="p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-sage-dark" />
              <h2 className="text-sm font-semibold text-ink">Upcoming ({upcomingTasks.length})</h2>
            </div>
            <Link to="/calendar" className="text-xs text-plum hover:underline inline-flex items-center gap-1">
              Calendar <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          {tasksQuery.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : upcomingTasks.length === 0 ? (
            <p className="text-xs text-ink-muted py-4">No upcoming tasks scheduled yet.</p>
          ) : (
            <div className="space-y-2">{upcomingTasks.slice(0, 5).map((t) => renderTaskRow(t))}</div>
          )}
        </Card>
      </div>

      {/* Weekly Summary + Recently Completed */}
      <div className="grid md:grid-cols-2 gap-4">
        <Card className="p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">Weekly productivity summary</h2>
            <Link to="/together" className="text-xs text-plum hover:underline">
              Full analytics
            </Link>
          </div>
          {analyticsQuery.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : (
            <div className="space-y-2">
              {(analyticsQuery.data?.weeklyCompletions ?? []).slice(-3).map((w) => (
                <div key={w.weekLabel} className="flex items-center justify-between text-xs">
                  <span className="text-ink-muted">Week of {w.weekLabel}</span>
                  <div className="flex items-center gap-2">
                    <Badge tone="sage">{w.completed} completed</Badge>
                    <Badge tone="neutral">{w.created} created</Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-4 sm:p-5 space-y-3">
          <h2 className="text-sm font-semibold text-ink">Recently completed ({completedTasks.length})</h2>
          {completedTasks.length === 0 ? (
            <p className="text-xs text-ink-muted py-2">Completed tasks will show up here.</p>
          ) : (
            <div className="space-y-2">{completedTasks.slice(0, 4).map((t) => renderTaskRow(t))}</div>
          )}
        </Card>
      </div>

      {/* Recent Activity (especially helpful on mobile/tablet where right sidebar is hidden) */}
      <Card className="p-4 sm:p-5 space-y-3 xl:hidden">
        <h2 className="text-sm font-semibold text-ink">Recent activity</h2>
        {activityQuery.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : (activityQuery.data?.data.length ?? 0) === 0 ? (
          <p className="text-xs text-ink-muted">No recent activity yet.</p>
        ) : (
          <div className="space-y-2">
            {activityQuery.data?.data.slice(0, 5).map((act) => (
              <div key={act.id} className="text-xs text-ink flex items-center justify-between gap-2">
                <span className="truncate">
                  <strong>{act.actorName || "Former member"}</strong> · {act.summary}
                </span>
                <span className="text-[10px] text-ink-muted shrink-0">
                  {new Date(act.createdAt).toLocaleDateString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
      </div>
    </PageTransition>
  );
}
