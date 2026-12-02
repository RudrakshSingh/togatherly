import type {
  ActivityLog,
  AddConversationMemberInput,
  ApiErrorBody,
  CalendarEvent,
  ChatMessage,
  CompleteUploadIntentInput,
  ConversationRole,
  ConversationSummary,
  CreateCalendarEventInput,
  CreateGroupConversationInput,
  CreateMemoryInput,
  CreateReminderInput,
  CreateTaskInput,
  CreateUploadIntentInput,
  CreateWorkspaceInput,
  DeleteAccountInput,
  DeleteAccountResult,
  InviteCodeResponse,
  LoginInput,
  MarkConversationReadInput,
  MediaItem,
  Memory,
  MessagePageResponse,
  MessageReadState,
  NotificationItem,
  PaginatedResponse,
  Profile,
  RegisterInput,
  Reminder,
  SendMessageInput,
  SignedMediaUrl,
  Task,
  TaskComment,
  TaskPriority,
  TaskStatus,
  UpdateCalendarEventInput,
  UpdateConversationInput,
  UpdateMemoryInput,
  UpdateProfileInput,
  UpdateReminderInput,
  UpdateTaskInput,
  UpdateWorkspaceInput,
  UploadIntentResponse,
  WeeklyAnalytics,
  Workspace,
  WorkspaceMember,
  WorkspaceSummary,
} from "@togetherly/types";
import { useAuthStore } from "../stores/auth-store";

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) || "/api/v1";

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { accessToken: token, activeSpaceId, workspace } = useAuthStore.getState();
  const spaceId = activeSpaceId ?? workspace?.id ?? null;
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (spaceId && !headers.has("X-Workspace-Id")) {
    headers.set("X-Workspace-Id", spaceId);
  }

  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  const text = await res.text();
  const parsed = text ? (JSON.parse(text) as unknown) : null;

  if (!res.ok) {
    if (res.status === 401 && path !== "/auth/login" && path !== "/auth/register") {
      useAuthStore.getState().clearSession();
    }
    const errBody = parsed as ApiErrorBody | null;
    throw new ApiClientError(
      res.status,
      errBody?.error?.code ?? "REQUEST_FAILED",
      errBody?.error?.message ?? `Request failed (${res.status})`
    );
  }

  return parsed as T;
}

export interface AuthPayload {
  user: Profile;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number | null;
}

export type RegisterPayload =
  | ({ confirmationRequired: false } & AuthPayload)
  | { confirmationRequired: true; message: string; user: Profile };

