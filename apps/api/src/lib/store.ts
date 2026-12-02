import type {
  ActivityAction,
  ActivityLog,
  AddConversationMemberInput,
  CalendarEvent,
  ChatMessage,
  CleanupDrainResult,
  CompleteUploadIntentInput,
  ConversationRole,
  ConversationSummary,
  CreateCalendarEventInput,
  CreateExpenseInput,
  CreateGroupConversationInput,
  CreateMemoryInput,
  CreateReminderInput,
  CreateSettlementInput,
  CreateTaskInput,
  CreateUploadIntentInput,
  CreateWorkspaceInput,
  DeleteAccountInput,
  DeleteAccountResult,
  Expense,
  ExpenseAuditEntry,
  ExpenseCategory,
  ExpenseDashboardSummary,
  ExpenseSettlement,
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
  UpdateExpenseInput,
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

export interface AuthSessionResult {
  user: Profile;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number | null;
}

export type RegisterResult =
  | ({ confirmationRequired: false } & AuthSessionResult)
  | { confirmationRequired: true; message: string; user: Profile };

export interface TaskQueryFilters {
  status?: TaskStatus;
  assigneeId?: string;
  priority?: TaskPriority;
  category?: string;
  dueFilter?: "today" | "upcoming" | "overdue" | "all";
  search?: string;
  sortBy?: "due_date" | "priority" | "created_at";
  sortOrder?: "asc" | "desc";
  page: number;
  limit: number;
}

export interface TogetherlyStore {
  // Auth & Profile
  register(input: RegisterInput): Promise<RegisterResult>;
  login(input: LoginInput): Promise<AuthSessionResult>;
  logout(accessToken: string): Promise<void>;
  authenticate(accessToken: string): Promise<Profile>;
  authenticateUserId(accessToken: string): Promise<string>;
  updateProfile(userId: string, input: UpdateProfileInput): Promise<Profile>;
  deleteAccount(userId: string, accessToken: string | null, input: DeleteAccountInput): Promise<DeleteAccountResult>;

  // Workspaces & Invites (Multi-Space)
  listUserWorkspaces(userId: string): Promise<WorkspaceSummary[]>;
  createWorkspace(userId: string, input: string | CreateWorkspaceInput): Promise<Workspace>;
  getCurrentWorkspace(userId: string): Promise<{ workspace: Workspace; members: WorkspaceMember[] } | null>;
  getWorkspaceById(
    userId: string,
    workspaceId: string
  ): Promise<{ workspace: Workspace; members: WorkspaceMember[] }>;
  getCurrentWorkspaceId(userId: string): Promise<string | null>;
  getWorkspaceMembership(userId: string, workspaceId: string): Promise<WorkspaceMember | null>;
  getWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]>;
  updateWorkspace(workspaceId: string, userId: string, input: UpdateWorkspaceInput): Promise<Workspace>;
  deleteWorkspace(workspaceId: string, userId: string): Promise<void>;
  leaveWorkspace(workspaceId: string, userId: string): Promise<void>;
  removeWorkspaceMember(workspaceId: string, actorId: string, targetUserId: string): Promise<void>;
  transferWorkspaceOwnership(
    workspaceId: string,
    actorId: string,
    targetUserId: string
  ): Promise<WorkspaceMember[]>;
  createInviteCode(workspaceId: string, userId: string, codeHash: string, expiresAt: string): Promise<void>;
  redeemInviteCode(codeHash: string, userId: string): Promise<Workspace>;

  // Tasks & Comments
  listTasks(workspaceId: string, filters: TaskQueryFilters): Promise<PaginatedResponse<Task>>;
  getTaskById(workspaceId: string, taskId: string): Promise<{ task: Task; comments: TaskComment[] } | null>;
  createTask(workspaceId: string, userId: string, input: CreateTaskInput): Promise<Task>;
  updateTask(workspaceId: string, userId: string, taskId: string, input: UpdateTaskInput): Promise<Task>;
  deleteTask(workspaceId: string, userId: string, taskId: string): Promise<void>;
  setTaskCompletion(workspaceId: string, userId: string, taskId: string, completed: boolean): Promise<Task>;
  addTaskComment(workspaceId: string, userId: string, taskId: string, body: string): Promise<TaskComment>;

  // Calendar Events
  listCalendarEvents(
    workspaceId: string,
    range?: { from?: string; to?: string }
  ): Promise<{ events: CalendarEvent[]; tasks: Task[] }>;
  createCalendarEvent(workspaceId: string, userId: string, input: CreateCalendarEventInput): Promise<CalendarEvent>;
  updateCalendarEvent(
    workspaceId: string,
    userId: string,
    eventId: string,
    input: UpdateCalendarEventInput
  ): Promise<CalendarEvent>;
  deleteCalendarEvent(workspaceId: string, userId: string, eventId: string): Promise<void>;

  // Reminders & Notifications
  listReminders(workspaceId: string): Promise<Reminder[]>;
  createReminder(workspaceId: string, userId: string, input: CreateReminderInput): Promise<Reminder>;
  updateReminder(workspaceId: string, userId: string, reminderId: string, input: UpdateReminderInput): Promise<Reminder>;
  deleteReminder(workspaceId: string, userId: string, reminderId: string): Promise<void>;
  listNotifications(workspaceId: string, userId: string, page: number, limit: number): Promise<PaginatedResponse<NotificationItem>>;
  markNotificationRead(workspaceId: string, userId: string, notificationId: string, isRead: boolean): Promise<NotificationItem>;
  markAllNotificationsRead(workspaceId: string, userId: string): Promise<{ updatedCount: number }>;

  // Activity & Analytics
  listActivity(workspaceId: string, page: number, limit: number): Promise<PaginatedResponse<ActivityLog>>;
  logActivity(params: {
    workspaceId: string;
    actorId: string;
    action: ActivityAction;
    entityType: "workspace" | "task" | "event" | "reminder" | "conversation";
    entityId: string | null;
    summary: string;
    metadata?: Record<string, unknown>;
  }): Promise<void>;
  getWeeklyAnalytics(workspaceId: string): Promise<WeeklyAnalytics>;

  // Chat & Conversations
  listConversations(userId: string, workspaceId?: string): Promise<ConversationSummary[]>;
  getOrCreateDirectConversation(workspaceId: string, userId: string): Promise<ConversationSummary>;
  createGroupConversation(
    userId: string,
    input: CreateGroupConversationInput,
    workspaceId?: string
  ): Promise<ConversationSummary>;
  getConversationById(
    conversationId: string,
    userId: string,
    workspaceId?: string
  ): Promise<{ conversation: ConversationSummary; readStates: MessageReadState[] }>;
  updateConversation(
    conversationId: string,
    userId: string,
    input: UpdateConversationInput,
    workspaceId?: string
  ): Promise<ConversationSummary>;
  addConversationMember(
    conversationId: string,
    userId: string,
    input: AddConversationMemberInput,
    workspaceId?: string
  ): Promise<ConversationSummary>;
  updateConversationMemberRole(
    conversationId: string,
    userId: string,
    targetUserId: string,
    role: ConversationRole,
    workspaceId?: string
  ): Promise<ConversationSummary>;
  removeConversationMember(
    conversationId: string,
    userId: string,
    targetUserId: string,
    workspaceId?: string
  ): Promise<{ deletedConversation: boolean; conversation: ConversationSummary | null }>;
  listMessages(
    conversationId: string,
    userId: string,
    options?: { limit?: number; before?: string },
    workspaceId?: string
  ): Promise<MessagePageResponse>;
  sendMessage(
    conversationId: string,
    userId: string,
    input: SendMessageInput,
    workspaceId?: string
  ): Promise<ChatMessage>;
  deleteMessage(
    conversationId: string,
    userId: string,
    messageId: string,
    workspaceId?: string
  ): Promise<ChatMessage>;
  markConversationRead(
    conversationId: string,
    userId: string,
    input: MarkConversationReadInput,
    workspaceId?: string
  ): Promise<{ readState: MessageReadState; unreadCount: number }>;

  // Media, Upload Intents, Cleanup & Shared Memories (Phase D)
  createUploadIntent(
    userId: string,
    input: CreateUploadIntentInput,
    workspaceId?: string
  ): Promise<UploadIntentResponse>;
  completeUploadIntent(
    userId: string,
    intentId: string,
    input: CompleteUploadIntentInput
  ): Promise<{ media: MediaItem }>;
  cancelUploadIntent(userId: string, intentId: string): Promise<{ cancelled: boolean }>;
  createSignedReadUrls(
    userId: string,
    mediaIds: string[],
    workspaceId?: string
  ): Promise<{ urls: SignedMediaUrl[] }>;
  deleteMediaItem(userId: string, mediaId: string): Promise<{ deleted: boolean }>;
  listMemories(
    workspaceId: string,
    options?: { page?: number; limit?: number }
  ): Promise<PaginatedResponse<Memory>>;
  createMemory(workspaceId: string, userId: string, input: CreateMemoryInput): Promise<Memory>;
  getMemoryById(workspaceId: string, memoryId: string): Promise<Memory>;
  updateMemory(
    workspaceId: string,
    userId: string,
    memoryId: string,
    input: UpdateMemoryInput
  ): Promise<Memory>;
  deleteMemory(workspaceId: string, userId: string, memoryId: string): Promise<{ deletedMediaCount: number }>;
  drainStorageCleanup(limit?: number): Promise<CleanupDrainResult>;

  getExpenseDashboardSummary?(workspaceId: string, userId: string): Promise<ExpenseDashboardSummary>;
  listExpenses?(
    workspaceId: string,
    filters: {
      page: number;
      limit: number;
      category?: ExpenseCategory;
      from?: string;
      to?: string;
      memberId?: string;
    }
  ): Promise<PaginatedResponse<Expense>>;
  createExpense?(workspaceId: string, userId: string, input: CreateExpenseInput): Promise<Expense>;
  getExpenseById?(
    workspaceId: string,
    expenseId: string
  ): Promise<{ expense: Expense; auditLogs: ExpenseAuditEntry[] }>;
  updateExpense?(
    workspaceId: string,
    userId: string,
    expenseId: string,
    input: UpdateExpenseInput
  ): Promise<Expense>;
  deleteExpense?(workspaceId: string, userId: string, expenseId: string): Promise<void>;
  listExpenseSettlements?(workspaceId: string): Promise<ExpenseSettlement[]>;
  createExpenseSettlement?(
    workspaceId: string,
    userId: string,
    input: CreateSettlementInput
  ): Promise<ExpenseSettlement>;
}
