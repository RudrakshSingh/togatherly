import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  MapPin,
  Clock,
  Pencil,
  Trash2,
  X,
  Calendar as CalendarIcon,
} from "lucide-react";
import {
  createCalendarEventSchema,
  type CalendarEvent,
  type CreateCalendarEventInput,
  type Task,
} from "@togetherly/types";
import { api, ApiClientError } from "../../services/api";
import { useAuthStore } from "../../stores/auth-store";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  Skeleton,
} from "../../components/ui/Primitives";
import { useToastStore } from "../../components/ui/ToastProvider";
import { PageTransition } from "../../components/ui/MotionPrimitives";
import { TaskFormModal } from "../tasks/TaskFormModal";
import { priorityTone } from "../tasks/TasksPage";

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function EventModal({
  open,
  defaultDate,
  editingEvent,
  onClose,
}: {
  open: boolean;
  defaultDate: string;
  editingEvent: CalendarEvent | null;
  onClose: () => void;
}) {
  const { workspace } = useAuthStore();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<CreateCalendarEventInput>({
    resolver: zodResolver(createCalendarEventSchema),
    values: editingEvent
      ? {
          title: editingEvent.title,
          description: editingEvent.description ?? "",
          eventDate: editingEvent.eventDate,
          startTime: editingEvent.startTime ? editingEvent.startTime.slice(0, 5) : "",
          endTime: editingEvent.endTime ? editingEvent.endTime.slice(0, 5) : "",
          location: editingEvent.location ?? "",
          allDay: editingEvent.allDay,
        }
      : {
          title: "",
          description: "",
          eventDate: defaultDate,
          startTime: "18:00",
          endTime: "19:30",
          location: "",
          allDay: false,
        },
  });

  const allDay = watch("allDay");

  const mutation = useMutation({
    mutationFn: async (values: CreateCalendarEventInput) => {
      const payload: CreateCalendarEventInput = {
        ...values,
        description: values.description?.trim() ? values.description.trim() : null,
        location: values.location?.trim() ? values.location.trim() : null,
        startTime: values.allDay || !values.startTime ? null : values.startTime,
        endTime: values.allDay || !values.endTime ? null : values.endTime,
      };
      if (editingEvent) {
        return api.updateCalendarEvent(editingEvent.id, payload);
      }
      return api.createCalendarEvent(payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["calendar", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["activity", workspace?.id] });
      pushToast("success", editingEvent ? "Event updated" : "Event scheduled");
      onClose();
    },
    onError: (err) => {
      pushToast("error", err instanceof ApiClientError ? err.message : "Could not save event");
    },
  });

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-ink/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="event-modal-title"
    >
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 sm:p-6 shadow-card border border-plum/10 space-y-4">
        <div className="flex items-center justify-between">
          <h2 id="event-modal-title" className="text-lg font-semibold text-ink">
            {editingEvent ? "Edit shared event" : "New shared event"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close event dialog"
            className="h-8 w-8 rounded-full hover:bg-cream flex items-center justify-center text-ink-muted"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit((v) => mutation.mutate(v))} className="space-y-3.5">
          <Input
            label="Event title"
            placeholder="e.g. Date night, Dentist, Grocery run"
            error={errors.title?.message}
            {...register("title")}
          />
          <Input
            label="Date"
            type="date"
            error={errors.eventDate?.message}
            {...register("eventDate")}
          />

          <label className="flex items-center gap-2 text-xs font-medium text-ink">
            <input type="checkbox" className="rounded accent-plum" {...register("allDay")} />
            All-day event
          </label>

          {!allDay && (
            <div className="grid grid-cols-2 gap-3">
              <Input label="Start time" type="time" {...register("startTime")} />
              <Input label="End time" type="time" {...register("endTime")} />
            </div>
          )}

          <Input label="Location" placeholder="Optional place or link" {...register("location")} />

          <div className="space-y-1.5">
            <label htmlFor="event-desc" className="block text-xs font-medium text-ink">
              Notes
            </label>
            <textarea
              id="event-desc"
              rows={2}
              className="w-full rounded-xl border border-plum/20 bg-white px-3 py-2 text-sm text-ink focus:border-plum"
              {...register("description")}
            />
          </div>

          <div className="flex gap-2 pt-1">
            <Button type="button" variant="secondary" className="flex-1" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className="flex-1" loading={mutation.isPending}>
              {editingEvent ? "Save event" : "Create event"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function CalendarPage() {
  const { workspace } = useAuthStore();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const [viewMode, setViewMode] = useState<"month" | "week" | "day">("month");
  const [cursorDate, setCursorDate] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState(() => toIsoDate(new Date()));

  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [deletingEvent, setDeletingEvent] = useState<CalendarEvent | null>(null);
  const [taskModalOpen, setTaskModalOpen] = useState(false);

  const year = cursorDate.getFullYear();
  const month = cursorDate.getMonth();

  const calendarQuery = useQuery({
    queryKey: ["calendar", workspace?.id],
    queryFn: () => api.getCalendar(),
    enabled: Boolean(workspace?.id),
  });

  const deleteEventMutation = useMutation({
    mutationFn: (id: string) => api.deleteCalendarEvent(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["calendar", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["activity", workspace?.id] });
      pushToast("success", "Event removed");
      setDeletingEvent(null);
    },
  });

  const itemsByDate = useMemo(() => {
    const events = calendarQuery.data?.events ?? [];
    const tasks = calendarQuery.data?.tasks ?? [];
    const map = new Map<string, { events: CalendarEvent[]; tasks: Task[] }>();
    for (const ev of events) {
      const bucket = map.get(ev.eventDate) ?? { events: [], tasks: [] };
      bucket.events.push(ev);
      map.set(ev.eventDate, bucket);
    }
    for (const t of tasks) {
      if (!t.dueDate) continue;
      const bucket = map.get(t.dueDate) ?? { events: [], tasks: [] };
      bucket.tasks.push(t);
      map.set(t.dueDate, bucket);
    }
    return map;
  }, [calendarQuery.data]);

  // Monthly grid cells (Monday-first 6 rows max)
  const monthCells = useMemo(() => {
    const firstOfMonth = new Date(year, month, 1);
    const startOffset = (firstOfMonth.getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

    return Array.from({ length: totalCells }, (_, idx) => {
      const d = new Date(year, month, idx - startOffset + 1);
      return {
        iso: toIsoDate(d),
        dayNum: d.getDate(),
        inCurrentMonth: d.getMonth() === month,
      };
    });
  }, [year, month]);

  // Weekly agenda days centered on selectedDate
  const weekDays = useMemo(() => {
    const base = new Date(`${selectedDate}T00:00:00`);
    const offset = (base.getDay() + 6) % 7;
    const monday = new Date(base);
    monday.setDate(base.getDate() - offset);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      return {
        iso: toIsoDate(d),
        label: d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }),
      };
    });
  }, [selectedDate]);

  const selectedDayData = itemsByDate.get(selectedDate) ?? { events: [], tasks: [] };

  const shiftMonth = (delta: number) => {
    const next = new Date(year, month + delta, 1);
    setCursorDate(next);
  };

  return (
    <PageTransition>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink">Shared Calendar</h1>
            <p className="text-xs text-ink-muted">Events and due tasks in one shared schedule.</p>
          </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setTaskModalOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Task
          </Button>
          <Button
            size="sm"
            onClick={() => {
              setEditingEvent(null);
              setEventModalOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            Event
          </Button>
        </div>
      </div>

      {/* View Switcher & Month Navigation */}
      <Card className="p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => shiftMonth(-1)}
            aria-label="Previous month"
            className="h-8 w-8 rounded-lg border border-plum/15 flex items-center justify-center hover:bg-cream"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="text-sm font-semibold text-ink min-w-[130px] text-center">
            {cursorDate.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
          </span>
          <button
            type="button"
            onClick={() => shiftMonth(1)}
            aria-label="Next month"
            className="h-8 w-8 rounded-lg border border-plum/15 flex items-center justify-center hover:bg-cream"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              const now = new Date();
              setCursorDate(now);
              setSelectedDate(toIsoDate(now));
            }}
          >
            Today
          </Button>
        </div>

        <div className="inline-flex rounded-xl bg-cream p-1 border border-plum/10">
          {(["month", "week", "day"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setViewMode(m)}
              className={`px-3 py-1 rounded-lg text-xs font-medium capitalize transition-colors ${
                viewMode === m ? "bg-white text-plum shadow-sm" : "text-ink-muted hover:text-ink"
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </Card>

      {calendarQuery.isLoading ? (
        <Skeleton className="h-72 w-full" />
      ) : (
        <>
          {viewMode === "month" && (
            <Card className="p-3 sm:p-4 space-y-2">
              <div className="grid grid-cols-7 text-center text-[11px] font-medium text-ink-muted pb-1">
                {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
                  <div key={d}>{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {monthCells.map((cell) => {
                  const bucket = itemsByDate.get(cell.iso);
                  const isSelected = cell.iso === selectedDate;
                  const isToday = cell.iso === toIsoDate(new Date());
                  const hasEvents = (bucket?.events.length ?? 0) > 0;
                  const hasTasks = (bucket?.tasks.length ?? 0) > 0;

                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      onClick={() => setSelectedDate(cell.iso)}
                      className={`h-12 sm:h-16 rounded-xl p-1.5 flex flex-col items-center justify-between border text-xs transition-colors ${
                        isSelected
                          ? "bg-rose-soft/90 border-plum text-plum-dark font-semibold"
                          : isToday
                            ? "bg-sage/50 border-sage-dark/30 text-ink font-semibold"
                            : cell.inCurrentMonth
                              ? "bg-white border-plum/10 text-ink hover:bg-cream"
                              : "bg-cream/40 border-transparent text-ink-muted/55"
                      }`}
                    >
                      <span>{cell.dayNum}</span>
                      <div className="flex items-center gap-1">
                        {hasEvents && <span className="h-1.5 w-1.5 rounded-full bg-plum" />}
                        {hasTasks && <span className="h-1.5 w-1.5 rounded-full bg-sage-dark" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </Card>
          )}

          {viewMode === "week" && (
            <div className="space-y-2.5">
              {weekDays.map((day) => {
                const bucket = itemsByDate.get(day.iso) ?? { events: [], tasks: [] };
                return (
                  <Card key={day.iso} className="p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDate(day.iso);
                          setViewMode("day");
                        }}
                        className="text-xs font-semibold text-ink hover:text-plum"
                      >
                        {day.label}
                      </button>
                      <span className="text-[11px] text-ink-muted">
                        {bucket.events.length} event(s) · {bucket.tasks.length} task(s)
                      </span>
                    </div>
                    {bucket.events.map((ev) => (
                      <div
                        key={ev.id}
                        className="rounded-xl bg-rose-soft/60 px-3 py-2 text-xs flex items-center justify-between"
                      >
                        <span className="font-medium text-plum-dark">{ev.title}</span>
                        <span className="text-ink-muted">
                          {ev.allDay ? "All day" : ev.startTime?.slice(0, 5) ?? ""}
                        </span>
                      </div>
                    ))}
                    {bucket.tasks.map((t) => (
                      <Link
                        key={t.id}
                        to={`/tasks/${t.id}`}
                        className="rounded-xl bg-sage/45 px-3 py-2 text-xs flex items-center justify-between hover:bg-sage/65"
                      >
                        <span className="font-medium text-ink">{t.title}</span>
                        <Badge tone={priorityTone(t.priority)} className="capitalize">
                          {t.priority}
                        </Badge>
                      </Link>
                    ))}
                  </Card>
                );
              })}
            </div>
          )}

          {/* Daily Schedule Panel (shown below Month view AND in Day view) */}
          {(viewMode === "month" || viewMode === "day") && (
            <Card className="p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CalendarIcon className="h-4 w-4 text-plum" />
                  <h2 className="text-sm font-semibold text-ink">
                    Schedule for{" "}
                    {new Date(`${selectedDate}T00:00:00`).toLocaleDateString(undefined, {
                      weekday: "short",
                      month: "short",
                      day: "numeric",
                    })}
                  </h2>
                </div>
                <Button
                  variant="soft"
                  size="sm"
                  onClick={() => {
                    setEditingEvent(null);
                    setEventModalOpen(true);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add event
                </Button>
              </div>

              {selectedDayData.events.length === 0 && selectedDayData.tasks.length === 0 ? (
                <EmptyState
                  icon={<CalendarIcon className="h-5 w-5" />}
                  title="Open day"
                  description="No events or due tasks scheduled for this date."
                />
              ) : (
                <div className="space-y-2.5">
                  {selectedDayData.events.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-xl bg-rose-soft/55 border border-plum/15 p-3 flex items-start justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <p className="text-sm font-semibold text-ink">{ev.title}</p>
                        {ev.description && (
                          <p className="text-xs text-ink-muted">{ev.description}</p>
                        )}
                        <div className="flex flex-wrap gap-2 text-[11px] text-plum-dark">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {ev.allDay
                              ? "All day"
                              : `${ev.startTime?.slice(0, 5) ?? ""}${ev.endTime ? ` – ${ev.endTime.slice(0, 5)}` : ""}`}
                          </span>
                          {ev.location && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3 w-3" />
                              {ev.location}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingEvent(ev);
                            setEventModalOpen(true);
                          }}
                          aria-label={`Edit ${ev.title}`}
                          className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-white/70"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingEvent(ev)}
                          aria-label={`Delete ${ev.title}`}
                          className="p-1.5 rounded-lg text-ink-muted hover:text-rose-600 hover:bg-white/70"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}

                  {selectedDayData.tasks.map((t) => (
                    <Link
                      key={t.id}
                      to={`/tasks/${t.id}`}
                      className="rounded-xl bg-sage/45 border border-sage-dark/15 p-3 flex items-center justify-between gap-2 hover:bg-sage/65"
                    >
                      <div className="min-w-0">
                        <p
                          className={`text-sm font-medium truncate ${
                            t.status === "completed" ? "line-through text-ink-muted" : "text-ink"
                          }`}
                        >
                          {t.title}
                        </p>
                        <p className="text-[11px] text-sage-dark">
                          Task · {t.category}
                          {t.dueTime ? ` · ${t.dueTime.slice(0, 5)}` : ""}
                        </p>
                      </div>
                      <Badge tone={priorityTone(t.priority)} className="capitalize">
                        {t.priority}
                      </Badge>
                    </Link>
                  ))}
                </div>
              )}
            </Card>
          )}
        </>
      )}

      <EventModal
        open={eventModalOpen}
        defaultDate={selectedDate}
        editingEvent={editingEvent}
        onClose={() => {
          setEventModalOpen(false);
          setEditingEvent(null);
        }}
      />

      <TaskFormModal
        open={taskModalOpen}
        defaultDueDate={selectedDate}
        onClose={() => setTaskModalOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(deletingEvent)}
        title="Delete event?"
        message={`Remove "${deletingEvent?.title ?? ""}" from your shared calendar?`}
        loading={deleteEventMutation.isPending}
        onCancel={() => setDeletingEvent(null)}
        onConfirm={() => deletingEvent && deleteEventMutation.mutate(deletingEvent.id)}
      />
      </div>
    </PageTransition>
  );
}
