import { z } from "zod";

const emptyStringToNull = (v: string | null | undefined) =>
  typeof v === "string" && v.trim() === "" ? null : (v ?? null);

// ============================================================================
// Enums & Domain Constants
// ============================================================================

export const TaskPrioritySchema = z.enum(["low", "medium", "high"]);
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;

export const TaskStatusSchema = z.enum(["pending", "completed"]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const RecurrenceFrequencySchema = z.enum(["none", "daily", "weekly", "monthly"]);
export type RecurrenceFrequency = z.infer<typeof RecurrenceFrequencySchema>;

export const ActivityActionSchema = z.enum([
  "workspace_created",
  "member_joined",
  "task_created",
  "task_edited",
  "task_completed",
  "task_reopened",
  "task_deleted",
  "event_created",
  "event_edited",
  "event_deleted",
  "reminder_created",
  "message_sent",
]);
export type ActivityAction = z.infer<typeof ActivityActionSchema>;

export const ConversationTypeSchema = z.enum(["direct", "group"]);
export type ConversationType = z.infer<typeof ConversationTypeSchema>;

export const ConversationRoleSchema = z.enum(["admin", "member"]);
export type ConversationRole = z.infer<typeof ConversationRoleSchema>;

// ============================================================================
// Auth & Profile Schemas
// ============================================================================

export const registerSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(72, "Password must be 72 characters or less"),
  displayName: z
    .string()
    .trim()
    .min(2, "Display name must be at least 2 characters")
    .max(40, "Display name must be 40 characters or less"),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address"),
  password: z.string().min(1, "Password is required"),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const updateProfileSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(2, "Display name must be at least 2 characters")
    .max(40, "Display name must be 40 characters or less")
    .optional(),
  avatarUrl: z
    .string()
    .trim()
    .url("Avatar must be a valid URL")
    .max(500)
    .or(z.literal(""))
    .nullable()
    .transform(emptyStringToNull)
    .optional(),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

// ============================================================================
// Workspace & Invite Schemas
// ============================================================================

export const SpaceThemeSchema = z.enum(["blush", "sage", "lavender", "ivory", "plum"]);
export type SpaceTheme = z.infer<typeof SpaceThemeSchema>;

export const createWorkspaceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Space name must be at least 2 characters")
    .max(60, "Space name must be 60 characters or less"),
  description: z.string().trim().max(500).nullable().transform(emptyStringToNull).optional(),
  avatarUrl: z
    .string()
    .trim()
    .url("Avatar must be a valid URL")
    .max(500)
    .or(z.literal(""))
    .nullable()
    .transform(emptyStringToNull)
    .optional(),
  theme: SpaceThemeSchema.optional(),
});
export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;

export const updateWorkspaceSchema = createWorkspaceSchema.partial();
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceSchema>;

export const transferWorkspaceOwnershipSchema = z.object({
  targetUserId: z.string().uuid("Target member must be a valid user ID"),
});
export type TransferWorkspaceOwnershipInput = z.infer<typeof transferWorkspaceOwnershipSchema>;

export const joinWorkspaceSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Invite code must be exactly 6 digits"),
});
export type JoinWorkspaceInput = z.infer<typeof joinWorkspaceSchema>;

// ============================================================================
// Task & Comment Schemas
// ============================================================================

export const recurrenceConfigSchema = z
  .object({
    frequency: RecurrenceFrequencySchema.default("none"),
    interval: z.number().int().min(1).max(365).default(1),
  })
  .nullable()
  .optional();
export type RecurrenceConfig = z.infer<typeof recurrenceConfigSchema>;

export const createTaskSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Task title is required")
    .max(140, "Title must be 140 characters or less"),
  description: z.string().trim().max(2000).nullable().transform(emptyStringToNull).optional(),
  notes: z.string().trim().max(2000).nullable().transform(emptyStringToNull).optional(),
  priority: TaskPrioritySchema.default("medium"),
  category: z.string().trim().min(1).max(40).default("Home"),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format")
    .or(z.literal(""))
    .nullable()
    .transform(emptyStringToNull)
    .optional(),
  dueTime: z
    .string()
    .regex(/^\d{2}:\d{2}(:\d{2})?$/, "Use HH:MM format")
    .or(z.literal(""))
    .nullable()
    .transform(emptyStringToNull)
    .optional(),
  assigneeIds: z.array(z.string().uuid()).max(8).default([]),
  recurrence: recurrenceConfigSchema,
});
export type CreateTaskInput = z.infer<typeof createTaskSchema>;

