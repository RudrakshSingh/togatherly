import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  BellRing,
  CheckCheck,
  Info,
  Plus,
  Trash2,
  Clock,
  MailOpen,
  Mail,
} from "lucide-react";
import { api, ApiClientError } from "../../services/api";
import { useAuthStore } from "../../stores/auth-store";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Skeleton,
} from "../../components/ui/Primitives";
import { useToastStore } from "../../components/ui/ToastProvider";
import { PageTransition } from "../../components/ui/MotionPrimitives";

export function NotificationsPage() {
  const [searchParams] = useSearchParams();
  const { workspace } = useAuthStore();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const [title, setTitle] = useState("");
  const [remindAtLocal, setRemindAtLocal] = useState(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const [taskId, setTaskId] = useState(() => searchParams.get("taskId") ?? "");
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">(() =>
    typeof window !== "undefined" && "Notification" in window
      ? window.Notification.permission
      : "unsupported"
  );

  const tasksQuery = useQuery({
    queryKey: ["tasks", workspace?.id, "for-reminders"],
    queryFn: () => api.listTasks({ status: "pending", limit: 50 }),
    enabled: Boolean(workspace?.id),
  });

  const remindersQuery = useQuery({
    queryKey: ["reminders", workspace?.id],
    queryFn: () => api.listReminders(),
    enabled: Boolean(workspace?.id),
  });

  const notificationsQuery = useQuery({
    queryKey: ["notifications", workspace?.id, 1],
    queryFn: () => api.listNotifications(1, 30),
    enabled: Boolean(workspace?.id),
  });

  const createReminderMutation = useMutation({
    mutationFn: () =>
      api.createReminder({
        title: title.trim(),
        taskId: taskId || null,
        remindAt: new Date(remindAtLocal).toISOString(),
      }),
    onSuccess: () => {
      setTitle("");
      queryClient.invalidateQueries({ queryKey: ["reminders", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["notifications", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["activity", workspace?.id] });
      pushToast("success", "Reminder created");
    },
    onError: (err) => {
      pushToast("error", err instanceof ApiClientError ? err.message : "Could not create reminder");
    },
  });

  const deleteReminderMutation = useMutation({
    mutationFn: (id: string) => api.deleteReminder(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["reminders", workspace?.id] });
      pushToast("success", "Reminder deleted");
    },
  });

  const markReadMutation = useMutation({
    mutationFn: ({ id, isRead }: { id: string; isRead: boolean }) =>
      api.markNotificationRead(id, isRead),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notifications", workspace?.id] });
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () => api.markAllNotificationsRead(),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["notifications", workspace?.id] });
      pushToast("success", "All notifications marked read");
    },
  });

  // While the app is open, check every 20s if any reminder has come due and fire a browser Notification if permitted
  useEffect(() => {
    if (!remindersQuery.data?.reminders.length) return;
    const checkDue = async () => {
      const now = Date.now();
      for (const rem of remindersQuery.data?.reminders ?? []) {
        if (!rem.isTriggered && Date.parse(rem.remindAt) <= now) {
          await api.updateReminder(rem.id, { isTriggered: true }).catch(() => undefined);
          queryClient.invalidateQueries({ queryKey: ["reminders", workspace?.id] });

          if (permission === "granted" && "Notification" in window) {
            if ("serviceWorker" in navigator) {
              const reg = await navigator.serviceWorker.getRegistration();
              if (reg) {
                reg.showNotification("Togetherly Reminder", { body: rem.title, icon: "/icon.svg" });
                continue;
              }
            }
            new window.Notification("Togetherly Reminder", { body: rem.title });
          }
        }
      }
    };

    checkDue();
    const timer = window.setInterval(checkDue, 20_000);
    return () => window.clearInterval(timer);
  }, [remindersQuery.data?.reminders, permission, queryClient, workspace?.id]);

  const requestBrowserPermission = async () => {
    if (!("Notification" in window)) {
      pushToast("error", "Browser notifications are not supported on this device");
      return;
    }
    const result = await window.Notification.requestPermission();
    setPermission(result);
    if (result === "granted") {
      pushToast("success", "Browser notifications enabled while app is open");
    }
  };

  const notifications = notificationsQuery.data?.data ?? [];
  const reminders = remindersQuery.data?.reminders ?? [];

  return (
    <PageTransition>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink">Reminders & Notifications</h1>
            <p className="text-xs text-ink-muted">Stay aligned on shared tasks and upcoming moments.</p>
          </div>
        {permission !== "unsupported" && (
          <Button
            variant={permission === "granted" ? "soft" : "secondary"}
            size="sm"
            onClick={requestBrowserPermission}
          >
            <BellRing className="h-3.5 w-3.5" />
            {permission === "granted"
              ? "Browser alerts enabled"
              : permission === "denied"
                ? "Alerts blocked in browser"
                : "Enable browser alerts"}
          </Button>
        )}
      </div>

      {/* Honest Zero-Cost Background Delivery Disclosure */}
      <Card className="p-3.5 bg-cream border-plum/15 flex items-start gap-2.5">
        <Info className="h-4 w-4 text-plum shrink-0 mt-0.5" />
        <p className="text-xs text-ink-muted leading-relaxed">
          <strong className="text-ink">Zero-cost limitation:</strong> Browser notifications and service workers can alert you while Togetherly is open, but free static/serverless hosting without a paid push/cron worker cannot guarantee scheduled delivery when the browser or phone is closed. All reminders remain saved in your in-app history below.
        </p>
      </Card>

      {/* Create Reminder */}
      <Card className="p-4 sm:p-5 space-y-3.5">
        <h2 className="text-sm font-semibold text-ink">Schedule a reminder</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            createReminderMutation.mutate();
          }}
          className="grid sm:grid-cols-3 gap-3 items-end"
        >
          <Input
            label="Reminder title"
            placeholder="e.g. Call landlord at 5 PM"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <Input
            label="Date & time"
            type="datetime-local"
            value={remindAtLocal}
            onChange={(e) => setRemindAtLocal(e.target.value)}
          />
          <div className="space-y-1.5">
            <label htmlFor="rem-task" className="block text-xs font-medium text-ink">
              Link task (optional)
            </label>
            <select
              id="rem-task"
              value={taskId}
              onChange={(e) => setTaskId(e.target.value)}
              className="w-full h-11 rounded-xl border border-plum/20 bg-white px-3 text-sm text-ink"
            >
              <option value="">No linked task</option>
              {(tasksQuery.data?.data ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </div>

          <Button
            type="submit"
            className="sm:col-span-3 sm:w-fit"
            loading={createReminderMutation.isPending}
          >
            <Plus className="h-4 w-4" />
            Add reminder
          </Button>
        </form>
      </Card>

      {/* Scheduled Reminders */}
      <Card className="p-4 sm:p-5 space-y-3">
        <h2 className="text-sm font-semibold text-ink">Scheduled reminders ({reminders.length})</h2>
        {remindersQuery.isLoading ? (
          <Skeleton className="h-20 w-full" />
        ) : reminders.length === 0 ? (
          <p className="text-xs text-ink-muted">No reminders scheduled yet.</p>
        ) : (
          <div className="space-y-2">
            {reminders.map((rem) => (
              <div
                key={rem.id}
                className="rounded-xl bg-cream/75 border border-plum/10 p-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium text-ink truncate">{rem.title}</p>
                  <p className="text-[11px] text-ink-muted inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" />
                    {new Date(rem.remindAt).toLocaleString()}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Badge tone={rem.isTriggered ? "sage" : "plum"}>
                    {rem.isTriggered ? "Notified" : "Scheduled"}
                  </Badge>
                  <button
                    type="button"
                    onClick={() => deleteReminderMutation.mutate(rem.id)}
                    aria-label={`Delete reminder ${rem.title}`}
                    className="p-1.5 rounded-lg text-ink-muted hover:text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* In-App Notifications History */}
      <Card className="p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink">Notification history</h2>
          {notifications.some((n) => !n.isRead) && (
            <Button
              variant="ghost"
              size="sm"
              loading={markAllMutation.isPending}
              onClick={() => markAllMutation.mutate()}
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Mark all read
            </Button>
          )}
        </div>

        {notificationsQuery.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : notifications.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-5 w-5" />}
            title="All caught up"
            description="Notifications appear here when your partner joins or reminders are set."
          />
        ) : (
          <div className="space-y-2">
            {notifications.map((n) => (
              <div
                key={n.id}
                className={`rounded-xl border p-3 flex items-start justify-between gap-3 ${
                  n.isRead ? "bg-white border-plum/10" : "bg-rose-soft/45 border-plum/25"
                }`}
              >
                <div className="space-y-0.5 min-w-0">
                  <p className="text-xs font-semibold text-ink">{n.title}</p>
                  <p className="text-xs text-ink-muted">{n.body}</p>
                  <p className="text-[10px] text-ink-muted">
                    {new Date(n.createdAt).toLocaleString()}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => markReadMutation.mutate({ id: n.id, isRead: !n.isRead })}
                  title={n.isRead ? "Mark unread" : "Mark read"}
                  aria-label={n.isRead ? "Mark unread" : "Mark read"}
                  className="p-1.5 rounded-lg text-plum hover:bg-white shrink-0"
                >
                  {n.isRead ? <MailOpen className="h-4 w-4" /> : <Mail className="h-4 w-4" />}
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>
      </div>
    </PageTransition>
  );
}
