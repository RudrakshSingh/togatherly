import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import {
  createTaskSchema,
  type CreateTaskInput,
  type RecurrenceFrequency,
  type Task,
  type TaskPriority,
} from "@togetherly/types";
import { TASK_CATEGORIES } from "@togetherly/config";
import { api, ApiClientError } from "../../services/api";
import { useAuthStore } from "../../stores/auth-store";
import { Avatar, Button, Input } from "../../components/ui/Primitives";
import { useToastStore } from "../../components/ui/ToastProvider";

export function TaskFormModal({
  open,
  editingTask,
  defaultDueDate,
  onClose,
}: {
  open: boolean;
  editingTask?: Task | null;
  defaultDueDate?: string | null;
  onClose: () => void;
}) {
  const { members, workspace } = useAuthStore();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = useForm<CreateTaskInput>({
    resolver: zodResolver(createTaskSchema),
    defaultValues: {
      title: "",
      description: "",
      notes: "",
      priority: "medium",
      category: "Home",
      dueDate: defaultDueDate ?? "",
      dueTime: "",
      assigneeIds: [],
      recurrence: { frequency: "none", interval: 1 },
    },
  });

  useEffect(() => {
    if (!open) return;
    if (editingTask) {
      reset({
        title: editingTask.title,
        description: editingTask.description ?? "",
        notes: editingTask.notes ?? "",
        priority: editingTask.priority,
        category: editingTask.category,
        dueDate: editingTask.dueDate ?? "",
        dueTime: editingTask.dueTime ? editingTask.dueTime.slice(0, 5) : "",
        assigneeIds: editingTask.assignees.map((a) => a.userId),
        recurrence: editingTask.recurrence ?? { frequency: "none", interval: 1 },
      });
    } else {
      reset({
        title: "",
        description: "",
        notes: "",
        priority: "medium",
        category: "Home",
        dueDate: defaultDueDate ?? "",
        dueTime: "",
        assigneeIds: [],
        recurrence: { frequency: "none", interval: 1 },
      });
    }
  }, [open, editingTask, defaultDueDate, reset]);

  const selectedAssignees = watch("assigneeIds") ?? [];
  const selectedPriority = watch("priority") ?? "medium";
  const recurrenceFreq = watch("recurrence.frequency") ?? "none";

  const mutation = useMutation({
    mutationFn: async (values: CreateTaskInput) => {
      const cleaned: CreateTaskInput = {
        ...values,
        description: values.description?.trim() ? values.description.trim() : null,
        notes: values.notes?.trim() ? values.notes.trim() : null,
        dueDate: values.dueDate?.trim() ? values.dueDate.trim() : null,
        dueTime: values.dueTime?.trim() ? values.dueTime.trim() : null,
        recurrence:
          values.recurrence && values.recurrence.frequency !== "none"
            ? values.recurrence
            : null,
      };
      if (editingTask) {
        return api.updateTask(editingTask.id, cleaned);
      }
      return api.createTask(cleaned);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tasks", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["calendar", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["activity", workspace?.id] });
      queryClient.invalidateQueries({ queryKey: ["analytics", workspace?.id] });
      pushToast("success", editingTask ? "Task updated" : "Task created");
      onClose();
    },
    onError: (err) => {
      pushToast("error", err instanceof ApiClientError ? err.message : "Could not save task");
    },
  });

  if (!open) return null;

  const toggleAssignee = (uid: string) => {
    const next = selectedAssignees.includes(uid)
      ? selectedAssignees.filter((id) => id !== uid)
      : [...selectedAssignees, uid];
    setValue("assigneeIds", next, { shouldDirty: true });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-ink/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="task-modal-title"
    >
      <div className="w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-5 sm:p-6 shadow-card border border-plum/10">
        <div className="flex items-center justify-between mb-4">
          <h2 id="task-modal-title" className="text-lg font-semibold text-ink">
            {editingTask ? "Edit task" : "Create shared task"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="h-8 w-8 rounded-full hover:bg-cream flex items-center justify-center text-ink-muted hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
          <Input
            label="Task title"
            placeholder="e.g. Pick up groceries for Sunday dinner"
            error={errors.title?.message}
            {...register("title")}
          />

          <div className="space-y-1.5">
            <label htmlFor="task-desc" className="block text-xs font-medium text-ink">
              Description
            </label>
            <textarea
              id="task-desc"
              rows={2}
              placeholder="Optional details for both of you..."
              className="w-full rounded-xl border border-plum/20 bg-white px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted/65 focus:border-plum"
              {...register("description")}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="task-category" className="block text-xs font-medium text-ink">
                Category
              </label>
              <select
                id="task-category"
                className="w-full h-11 rounded-xl border border-plum/20 bg-white px-3 text-sm text-ink focus:border-plum"
                {...register("category")}
              >
                {TASK_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-ink">Priority</span>
              <div className="grid grid-cols-3 gap-1.5">
                {(["low", "medium", "high"] as TaskPriority[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setValue("priority", p)}
                    className={`h-11 rounded-xl text-xs font-medium capitalize border transition-colors ${
                      selectedPriority === p
                        ? "bg-plum text-white border-plum"
                        : "bg-cream/60 text-ink-muted border-plum/15 hover:text-ink"
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Input label="Due date" type="date" error={errors.dueDate?.message} {...register("dueDate")} />
            <Input label="Due time" type="time" error={errors.dueTime?.message} {...register("dueTime")} />
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-medium text-ink">Assign to</span>
            <div className="flex flex-wrap gap-2">
              {members.map((m) => {
                const active = selectedAssignees.includes(m.userId);
                return (
                  <button
                    key={m.userId}
                    type="button"
                    onClick={() => toggleAssignee(m.userId)}
                    className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? "bg-rose-soft border-plum text-plum-dark"
                        : "bg-white border-plum/15 text-ink-muted hover:text-ink"
                    }`}
                  >
                    <Avatar name={m.profile.displayName} url={m.profile.avatarUrl} size="sm" />
                    {m.profile.displayName}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="task-recurrence" className="block text-xs font-medium text-ink">
                Repeat schedule (saved preference)
              </label>
              <select
                id="task-recurrence"
                value={recurrenceFreq}
                onChange={(e) =>
                  setValue("recurrence", {
                    frequency: e.target.value as RecurrenceFrequency,
                    interval: watch("recurrence.interval") ?? 1,
                  })
                }
                className="w-full h-11 rounded-xl border border-plum/20 bg-white px-3 text-sm text-ink focus:border-plum"
              >
                <option value="none">Does not repeat</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>

            {recurrenceFreq !== "none" && (
              <Input
                label="Every N intervals"
                type="number"
                min={1}
                max={365}
                {...register("recurrence.interval", {
                  setValueAs: (v) => {
                    const n = Number(v);
                    return v === "" || Number.isNaN(n) ? 1 : n;
                  },
                })}
              />
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="task-notes" className="block text-xs font-medium text-ink">
              Shared notes
            </label>
            <textarea
              id="task-notes"
              rows={2}
              placeholder="Links, reminders, or checklist notes..."
              className="w-full rounded-xl border border-plum/20 bg-white px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted/65 focus:border-plum"
              {...register("notes")}
            />
          </div>

          <div className="flex gap-2.5 pt-2">
            <Button type="button" variant="secondary" className="flex-1" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className="flex-1" loading={mutation.isPending}>
              {editingTask ? "Save changes" : "Create task"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