export const updateTaskSchema = createTaskSchema.partial().extend({
  status: TaskStatusSchema.optional(),
});
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

export const completeTaskSchema = z.object({
  completed: z.boolean().default(true),
});
export type CompleteTaskInput = z.infer<typeof completeTaskSchema>;

export const createCommentSchema = z.object({
  body: z.string().trim().min(1, "Comment cannot be empty").max(1000),
});
export type CreateCommentInput = z.infer<typeof createCommentSchema>;

// ============================================================================
// Calendar Event Schemas
// ============================================================================

export const createCalendarEventSchema = z.object({
  title: z.string().trim().min(1, "Event title is required").max(120),
  description: z.string().trim().max(1500).nullable().transform(emptyStringToNull).optional(),
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format"),
  startTime: z
    .string()
    .regex(/^\d{2}:\d{2}(:\d{2})?$/, "Use HH:MM format")
    .or(z.literal(""))
    .nullable()
    .transform(emptyStringToNull)
    .optional(),
  endTime: z
    .string()
    .regex(/^\d{2}:\d{2}(:\d{2})?$/, "Use HH:MM format")
    .or(z.literal(""))
    .nullable()
    .transform(emptyStringToNull)
    .optional(),
  location: z.string().trim().max(160).nullable().transform(emptyStringToNull).optional(),
  allDay: z.boolean().default(false),
});
export type CreateCalendarEventInput = z.infer<typeof createCalendarEventSchema>;

export const updateCalendarEventSchema = createCalendarEventSchema.partial();
export type UpdateCalendarEventInput = z.infer<typeof updateCalendarEventSchema>;

// ============================================================================
// Reminder Schemas
// ============================================================================

export const createReminderSchema = z.object({
  taskId: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(1, "Reminder title is required").max(140),
  remindAt: z.string().datetime({ offset: true, message: "Valid ISO datetime is required" }),
});
export type CreateReminderInput = z.infer<typeof createReminderSchema>;

export const updateReminderSchema = z.object({
  title: z.string().trim().min(1).max(140).optional(),
  remindAt: z.string().datetime({ offset: true }).optional(),
  isTriggered: z.boolean().optional(),
});
export type UpdateReminderInput = z.infer<typeof updateReminderSchema>;

// ============================================================================
// Chat & Conversation Schemas
// ============================================================================

export const createGroupConversationSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Group name is required")
    .max(80, "Group name must be 80 characters or less"),
  memberIds: z.array(z.string().uuid()).max(25).default([]),
  memberEmails: z
    .array(z.string().trim().email("Provide valid member email addresses"))
    .max(25)
    .default([]),
});
export type CreateGroupConversationInput = z.infer<typeof createGroupConversationSchema>;

export const updateConversationSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Group name is required")
    .max(80, "Group name must be 80 characters or less"),
});
export type UpdateConversationInput = z.infer<typeof updateConversationSchema>;

export const addConversationMemberSchema = z
  .object({
    userId: z.string().uuid().optional(),
    email: z.string().trim().email("Please enter a valid email address").optional(),
    role: ConversationRoleSchema.default("member"),
  })
  .refine((val) => Boolean(val.userId || val.email), {
    message: "Provide either userId or email to invite a member",
  });
export type AddConversationMemberInput = z.infer<typeof addConversationMemberSchema>;

export const updateConversationMemberRoleSchema = z.object({
  role: ConversationRoleSchema,
});
export type UpdateConversationMemberRoleInput = z.infer<typeof updateConversationMemberRoleSchema>;

export const sendMessageSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, "Message cannot be empty")
    .max(4000, "Message must be 4000 characters or less"),
  replyToId: z.string().uuid().nullable().optional(),
  attachmentMediaIds: z.array(z.string().uuid()).max(5).default([]),
});
export type SendMessageInput = z.input<typeof sendMessageSchema>;

export const markConversationReadSchema = z.object({
  lastReadMessageId: z.string().uuid().nullable().optional(),
});
export type MarkConversationReadInput = z.infer<typeof markConversationReadSchema>;

// ============================================================================
// Media, Upload Intent & Shared Memories Schemas (Phase D)
// ============================================================================