export const api = {
  // Auth & Profile
  register: (input: RegisterInput) =>
    request<RegisterPayload>("/auth/register", { method: "POST", body: JSON.stringify(input) }),
  login: (input: LoginInput) =>
    request<AuthPayload>("/auth/login", { method: "POST", body: JSON.stringify(input) }),
  logout: () => request<{ ok: boolean }>("/auth/logout", { method: "POST" }),
  me: () =>
    request<{
      user: Profile;
      workspace: Workspace | null;
      members: WorkspaceMember[];
      spaces?: WorkspaceSummary[];
    }>("/auth/me"),
  updateProfile: (input: UpdateProfileInput) =>
    request<{ user: Profile }>("/auth/profile", { method: "PATCH", body: JSON.stringify(input) }),

  // Workspaces / Multi-Space
  listSpaces: () => request<{ spaces: WorkspaceSummary[] }>("/workspaces"),
  createWorkspace: (input: string | CreateWorkspaceInput) =>
    request<{ workspace: Workspace; members: WorkspaceMember[] }>("/workspaces", {
      method: "POST",
      body: JSON.stringify(typeof input === "string" ? { name: input } : input),
    }),
  getCurrentWorkspace: () =>
    request<{ workspace: Workspace | null; members: WorkspaceMember[] }>("/workspaces/current"),
  updateCurrentSpace: (input: UpdateWorkspaceInput) =>
    request<{ workspace: Workspace }>("/workspaces/current", {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  deleteCurrentSpace: () =>
    request<{ deleted: boolean }>("/workspaces/current", {
      method: "DELETE",
    }),
  leaveCurrentSpace: () =>
    request<{ left: boolean }>("/workspaces/current/leave", {
      method: "POST",
    }),
  removeSpaceMember: (userId: string) =>
    request<{ removed: boolean }>(`/workspaces/current/members/${userId}`, {
      method: "DELETE",
    }),
  transferSpaceOwnership: (targetUserId: string) =>
    request<{ members: WorkspaceMember[] }>("/workspaces/current/transfer-ownership", {
      method: "POST",
      body: JSON.stringify({ targetUserId }),
    }),
  generateInviteCode: () =>
    request<InviteCodeResponse>("/workspaces/invite-codes", { method: "POST" }),
  joinWorkspace: (code: string) =>
    request<{ workspace: Workspace; members: WorkspaceMember[] }>("/workspaces/join", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  getWorkspaceMembers: (workspaceId: string) =>
    request<{ members: WorkspaceMember[] }>(`/workspaces/${workspaceId}/members`),

  // Tasks
  listTasks: (params?: {
    status?: TaskStatus;
    assigneeId?: string;
    priority?: TaskPriority;
    category?: string;
    dueFilter?: "today" | "upcoming" | "overdue" | "all";
    search?: string;
    sortBy?: "due_date" | "priority" | "created_at";
    sortOrder?: "asc" | "desc";
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== "") qs.set(k, String(v));
      }
    }
    const q = qs.toString();
    return request<PaginatedResponse<Task>>(`/tasks${q ? `?${q}` : ""}`);
  },
  getTask: (id: string) => request<{ task: Task; comments: TaskComment[] }>(`/tasks/${id}`),
  createTask: (input: CreateTaskInput) =>
    request<{ task: Task }>("/tasks", { method: "POST", body: JSON.stringify(input) }),
  updateTask: (id: string, input: UpdateTaskInput) =>
    request<{ task: Task }>(`/tasks/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteTask: (id: string) => request<{ ok: boolean }>(`/tasks/${id}`, { method: "DELETE" }),
  completeTask: (id: string, completed: boolean) =>
    request<{ task: Task }>(`/tasks/${id}/complete`, {
      method: "POST",
      body: JSON.stringify({ completed }),
    }),
  addTaskComment: (taskId: string, body: string) =>
    request<{ comment: TaskComment }>(`/tasks/${taskId}/comments`, {
      method: "POST",
      body: JSON.stringify({ body }),
    }),

  // Calendar
  getCalendar: (from?: string, to?: string) => {
    const qs = new URLSearchParams();
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    const q = qs.toString();
    return request<{ events: CalendarEvent[]; tasks: Task[] }>(`/calendar${q ? `?${q}` : ""}`);
  },
  createCalendarEvent: (input: CreateCalendarEventInput) =>
    request<{ event: CalendarEvent }>("/calendar/events", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateCalendarEvent: (id: string, input: UpdateCalendarEventInput) =>
    request<{ event: CalendarEvent }>(`/calendar/events/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  deleteCalendarEvent: (id: string) =>
    request<{ ok: boolean }>(`/calendar/events/${id}`, { method: "DELETE" }),

  // Reminders
  listReminders: () => request<{ reminders: Reminder[] }>("/reminders"),
  createReminder: (input: CreateReminderInput) =>
    request<{ reminder: Reminder }>("/reminders", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateReminder: (id: string, input: UpdateReminderInput) =>
    request<{ reminder: Reminder }>(`/reminders/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  deleteReminder: (id: string) =>
    request<{ ok: boolean }>(`/reminders/${id}`, { method: "DELETE" }),

  // Notifications
  listNotifications: (page = 1, limit = 25) =>
    request<PaginatedResponse<NotificationItem>>(`/notifications?page=${page}&limit=${limit}`),
  markNotificationRead: (id: string, isRead = true) =>
    request<{ notification: NotificationItem }>(`/notifications/${id}/read`, {
      method: "PATCH",
      body: JSON.stringify({ isRead }),
    }),
  markAllNotificationsRead: () =>
    request<{ updatedCount: number }>("/notifications/read-all", { method: "POST" }),

  // Activity & Analytics
  listActivity: (page = 1, limit = 20) =>
    request<PaginatedResponse<ActivityLog>>(`/activity?page=${page}&limit=${limit}`),
  getWeeklyAnalytics: () => request<WeeklyAnalytics>("/analytics/weekly"),

  // Chat & Conversations
  listConversations: () =>
    request<{ conversations: ConversationSummary[] }>("/conversations"),
  getOrCreateDirectConversation: () =>
    request<{ conversation: ConversationSummary }>("/conversations/direct", { method: "POST" }),
  createGroupConversation: (input: CreateGroupConversationInput) =>
    request<{ conversation: ConversationSummary }>("/conversations/groups", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  getConversation: (id: string) =>
    request<{ conversation: ConversationSummary; readStates: MessageReadState[] }>(
      `/conversations/${id}`
    ),
  updateConversation: (id: string, input: UpdateConversationInput) =>
    request<{ conversation: ConversationSummary }>(`/conversations/${id}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  addConversationMember: (convId: string, input: AddConversationMemberInput) =>
    request<{ conversation: ConversationSummary }>(`/conversations/${convId}/members`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateConversationMemberRole: (convId: string, userId: string, role: ConversationRole) =>
    request<{ conversation: ConversationSummary }>(
      `/conversations/${convId}/members/${userId}`,
      { method: "PATCH", body: JSON.stringify({ role }) }
    ),
  removeConversationMember: (convId: string, userId: string) =>
    request<{ deletedConversation: boolean; conversation: ConversationSummary | null }>(
      `/conversations/${convId}/members/${userId}`,
      { method: "DELETE" }
    ),
  listMessages: (convId: string, params?: { limit?: number; before?: string }) => {
    const qs = new URLSearchParams();
    if (params?.limit) qs.set("limit", String(params.limit));
    if (params?.before) qs.set("before", params.before);
    const q = qs.toString();
    return request<MessagePageResponse>(`/conversations/${convId}/messages${q ? `?${q}` : ""}`);
  },
  sendMessage: (convId: string, input: SendMessageInput) =>
    request<{ message: ChatMessage }>(`/conversations/${convId}/messages`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  deleteMessage: (convId: string, msgId: string) =>
    request<{ message: ChatMessage }>(`/conversations/${convId}/messages/${msgId}`, {
      method: "DELETE",
    }),
  markConversationRead: (convId: string, input: MarkConversationReadInput) =>
    request<{ readState: MessageReadState; unreadCount: number }>(
      `/conversations/${convId}/read`,
      { method: "PATCH", body: JSON.stringify(input) }
    ),

  // Media & Upload Intents (Phase D)
  createUploadIntent: (input: CreateUploadIntentInput) =>
    request<UploadIntentResponse>("/media/upload-intents", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  completeUploadIntent: (intentId: string, input: Partial<CompleteUploadIntentInput> = {}) =>
    request<{ media: MediaItem }>(`/media/upload-intents/${intentId}/complete`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  cancelUploadIntent: (intentId: string) =>
    request<{ cancelled: boolean }>(`/media/upload-intents/${intentId}/cancel`, {
      method: "POST",
    }),
  createSignedReadUrls: (mediaIds: string[]) =>
    request<{ urls: SignedMediaUrl[] }>("/media/signed-urls", {
      method: "POST",
      body: JSON.stringify({ mediaIds }),
    }),
  deleteMediaItem: (mediaId: string) =>
    request<{ deleted: boolean }>(`/media/${mediaId}`, {
      method: "DELETE",
    }),

  // Shared Memories (Phase D)
  listMemories: (page = 1, limit = 20) =>
    request<PaginatedResponse<Memory>>(`/memories?page=${page}&limit=${limit}`),
  createMemory: (input: CreateMemoryInput) =>
    request<{ memory: Memory }>("/memories", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  getMemory: (memoryId: string) => request<{ memory: Memory }>(`/memories/${memoryId}`),
  updateMemory: (memoryId: string, input: UpdateMemoryInput) =>
    request<{ memory: Memory }>(`/memories/${memoryId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  deleteMemory: (memoryId: string) =>
    request<{ deletedMediaCount: number }>(`/memories/${memoryId}`, {
      method: "DELETE",
    }),

  // Account Deletion
  deleteAccount: (input: DeleteAccountInput) =>
    request<DeleteAccountResult>("/account", {
      method: "DELETE",
      body: JSON.stringify(input),
    }),
};