export const MediaKindSchema = z.enum(["image", "video", "document"]);
export type MediaKind = z.infer<typeof MediaKindSchema>;

export const MediaScopeSchema = z.enum(["workspace", "conversation"]);
export type MediaScope = z.infer<typeof MediaScopeSchema>;

export const ALLOWED_MEDIA_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "application/pdf",
] as const;

export const createUploadIntentSchema = z
  .object({
    scope: MediaScopeSchema,
    conversationId: z.string().uuid().optional(),
    taskId: z.string().uuid().optional(),
    fileName: z
      .string()
      .trim()
      .min(1, "File name is required")
      .max(255, "File name must be 255 characters or less"),
    mimeType: z.enum(ALLOWED_MEDIA_MIME_TYPES, {
      errorMap: () => ({ message: "Unsupported media MIME type" }),
    }),
    fileSizeBytes: z
      .number()
      .int()
      .min(1, "File size must be positive")
      .max(26_214_400, "File exceeds 25 MiB maximum"),
    kind: MediaKindSchema,
  })
  .refine(
    (val) => (val.scope === "conversation" ? Boolean(val.conversationId) && !val.taskId : !val.conversationId),
    { message: "Conversation scope requires conversationId without taskId" }
  );
export type CreateUploadIntentInput = z.infer<typeof createUploadIntentSchema>;

export const completeUploadIntentSchema = z.object({
  caption: z.string().trim().max(500).nullable().transform(emptyStringToNull).optional(),
  memoryDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format")
    .optional(),
  isMemory: z.boolean().default(false),
});
export type CompleteUploadIntentInput = z.infer<typeof completeUploadIntentSchema>;

export const createSignedUrlsSchema = z.object({
  mediaIds: z.array(z.string().uuid()).min(1).max(50),
});
export type CreateSignedUrlsInput = z.infer<typeof createSignedUrlsSchema>;

export const createMemorySchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Memory title is required")
    .max(120, "Title must be 120 characters or less"),
  description: z.string().trim().max(2000).nullable().transform(emptyStringToNull).optional(),
  memoryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format").optional(),
  mediaIds: z.array(z.string().uuid()).max(10).default([]),
  coverMediaId: z.string().uuid().nullable().optional(),
});
export type CreateMemoryInput = z.infer<typeof createMemorySchema>;

export const updateMemorySchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(2000).nullable().transform(emptyStringToNull).optional(),
  memoryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format").optional(),
  mediaIds: z.array(z.string().uuid()).max(10).optional(),
  coverMediaId: z.string().uuid().nullable().optional(),
});
export type UpdateMemoryInput = z.infer<typeof updateMemorySchema>;

export const deleteAccountSchema = z.object({
  password: z.string().min(1, "Current password is required"),
  confirmation: z.literal("DELETE MY ACCOUNT", {
    errorMap: () => ({ message: 'Type "DELETE MY ACCOUNT" to confirm' }),
  }),
});
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;

export interface DeleteAccountResult {
  deleted: boolean;
  cleanup: CleanupDrainResult;
}

// ============================================================================
// Group Expenses & Smart Split Schemas (Group Khata)
// ============================================================================

export const ExpenseCategorySchema = z.enum([
  "Food",
  "Travel",
  "Stay",
  "Shopping",
  "Transport",
  "Entertainment",
  "Utilities",
  "Other",
]);
export type ExpenseCategory = z.infer<typeof ExpenseCategorySchema>;

export const ExpenseSplitMethodSchema = z.enum(["equal", "custom", "percentage"]);
export type ExpenseSplitMethod = z.infer<typeof ExpenseSplitMethodSchema>;

export const expensePayerInputSchema = z.object({
  userId: z.string().uuid(),
  paidPaise: z.number().int().positive("Paid amount must be greater than 0"),
});

export const expenseParticipantInputSchema = z.object({
  userId: z.string().uuid(),
  sharePaise: z.number().int().min(0).optional(),
  percentageBps: z.number().int().min(0).max(10_000).optional(),
});

export const createExpenseSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Expense title is required")
    .max(120, "Title must be 120 characters or less"),
  totalPaise: z
    .number()
    .int("Amount must be in whole paise")
    .positive("Amount must be greater than 0")
    .max(100_000_000_00, "Amount exceeds maximum limit"),
  currency: z.literal("INR").default("INR"),
  category: ExpenseCategorySchema.default("Other"),
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format").optional(),
  notes: z.string().trim().max(1000).nullable().transform(emptyStringToNull).optional(),
  receiptMediaId: z.string().uuid().nullable().optional(),
  splitMethod: ExpenseSplitMethodSchema.default("equal"),
  payers: z.array(expensePayerInputSchema).min(1, "At least one payer is required").max(8),
  participants: z
    .array(expenseParticipantInputSchema)
    .min(1, "At least one participant is required")
    .max(8),
});
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;

export const updateExpenseSchema = createExpenseSchema.partial();
export type UpdateExpenseInput = z.infer<typeof updateExpenseSchema>;

export const createSettlementSchema = z
  .object({
    payerId: z.string().uuid(),
    receiverId: z.string().uuid(),
    amountPaise: z
      .number()
      .int("Settlement amount must be in whole paise")
      .positive("Settlement amount must be greater than 0")
      .max(100_000_000_00, "Amount exceeds maximum limit"),
    settlementDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format").optional(),
    notes: z.string().trim().max(500).nullable().transform(emptyStringToNull).optional(),
    proofMediaId: z.string().uuid().nullable().optional(),
  })
  .refine((v) => v.payerId !== v.receiverId, {
    message: "Payer and receiver must be different members",
  });
export type CreateSettlementInput = z.infer<typeof createSettlementSchema>;

export interface ExpensePayer {
  id: string;
  expenseId: string;
  userId: string | null;
  paidPaise: number;
  displayName: string;
  avatarUrl: string | null;
}

export interface ExpenseSplit {
  id: string;
  expenseId: string;
  userId: string | null;
  sharePaise: number;
  percentageBps: number | null;
  displayName: string;
  avatarUrl: string | null;
}

export interface Expense {
  id: string;
  workspaceId: string;
  createdBy: string | null;
  title: string;
  totalPaise: number;
  currency: "INR";
  category: ExpenseCategory;
  splitMethod: ExpenseSplitMethod;
  expenseDate: string;
  notes: string | null;
  receiptMediaId: string | null;
  receiptSignedUrl?: string | null;
  payers: ExpensePayer[];
  splits: ExpenseSplit[];
  createdAt: string;
  updatedAt: string;
}

export interface ExpenseSettlement {
  id: string;
  workspaceId: string;
  payerId: string | null;
  payerName: string;
  receiverId: string | null;
  receiverName: string;
  amountPaise: number;
  settlementDate: string;
  notes: string | null;
  proofMediaId: string | null;
  proofSignedUrl?: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface MemberBalance {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  totalPaidPaise: number;
  totalOwedPaise: number;
  settlementsPaidPaise: number;
  settlementsReceivedPaise: number;
  netBalancePaise: number;
}

export interface SuggestedSettlement {
  fromUserId: string;
  fromName: string;
  toUserId: string;
  toName: string;
  amountPaise: number;
}

export interface ExpenseDashboardSummary {
  workspaceId: string;
  currency: "INR";
  totalGroupPaise: number;
  myPaidPaise: number;
  mySharePaise: number;
  owedToMePaise: number;
  iOwePaise: number;
  netBalancePaise: number;
  memberBalances: MemberBalance[];
  simplifiedDebts: SuggestedSettlement[];
  recentExpenses: Expense[];
  recentSettlements: ExpenseSettlement[];
}

export interface ExpenseAuditEntry {
  id: string;
  workspaceId: string;
  expenseId: string | null;
  settlementId: string | null;
  actorId: string | null;
  action: "expense_created" | "expense_updated" | "expense_deleted" | "settlement_recorded";
  snapshot: Record<string, unknown>;
  createdAt: string;
}

// ============================================================================
// Domain Entities & API Response Types
// ============================================================================

export interface Profile {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Workspace {
  id: string;
  name: string;
  description?: string | null;
  avatarUrl?: string | null;
  theme?: SpaceTheme | string | null;
  status?: "pending_setup" | "active";
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceSummary {
  workspace: Workspace;
  role: "owner" | "partner";
  memberCount: number;
}

export interface WorkspaceMember {
  id: string;
  workspaceId: string;
  userId: string;
  role: "owner" | "partner";
  joinedAt: string;
  profile: Profile;
}

export interface InviteCodeResponse {
  code: string;
  expiresAt: string;
}

export interface TaskAssignee {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface Task {
  id: string;
  workspaceId: string;
  createdBy: string | null;
  title: string;
  description: string | null;
  notes: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  category: string;
  dueDate: string | null;
  dueTime: string | null;
  completedAt: string | null;
  completedBy: string | null;
  recurrence: RecurrenceConfig;
  assignees: TaskAssignee[];
  createdAt: string;
  updatedAt: string;
}

export interface TaskComment {
  id: string;
  taskId: string;
  workspaceId: string;
  authorId: string | null;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface CalendarEvent {
  id: string;
  workspaceId: string;
  createdBy: string | null;
  title: string;
  description: string | null;
  eventDate: string;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  allDay: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Reminder {
  id: string;
  workspaceId: string;
  taskId: string | null;
  createdBy: string | null;
  title: string;
  remindAt: string;
  isTriggered: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationItem {
  id: string;
  workspaceId: string;
  userId: string;
  title: string;
  body: string;
  link: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface ActivityLog {
  id: string;
  workspaceId: string;
  actorId: string | null;
  actorName: string;
  action: ActivityAction;
  entityType: "workspace" | "task" | "event" | "reminder" | "conversation";
  entityId: string | null;
  summary: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ConversationMember {
  id: string;
  conversationId: string;
  userId: string;
  role: ConversationRole;
  joinedAt: string;
  lastReadAt: string;
  displayName: string;
  avatarUrl: string | null;
  email: string;
}

export interface ChatAttachment {
  id: string;
  mediaId: string;
  kind: MediaKind;
  mimeType: string;
  fileName: string;
  fileSizeBytes: number;
  signedUrl?: string | null;
  expiresAt?: string | null;
}

export interface ChatMessageReplyPreview {
  id: string;
  senderId: string | null;
  senderName: string;
  body: string | null;
  deletedAt: string | null;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string | null;
  senderName: string;
  senderAvatarUrl: string | null;
  replyToId: string | null;
  replyTo: ChatMessageReplyPreview | null;
  body: string | null;
  deletedAt: string | null;
  attachments?: ChatAttachment[];
  createdAt: string;
  updatedAt: string;
}

export interface MediaItem {
  id: string;
  workspaceId: string | null;
  conversationId: string | null;
  taskId: string | null;
  uploadedBy: string | null;
  storageBucket: string;
  storagePath: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  kind: MediaKind;
  caption: string | null;
  memoryDate: string;
  isMemory: boolean;
  createdAt: string;
}

export interface UploadIntentResponse {
  intentId: string;
  storagePath: string;
  signedUrl: string;
  token: string;
  expiresAt: string;
  uploadLeaseUntil: string;
}

export interface SignedMediaUrl {
  mediaId: string;
  signedUrl: string;
  expiresAt: string;
}

export interface MemoryMediaItem {
  id: string;
  memoryId: string;
  mediaId: string;
  sortOrder: number;
  media: MediaItem;
  signedUrl?: string | null;
}

export interface Memory {
  id: string;
  workspaceId: string;
  createdBy: string | null;
  title: string;
  description: string | null;
  memoryDate: string;
  coverMediaId: string | null;
  coverSignedUrl?: string | null;
  items: MemoryMediaItem[];
  createdAt: string;
  updatedAt: string;
}

export interface CleanupDrainResult {
  sweptIntents: number;
  claimedCount: number;
  deletedCount: number;
  failedCount: number;
}

export interface MessageReadState {
  id: string;
  conversationId: string;
  userId: string;
  lastReadMessageId: string | null;
  readAt: string;
}

export interface Conversation {
  id: string;
  type: ConversationType;
  workspaceId: string | null;
  name: string | null;
  imagePath: string | null;
  createdBy: string | null;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationSummary extends Conversation {
  myRole: ConversationRole;
  myLastReadAt: string;
  unreadCount: number;
  members: ConversationMember[];
  lastMessage: ChatMessage | null;
}

export interface MessagePageResponse {
  messages: ChatMessage[];
  hasMore: boolean;
  nextBefore: string | null;
  readStates: MessageReadState[];
}

export interface WeeklyAnalytics {
  summary: {
    totalTasks: number;
    completedTasks: number;
    pendingTasks: number;
    overdueTasks: number;
    completionRate: number;
  };
  weeklyCompletions: Array<{
    weekLabel: string;
    completed: number;
    created: number;
  }>;
  priorityDistribution: Array<{
    priority: TaskPriority;
    count: number;
  }>;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}
