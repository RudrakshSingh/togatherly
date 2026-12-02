import crypto from "node:crypto";
import type {
  ActivityAction,
  ActivityLog,
  AddConversationMemberInput,
  CalendarEvent,
  ChatAttachment,
  ChatMessage,
  ChatMessageReplyPreview,
  CleanupDrainResult,
  CompleteUploadIntentInput,
  Conversation,
  ConversationMember,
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
  LoginInput,
  MarkConversationReadInput,
  MediaItem,
  MediaKind,
  Memory,
  MemoryMediaItem,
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
  TaskAssignee,
  TaskComment,
  TaskPriority,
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
import { CHAT_LIMITS, MEDIA_LIMITS, WORKSPACE_LIMITS } from "@togetherly/config";
import { ApiError } from "./http.js";
import {
  extensionForMime,
  sanitizeFileName,
  validateKindMimeAndSize,
  verifyMagicBytes,
} from "./media-validation.js";
import type {
  AuthSessionResult,
  TaskQueryFilters,
  TogetherlyStore,
} from "./store.js";

interface StoredInvite {
  id: string;
  workspaceId: string;
  createdBy: string | null;
  codeHash: string;
  expiresAt: string;
  usedAt: string | null;
  usedBy: string | null;
}

interface StoredTaskRecord {
  id: string;
  workspaceId: string;
  createdBy: string | null;
  title: string;
  description: string | null;
  notes: string | null;
  status: "pending" | "completed";
  priority: TaskPriority;
  category: string;
  dueDate: string | null;
  dueTime: string | null;
  completedAt: string | null;
  completedBy: string | null;
  recurrence: Task["recurrence"];
  assigneeIds: string[];
  createdAt: string;
  updatedAt: string;
}

interface StoredConversationMember {
  id: string;
  conversationId: string;
  userId: string;
  role: ConversationRole;
  joinedAt: string;
  lastReadAt: string;
}

interface StoredMessage {
  id: string;
  conversationId: string;
  senderId: string | null;
  replyToId: string | null;
  body: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface StoredUploadIntent {
  id: string;
  userId: string;
  workspaceId: string | null;
  conversationId: string | null;
  taskId: string | null;
  storagePath: string;
  expectedMimeType: string;
  maxSizeBytes: number;
  kind: MediaKind;
  fileName: string;
  status: "pending" | "issuing" | "uploading" | "completing" | "completed" | "cancelled";
  issuingStartedAt: string | null;
  signedUrlIssuedAt: string | null;
  signedUrlExpiresAt: string | null;
  uploadLeaseUntil: string | null;
  claimedUntil: string | null;
  claimToken: string | null;
  expiresAt: string;
  completedAt: string | null;
  createdAt: string;
}

interface StoredMemoryRecord {
  id: string;
  workspaceId: string;
  createdBy: string | null;
  title: string;
  description: string | null;
  memoryDate: string;
  coverMediaId: string | null;
  createdAt: string;
  updatedAt: string;
}

interface StoredCleanupItem {
  id: string;
  storageBucket: string;
  storagePath: string;
  attempts: number;
  lastError: string | null;
  claimedUntil: string | null;
  nextRetryAt: string;
  createdAt: string;
}

export class MemoryStore implements TogetherlyStore {
  private readonly users = new Map<
    string,
    {
      profile: Profile;
      passwordHash: string;
      privacyPrefs?: { allowGroupInvites?: boolean; showReadReceipts?: boolean };
    }
  >();
  private readonly sessions = new Map<string, string>();
  private readonly workspaces = new Map<string, Workspace>();
  private readonly members: WorkspaceMember[] = [];
  private readonly invites = new Map<string, StoredInvite>();
  private readonly tasks = new Map<string, StoredTaskRecord>();
  private readonly comments: TaskComment[] = [];
  private readonly events = new Map<string, CalendarEvent>();
  private readonly reminders = new Map<string, Reminder>();
  private readonly notifications = new Map<string, NotificationItem>();
  private readonly activities: ActivityLog[] = [];
  private readonly conversations = new Map<string, Conversation>();
  private readonly conversationMembers: StoredConversationMember[] = [];
  private readonly messages = new Map<string, StoredMessage>();
  private readonly messageReadStates = new Map<string, MessageReadState>();
  private readonly usedStoragePaths = new Set<string>();
  private readonly storageObjects = new Map<string, { bytes: Uint8Array; size: number }>();
  private readonly uploadIntents = new Map<string, StoredUploadIntent>();
  private readonly mediaItems = new Map<string, MediaItem>();
  private readonly messageAttachments: Array<{
    id: string;
    messageId: string;
    mediaId: string;
    createdAt: string;
  }> = [];
  private readonly memories = new Map<string, StoredMemoryRecord>();
  private readonly memoryMedia: Array<{
    id: string;
    memoryId: string;
    mediaId: string;
    sortOrder: number;
  }> = [];
  private readonly cleanupQueue = new Map<string, StoredCleanupItem>();
  private failSignedUrlForTest = false;
  private failStorageRemovePathsForTest = new Set<string>();
  private lastChatTsMs = 0;

  private hashPw(pw: string): string {
    return crypto.createHash("sha256").update(pw).digest("hex");
  }

  private nowIso(): string {
    return new Date().toISOString();
  }

  private nextChatIso(): string {
    const now = Date.now();
    this.lastChatTsMs = now > this.lastChatTsMs ? now : this.lastChatTsMs + 1;
    return new Date(this.lastChatTsMs).toISOString();
  }

  private todayIsoDate(): string {
    return new Date().toISOString().slice(0, 10);
  }

  private hydrateTask(rec: StoredTaskRecord): Task {
    const assignees: TaskAssignee[] = rec.assigneeIds
      .map((uid) => this.users.get(uid)?.profile)
      .filter((p): p is Profile => Boolean(p))
      .map((p) => ({
        userId: p.id,
        displayName: p.displayName,
        avatarUrl: p.avatarUrl,
      }));

    return {
      id: rec.id,
      workspaceId: rec.workspaceId,
      createdBy: rec.createdBy,
      title: rec.title,
      description: rec.description,
      notes: rec.notes,
      status: rec.status,
      priority: rec.priority,
      category: rec.category,
      dueDate: rec.dueDate,
      dueTime: rec.dueTime,
      completedAt: rec.completedAt,
      completedBy: rec.completedBy,
      recurrence: rec.recurrence,
      assignees,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
    };
  }

  async register(
    input: RegisterInput
  ): Promise<{ confirmationRequired: false } & AuthSessionResult> {
    const existing = Array.from(this.users.values()).find(
      (u) => u.profile.email.toLowerCase() === input.email.toLowerCase()
    );
    if (existing) {
      throw new ApiError(409, "REGISTER_FAILED", "An account with this email already exists");
    }

    const id = crypto.randomUUID();
    const now = this.nowIso();
    const profile: Profile = {
      id,
      email: input.email.toLowerCase(),
      displayName: input.displayName,
      avatarUrl: null,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(id, { profile, passwordHash: this.hashPw(input.password) });
    const accessToken = `mem_${crypto.randomBytes(24).toString("hex")}`;
    this.sessions.set(accessToken, id);

    return {
      confirmationRequired: false,
      user: profile,
      accessToken,
      refreshToken: `ref_${crypto.randomBytes(16).toString("hex")}`,
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    };
  }

  async login(input: LoginInput): Promise<AuthSessionResult> {
    const found = Array.from(this.users.values()).find(
      (u) => u.profile.email.toLowerCase() === input.email.toLowerCase()
    );
    if (!found || found.passwordHash !== this.hashPw(input.password)) {
      throw new ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }

    const accessToken = `mem_${crypto.randomBytes(24).toString("hex")}`;
    this.sessions.set(accessToken, found.profile.id);
    return {
      user: found.profile,
      accessToken,
      refreshToken: `ref_${crypto.randomBytes(16).toString("hex")}`,
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    };
  }

  async logout(accessToken: string): Promise<void> {
    this.sessions.delete(accessToken);
  }

  async authenticateUserId(accessToken: string): Promise<string> {
    const uid = this.sessions.get(accessToken);
    if (!uid || !this.users.has(uid)) {
      throw new ApiError(401, "UNAUTHORIZED", "Invalid or expired session");
    }
    return uid;
  }

  async authenticate(accessToken: string): Promise<Profile> {
    const uid = await this.authenticateUserId(accessToken);
    return this.users.get(uid)!.profile;
  }

  private readonly deletingUsers = new Set<string>();

  async deleteAccount(
    userId: string,
    _accessToken: string | null,
    input: DeleteAccountInput
  ): Promise<DeleteAccountResult> {
    if (this.deletingUsers.has(userId)) {
      throw new ApiError(
        409,
        "ACCOUNT_DELETION_IN_PROGRESS",
        "Account deletion is already in progress"
      );
    }

    this.deletingUsers.add(userId);
    try {
      const user = this.users.get(userId);
      if (!user) {
        throw new ApiError(401, "UNAUTHORIZED", "Account not found");
      }

      if (user.passwordHash !== this.hashPw(input.password)) {
        throw new ApiError(401, "INVALID_PASSWORD", "Current password is incorrect");
      }

      // 0. Enqueue user avatar & uncompleted upload intents
      if (user.profile.avatarUrl?.startsWith(`avatars/${userId}/`)) {
        this.enqueueCleanupPath(user.profile.avatarUrl);
      }
      for (const [intentId, intent] of Array.from(this.uploadIntents.entries())) {
        if (intent.userId === userId) {
          if (intent.completedAt === null) {
            this.enqueueCleanupPath(intent.storagePath);
          }
          this.uploadIntents.delete(intentId);
        }
      }

      // 1. Workspace continuity
      const userWsIds = Array.from(
        new Set(this.members.filter((m) => m.userId === userId).map((m) => m.workspaceId))
      );
      for (const wsId of userWsIds) {
        const selfMemIdx = this.members.findIndex(
          (m) => m.workspaceId === wsId && m.userId === userId
        );
        const selfRole = selfMemIdx >= 0 ? this.members[selfMemIdx]!.role : "member";
        if (selfMemIdx >= 0) {
          this.members.splice(selfMemIdx, 1);
        }

        const partner = this.members
          .filter((m) => m.workspaceId === wsId && m.userId !== userId)
          .sort((a, b) => {
            const roleDiff = (b.role === "owner" ? 1 : 0) - (a.role === "owner" ? 1 : 0);
            if (roleDiff !== 0) return roleDiff;
            const joinedDiff = a.joinedAt.localeCompare(b.joinedAt);
            if (joinedDiff !== 0) return joinedDiff;
            return a.userId.localeCompare(b.userId);
          })[0];
        const ws = this.workspaces.get(wsId);
        if (partner && ws) {
          if (selfRole === "owner") {
            partner.role = "owner";
          }
          if (ws.createdBy === userId) {
            ws.createdBy = partner.userId;
          }
          const remainingCount = this.members.filter((m) => m.workspaceId === wsId).length;
          if (ws.status === "active" && remainingCount < 2) {
            ws.status = "pending_setup";
          }
        } else {
          // Sole member -> delete workspace and all workspace-scoped data
          this.workspaces.delete(wsId);
          for (const [k, inv] of Array.from(this.invites.entries())) {
            if (inv.workspaceId === wsId) this.invites.delete(k);
          }
          for (const [tid, t] of Array.from(this.tasks.entries())) {
            if (t.workspaceId === wsId) this.tasks.delete(tid);
          }
          for (let i = this.comments.length - 1; i >= 0; i--) {
            if (this.comments[i]!.workspaceId === wsId) this.comments.splice(i, 1);
          }
          for (const [eid, ev] of Array.from(this.events.entries())) {
            if (ev.workspaceId === wsId) this.events.delete(eid);
          }
          for (const [rid, rem] of Array.from(this.reminders.entries())) {
            if (rem.workspaceId === wsId) this.reminders.delete(rid);
          }
          for (let i = this.activities.length - 1; i >= 0; i--) {
            if (this.activities[i]!.workspaceId === wsId) this.activities.splice(i, 1);
          }
          for (const [memId, mem] of Array.from(this.memories.entries())) {
            if (mem.workspaceId === wsId) {
              this.memories.delete(memId);
              for (let i = this.memoryMedia.length - 1; i >= 0; i--) {
                if (this.memoryMedia[i]!.memoryId === memId) this.memoryMedia.splice(i, 1);
              }
            }
          }
          for (const [mid, mi] of Array.from(this.mediaItems.entries())) {
            if (mi.workspaceId === wsId) {
              this.enqueueCleanupPath(mi.storagePath);
              this.mediaItems.delete(mid);
            }
          }
        }
      }

      // 2. Conversations & messages
      const userConvIds = Array.from(
        new Set(
          this.conversationMembers
            .filter((cm) => cm.userId === userId)
            .map((cm) => cm.conversationId)
        )
      );
      for (const convId of userConvIds) {
        const conv = this.conversations.get(convId);
        for (let i = this.conversationMembers.length - 1; i >= 0; i--) {
          if (
            this.conversationMembers[i]!.conversationId === convId &&
            this.conversationMembers[i]!.userId === userId
          ) {
            this.conversationMembers.splice(i, 1);
          }
        }
        for (const [k, rs] of Array.from(this.messageReadStates.entries())) {
          if (rs.conversationId === convId && rs.userId === userId) {
            this.messageReadStates.delete(k);
          }
        }

        const remainingMembers = this.conversationMembers.filter(
          (cm) => cm.conversationId === convId
        );
        if (!conv || conv.type === "direct" || remainingMembers.length === 0) {
          this.conversations.delete(convId);
          const candidateMediaIds: string[] = [];
          for (const [msgId, msg] of Array.from(this.messages.entries())) {
            if (msg.conversationId === convId) {
              for (let i = this.messageAttachments.length - 1; i >= 0; i--) {
                if (this.messageAttachments[i]!.messageId === msgId) {
                  candidateMediaIds.push(this.messageAttachments[i]!.mediaId);
                  this.messageAttachments.splice(i, 1);
                }
              }
              this.messages.delete(msgId);
            }
          }
          for (const mediaId of Array.from(new Set(candidateMediaIds))) {
            this.deleteMediaIfUnreferencedInternal(mediaId);
          }
        } else if (!remainingMembers.some((cm) => cm.role === "admin")) {
          remainingMembers[0]!.role = "admin";
        }
      }

      // 3. Anonymize surviving shared attributions
      for (const t of this.tasks.values()) {
        if (t.createdBy === userId) t.createdBy = null;
        if (t.completedBy === userId) t.completedBy = null;
        t.assigneeIds = t.assigneeIds.filter((id) => id !== userId);
      }
      for (const tc of this.comments) {
        if (tc.authorId === userId) tc.authorId = null;
      }
      for (const ev of this.events.values()) {
        if (ev.createdBy === userId) ev.createdBy = null;
      }
      for (const rem of this.reminders.values()) {
        if (rem.createdBy === userId) rem.createdBy = null;
      }
      for (const act of this.activities) {
        if (act.actorId === userId) act.actorId = null;
      }
      for (const msg of this.messages.values()) {
        if (msg.senderId === userId) msg.senderId = null;
      }
      for (const mem of this.memories.values()) {
        if (mem.createdBy === userId) mem.createdBy = null;
      }
      for (const mi of this.mediaItems.values()) {
        if (mi.uploadedBy === userId) mi.uploadedBy = null;
      }

      // 4. Delete user notifications, sessions, and profile
      for (const [nid, n] of Array.from(this.notifications.entries())) {
        if (n.userId === userId) this.notifications.delete(nid);
      }
      for (const [tok, uid] of Array.from(this.sessions.entries())) {
        if (uid === userId) this.sessions.delete(tok);
      }
      this.users.delete(userId);

      let cleanup: CleanupDrainResult = {
        sweptIntents: 0,
        claimedCount: 0,
        deletedCount: 0,
        failedCount: 0,
      };
      try {
        cleanup = await this.drainStorageCleanup(MEDIA_LIMITS.CLEANUP_BATCH_LIMIT);
      } catch {
        cleanup = { sweptIntents: 0, claimedCount: 0, deletedCount: 0, failedCount: 1 };
      }

      return { deleted: true, cleanup };
    } finally {
      this.deletingUsers.delete(userId);
    }
  }

  async updateProfile(userId: string, input: UpdateProfileInput): Promise<Profile> {
    const user = this.users.get(userId);
    if (!user) throw new ApiError(404, "PROFILE_NOT_FOUND", "Profile not found");

    const updated: Profile = {
      ...user.profile,
      ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
      ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
      updatedAt: this.nowIso(),
    };
    user.profile = updated;
    return updated;
  }

  async listUserWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
    const myMemberships = this.members.filter((m) => m.userId === userId);
    return myMemberships
      .map((m) => {
        const ws = this.workspaces.get(m.workspaceId);
        if (!ws) return null;
        const memberCount = this.members.filter((x) => x.workspaceId === ws.id).length;
        return {
          workspace: ws,
          role: m.role,
          memberCount,
        } satisfies WorkspaceSummary;
      })
      .filter((s): s is WorkspaceSummary => s !== null);
  }

  async createWorkspace(
    userId: string,
    input: string | CreateWorkspaceInput
  ): Promise<Workspace> {
    const normalized: CreateWorkspaceInput =
      typeof input === "string" ? { name: input } : input;

    const user = this.users.get(userId);
    if (!user) throw new ApiError(404, "PROFILE_NOT_FOUND", "Profile not found");

    const now = this.nowIso();
    const ws: Workspace = {
      id: crypto.randomUUID(),
      name: normalized.name.trim(),
      ...(normalized.description !== undefined ? { description: normalized.description } : {}),
      ...(normalized.avatarUrl !== undefined ? { avatarUrl: normalized.avatarUrl } : {}),
      theme: normalized.theme ?? "blush",
      status: "pending_setup",
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    };
    this.workspaces.set(ws.id, ws);
    this.members.push({
      id: crypto.randomUUID(),
      workspaceId: ws.id,
      userId,
      role: "owner",
      joinedAt: now,
      profile: user.profile,
    });

    await this.logActivity({
      workspaceId: ws.id,
      actorId: userId,
      action: "workspace_created",
      entityType: "workspace",
      entityId: ws.id,
      summary: `Created space "${ws.name}"`,
    });

    return ws;
  }

  async getCurrentWorkspaceId(userId: string): Promise<string | null> {
    const membership = this.members.find((m) => m.userId === userId);
    return membership ? membership.workspaceId : null;
  }

  async getWorkspaceById(
    userId: string,
    workspaceId: string
  ): Promise<{ workspace: Workspace; members: WorkspaceMember[] }> {
    const membership = await this.getWorkspaceMembership(userId, workspaceId);
    if (!membership) {
      throw new ApiError(403, "FORBIDDEN", "You are not a member of this space");
    }
    const workspace = this.workspaces.get(workspaceId);
    if (!workspace) {
      throw new ApiError(404, "WORKSPACE_NOT_FOUND", "Space not found");
    }
    return {
      workspace,
      members: await this.getWorkspaceMembers(workspaceId),
    };
  }

  async getCurrentWorkspace(
    userId: string
  ): Promise<{ workspace: Workspace; members: WorkspaceMember[] } | null> {
    const wsId = await this.getCurrentWorkspaceId(userId);
    if (!wsId) return null;
    return this.getWorkspaceById(userId, wsId);
  }

  async updateWorkspace(
    workspaceId: string,
    userId: string,
    input: UpdateWorkspaceInput
  ): Promise<Workspace> {
    const membership = await this.getWorkspaceMembership(userId, workspaceId);
    if (!membership) throw new ApiError(403, "FORBIDDEN", "You are not a member of this space");
    if (membership.role !== "owner") {
      throw new ApiError(403, "FORBIDDEN", "Only a space owner can update space settings");
    }
    const ws = this.workspaces.get(workspaceId);
    if (!ws) throw new ApiError(404, "WORKSPACE_NOT_FOUND", "Space not found");

    if (input.name !== undefined) ws.name = input.name.trim();
    if (input.description !== undefined) ws.description = input.description ?? null;
    if (input.avatarUrl !== undefined) ws.avatarUrl = input.avatarUrl ?? null;
    if (input.theme !== undefined) ws.theme = input.theme;
    ws.updatedAt = this.nowIso();
    return ws;
  }

  async deleteWorkspace(workspaceId: string, userId: string): Promise<void> {
    const membership = await this.getWorkspaceMembership(userId, workspaceId);
    if (!membership) throw new ApiError(403, "FORBIDDEN", "You are not a member of this space");
    if (membership.role !== "owner") {
      throw new ApiError(403, "FORBIDDEN", "Only a space owner can delete this space");
    }

    this.workspaces.delete(workspaceId);
    for (let i = this.members.length - 1; i >= 0; i--) {
      if (this.members[i]!.workspaceId === workspaceId) this.members.splice(i, 1);
    }
    for (const [k, inv] of Array.from(this.invites.entries())) {
      if (inv.workspaceId === workspaceId) this.invites.delete(k);
    }
    for (const [tid, t] of Array.from(this.tasks.entries())) {
      if (t.workspaceId === workspaceId) this.tasks.delete(tid);
    }
    for (let i = this.comments.length - 1; i >= 0; i--) {
      if (this.comments[i]!.workspaceId === workspaceId) this.comments.splice(i, 1);
    }
    for (const [eid, ev] of Array.from(this.events.entries())) {
      if (ev.workspaceId === workspaceId) this.events.delete(eid);
    }
    for (const [rid, rem] of Array.from(this.reminders.entries())) {
      if (rem.workspaceId === workspaceId) this.reminders.delete(rid);
    }
    for (const [nid, n] of Array.from(this.notifications.entries())) {
      if (n.workspaceId === workspaceId) this.notifications.delete(nid);
    }
    for (let i = this.activities.length - 1; i >= 0; i--) {
      if (this.activities[i]!.workspaceId === workspaceId) this.activities.splice(i, 1);
    }
    for (const [memId, mem] of Array.from(this.memories.entries())) {
      if (mem.workspaceId === workspaceId) {
        this.memories.delete(memId);
        for (let i = this.memoryMedia.length - 1; i >= 0; i--) {
          if (this.memoryMedia[i]!.memoryId === memId) this.memoryMedia.splice(i, 1);
        }
      }
    }
    for (const [cid, conv] of Array.from(this.conversations.entries())) {
      if (conv.workspaceId === workspaceId) {
        this.conversations.delete(cid);
        for (let i = this.conversationMembers.length - 1; i >= 0; i--) {
          if (this.conversationMembers[i]!.conversationId === cid) {
            this.conversationMembers.splice(i, 1);
          }
        }
        for (const [mid, msg] of Array.from(this.messages.entries())) {
          if (msg.conversationId === cid) {
            for (let i = this.messageAttachments.length - 1; i >= 0; i--) {
              if (this.messageAttachments[i]!.messageId === mid) {
                this.messageAttachments.splice(i, 1);
              }
            }
            this.messages.delete(mid);
          }
        }
      }
    }
    for (const [mid, mi] of Array.from(this.mediaItems.entries())) {
      if (mi.workspaceId === workspaceId) {
        this.enqueueCleanupPath(mi.storagePath);
        this.mediaItems.delete(mid);
      }
    }
    for (const [iid, intent] of Array.from(this.uploadIntents.entries())) {
      if (intent.workspaceId === workspaceId) {
        if (intent.completedAt === null) {
          this.enqueueCleanupPath(intent.storagePath);
        }
        this.uploadIntents.delete(iid);
      }
    }
    void this.drainStorageCleanup(MEDIA_LIMITS.CLEANUP_BATCH_LIMIT).catch(() => undefined);
  }

  async leaveWorkspace(workspaceId: string, userId: string): Promise<void> {
    const wsMembers = this.members.filter((m) => m.workspaceId === workspaceId);
    const self = wsMembers.find((m) => m.userId === userId);
    if (!self) throw new ApiError(403, "FORBIDDEN", "You are not a member of this space");

    const remaining = wsMembers.filter((m) => m.userId !== userId);
    if (remaining.length === 0) {
      throw new ApiError(
        409,
        "LAST_MEMBER_CANNOT_LEAVE",
        "You are the last member. Delete the space instead of leaving."
      );
    }

    const otherOwners = remaining.filter((m) => m.role === "owner");
    if (self.role === "owner" && otherOwners.length === 0) {
      throw new ApiError(
        409,
        "OWNER_TRANSFER_REQUIRED",
        "Transfer ownership to another member before leaving this space"
      );
    }

    const idx = this.members.findIndex((m) => m.workspaceId === workspaceId && m.userId === userId);
    if (idx >= 0) this.members.splice(idx, 1);

    const ws = this.workspaces.get(workspaceId);
    if (ws && ws.status === "active" && remaining.length < 2) {
      ws.status = "pending_setup";
    }

    for (let i = this.conversationMembers.length - 1; i >= 0; i--) {
      const cm = this.conversationMembers[i]!;
      const conv = this.conversations.get(cm.conversationId);
      if (conv?.workspaceId === workspaceId && cm.userId === userId) {
        this.conversationMembers.splice(i, 1);
      }
    }
  }

  async removeWorkspaceMember(
    workspaceId: string,
    actorId: string,
    targetUserId: string
  ): Promise<void> {
    if (actorId === targetUserId) {
      throw new ApiError(400, "INVALID_OPERATION", "Use leave space to remove yourself");
    }
    const wsMembers = this.members.filter((m) => m.workspaceId === workspaceId);
    const actor = wsMembers.find((m) => m.userId === actorId);
    if (!actor || actor.role !== "owner") {
      throw new ApiError(403, "FORBIDDEN", "Only a space owner can remove members");
    }
    const target = wsMembers.find((m) => m.userId === targetUserId);
    if (!target) throw new ApiError(404, "MEMBER_NOT_FOUND", "Member not found in this space");
    if (target.role === "owner") {
      throw new ApiError(403, "FORBIDDEN", "Cannot remove another space owner");
    }

    const idx = this.members.findIndex(
      (m) => m.workspaceId === workspaceId && m.userId === targetUserId
    );
    if (idx >= 0) this.members.splice(idx, 1);

    const remainingCount = this.members.filter((m) => m.workspaceId === workspaceId).length;
    const ws = this.workspaces.get(workspaceId);
    if (ws && ws.status === "active" && remainingCount < 2) {
      ws.status = "pending_setup";
    }

    for (let i = this.conversationMembers.length - 1; i >= 0; i--) {
      const cm = this.conversationMembers[i]!;
      const conv = this.conversations.get(cm.conversationId);
      if (conv?.workspaceId === workspaceId && cm.userId === targetUserId) {
        this.conversationMembers.splice(i, 1);
      }
    }
  }

  async transferWorkspaceOwnership(
    workspaceId: string,
    actorId: string,
    targetUserId: string
  ): Promise<WorkspaceMember[]> {
    if (actorId === targetUserId) {
      throw new ApiError(400, "INVALID_OPERATION", "You are already the owner");
    }
    const wsMembers = this.members.filter((m) => m.workspaceId === workspaceId);
    const actor = wsMembers.find((m) => m.userId === actorId);
    if (!actor || actor.role !== "owner") {
      throw new ApiError(403, "FORBIDDEN", "Only a space owner can transfer ownership");
    }
    const target = wsMembers.find((m) => m.userId === targetUserId);
    if (!target) {
      throw new ApiError(404, "MEMBER_NOT_FOUND", "Target user is not a member of this space");
    }

    target.role = "owner";
    actor.role = "partner";
    return this.getWorkspaceMembers(workspaceId);
  }

  async getWorkspaceMembership(userId: string, workspaceId: string): Promise<WorkspaceMember | null> {
    const found = this.members.find((m) => m.workspaceId === workspaceId && m.userId === userId);
    if (!found) return null;
    const latestProfile = this.users.get(found.userId)?.profile ?? found.profile;
    return { ...found, profile: latestProfile };
  }

  async getWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    return this.members
      .filter((m) => m.workspaceId === workspaceId)
      .map((m) => ({
        ...m,
        profile: this.users.get(m.userId)?.profile ?? m.profile,
      }));
  }

  async createInviteCode(
    workspaceId: string,
    userId: string,
    codeHash: string,
    expiresAt: string
  ): Promise<void> {
    const wsMembers = this.members.filter((m) => m.workspaceId === workspaceId);
    if (wsMembers.length >= WORKSPACE_LIMITS.MAX_MEMBERS) {
      throw new ApiError(
        409,
        "WORKSPACE_FULL",
        `Space already has the maximum of ${WORKSPACE_LIMITS.MAX_MEMBERS} members`
      );
    }

    for (const inv of this.invites.values()) {
      if (inv.workspaceId === workspaceId && inv.usedAt === null) {
        inv.usedAt = this.nowIso();
        inv.usedBy = userId;
      }
    }

    this.invites.set(codeHash, {
      id: crypto.randomUUID(),
      workspaceId,
      createdBy: userId,
      codeHash,
      expiresAt,
      usedAt: null,
      usedBy: null,
    });
  }

  async redeemInviteCode(codeHash: string, userId: string): Promise<Workspace> {
    const invite = this.invites.get(codeHash);
    if (!invite) {
      throw new ApiError(400, "INVALID_INVITE_CODE", "Invalid invitation code");
    }
    if (invite.usedAt !== null) {
      throw new ApiError(409, "INVITE_USED", "Invitation code has already been used");
    }
    if (Date.parse(invite.expiresAt) <= Date.now()) {
      throw new ApiError(410, "INVITE_EXPIRED", "Invitation code has expired");
    }

    const ws = this.workspaces.get(invite.workspaceId);
    if (!ws) throw new ApiError(404, "WORKSPACE_NOT_FOUND", "Space not found");

    const wsMembers = this.members.filter((m) => m.workspaceId === ws.id);
    if (wsMembers.some((m) => m.userId === userId)) {
      throw new ApiError(409, "ALREADY_MEMBER", "You are already a member of this space");
    }
    if (wsMembers.length >= WORKSPACE_LIMITS.MAX_MEMBERS) {
      throw new ApiError(
        409,
        "WORKSPACE_FULL",
        `Space already has the maximum of ${WORKSPACE_LIMITS.MAX_MEMBERS} members`
      );
    }

    const user = this.users.get(userId);
    if (!user) throw new ApiError(404, "PROFILE_NOT_FOUND", "Profile not found");

    invite.usedAt = this.nowIso();
    invite.usedBy = userId;

    this.members.push({
      id: crypto.randomUUID(),
      workspaceId: ws.id,
      userId,
      role: "partner",
      joinedAt: this.nowIso(),
      profile: user.profile,
    });

    if (ws.status === "pending_setup" && wsMembers.length + 1 >= 2) {
      ws.status = "active";
    }

    await this.logActivity({
      workspaceId: ws.id,
      actorId: userId,
      action: "member_joined",
      entityType: "workspace",
      entityId: ws.id,
      summary: `${user.profile.displayName} joined the workspace`,
    });

    const owner = wsMembers[0];
    if (owner) {
      const nid = crypto.randomUUID();
      this.notifications.set(nid, {
        id: nid,
        workspaceId: ws.id,
        userId: owner.userId,
        title: "Your partner joined Togetherly",
        body: `${user.profile.displayName} joined "${ws.name}".`,
        link: "/together",
        isRead: false,
        createdAt: this.nowIso(),
      });
    }

    return ws;
  }

  private assertAssigneesBelongToWorkspace(workspaceId: string, assigneeIds: string[]): string[] {
    const unique = Array.from(new Set(assigneeIds));
    const memberIds = new Set(
      this.members.filter((m) => m.workspaceId === workspaceId).map((m) => m.userId)
    );
    for (const id of unique) {
      if (!memberIds.has(id)) {
        throw new ApiError(400, "INVALID_ASSIGNEE", "All assignees must belong to the workspace");
      }
    }
    return unique;
  }

  async listTasks(workspaceId: string, filters: TaskQueryFilters): Promise<PaginatedResponse<Task>> {
    let items = Array.from(this.tasks.values())
      .filter((t) => t.workspaceId === workspaceId)
      .map((t) => this.hydrateTask(t));

    const today = this.todayIsoDate();

    if (filters.status) items = items.filter((t) => t.status === filters.status);
    if (filters.priority) items = items.filter((t) => t.priority === filters.priority);
    if (filters.category) {
      items = items.filter((t) => t.category.toLowerCase() === filters.category!.toLowerCase());
    }
    if (filters.assigneeId) {
      items = items.filter((t) => t.assignees.some((a) => a.userId === filters.assigneeId));
    }
    if (filters.dueFilter && filters.dueFilter !== "all") {
      if (filters.dueFilter === "today") items = items.filter((t) => t.dueDate === today);
      if (filters.dueFilter === "upcoming") {
        items = items.filter((t) => t.status === "pending" && t.dueDate !== null && t.dueDate > today);
      }
      if (filters.dueFilter === "overdue") {
        items = items.filter((t) => t.status === "pending" && t.dueDate !== null && t.dueDate < today);
      }
    }
    if (filters.search) {
      const q = filters.search.toLowerCase();
      items = items.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          (t.description?.toLowerCase().includes(q) ?? false) ||
          (t.notes?.toLowerCase().includes(q) ?? false)
      );
    }

    const weight: Record<TaskPriority, number> = { high: 3, medium: 2, low: 1 };
    const dir = filters.sortOrder === "desc" ? -1 : 1;
    items.sort((a, b) => {
      if (filters.sortBy === "priority") return (weight[a.priority] - weight[b.priority]) * dir;
      if (filters.sortBy === "due_date") {
        if (!a.dueDate && !b.dueDate) return 0;
        if (!a.dueDate) return 1;
        if (!b.dueDate) return -1;
        return a.dueDate.localeCompare(b.dueDate) * dir;
      }
      return a.createdAt.localeCompare(b.createdAt) * dir;
    });

    const total = items.length;
    const offset = (filters.page - 1) * filters.limit;
    return {
      data: items.slice(offset, offset + filters.limit),
      pagination: {
        page: filters.page,
        limit: filters.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / filters.limit)),
      },
    };
  }

  async getTaskById(
    workspaceId: string,
    taskId: string
  ): Promise<{ task: Task; comments: TaskComment[] } | null> {
    const rec = this.tasks.get(taskId);
    if (!rec || rec.workspaceId !== workspaceId) return null;
    return {
      task: this.hydrateTask(rec),
      comments: this.comments
        .filter((c) => c.taskId === taskId && c.workspaceId === workspaceId)
        .map((c) => ({
          ...c,
          authorName: c.authorId
            ? (this.users.get(c.authorId)?.profile.displayName ?? "Former member")
            : "Former member",
        })),
    };
  }

  async createTask(workspaceId: string, userId: string, input: CreateTaskInput): Promise<Task> {
    const assigneeIds = this.assertAssigneesBelongToWorkspace(workspaceId, input.assigneeIds ?? []);
    const now = this.nowIso();
    const id = crypto.randomUUID();

    const rec: StoredTaskRecord = {
      id,
      workspaceId,
      createdBy: userId,
      title: input.title,
      description: input.description ?? null,
      notes: input.notes ?? null,
      status: "pending",
      priority: input.priority ?? "medium",
      category: input.category ?? "Home",
      dueDate: input.dueDate ?? null,
      dueTime: input.dueTime ?? null,
      completedAt: null,
      completedBy: null,
      recurrence: input.recurrence ?? null,
      assigneeIds,
      createdAt: now,
      updatedAt: now,
    };
    this.tasks.set(id, rec);

    await this.logActivity({
      workspaceId,
      actorId: userId,
      action: "task_created",
      entityType: "task",
      entityId: id,
      summary: `Created task "${rec.title}"`,
    });

    return this.hydrateTask(rec);
  }

  async updateTask(
    workspaceId: string,
    userId: string,
    taskId: string,
    input: UpdateTaskInput
  ): Promise<Task> {
    const rec = this.tasks.get(taskId);
    if (!rec || rec.workspaceId !== workspaceId) {
      throw new ApiError(404, "TASK_NOT_FOUND", "Task not found");
    }

    if (input.assigneeIds !== undefined) {
      rec.assigneeIds = this.assertAssigneesBelongToWorkspace(workspaceId, input.assigneeIds);
    }
    if (input.title !== undefined) rec.title = input.title;
    if (input.description !== undefined) rec.description = input.description;
    if (input.notes !== undefined) rec.notes = input.notes;
    if (input.priority !== undefined) rec.priority = input.priority;
    if (input.category !== undefined) rec.category = input.category;
    if (input.dueDate !== undefined) rec.dueDate = input.dueDate;
    if (input.dueTime !== undefined) rec.dueTime = input.dueTime;
    if (input.recurrence !== undefined) rec.recurrence = input.recurrence;
    if (input.status !== undefined) {
      rec.status = input.status;
      rec.completedAt = input.status === "completed" ? this.nowIso() : null;
      rec.completedBy = input.status === "completed" ? userId : null;
    }
    rec.updatedAt = this.nowIso();

    await this.logActivity({
      workspaceId,
      actorId: userId,
      action: "task_edited",
      entityType: "task",
      entityId: taskId,
      summary: `Updated task "${rec.title}"`,
    });

    return this.hydrateTask(rec);
  }

  async deleteTask(workspaceId: string, userId: string, taskId: string): Promise<void> {
    const rec = this.tasks.get(taskId);
    if (!rec || rec.workspaceId !== workspaceId) {
      throw new ApiError(404, "TASK_NOT_FOUND", "Task not found");
    }
    this.tasks.delete(taskId);
    await this.logActivity({
      workspaceId,
      actorId: userId,
      action: "task_deleted",
      entityType: "task",
      entityId: null,
      summary: `Deleted task "${rec.title}"`,
    });
  }

  async setTaskCompletion(
    workspaceId: string,
    userId: string,
    taskId: string,
    completed: boolean
  ): Promise<Task> {
    const rec = this.tasks.get(taskId);
    if (!rec || rec.workspaceId !== workspaceId) {
      throw new ApiError(404, "TASK_NOT_FOUND", "Task not found");
    }
    rec.status = completed ? "completed" : "pending";
    rec.completedAt = completed ? this.nowIso() : null;
    rec.completedBy = completed ? userId : null;
    rec.updatedAt = this.nowIso();

    await this.logActivity({
      workspaceId,
      actorId: userId,
      action: completed ? "task_completed" : "task_reopened",
      entityType: "task",
      entityId: taskId,
      summary: completed ? `Completed task "${rec.title}"` : `Reopened task "${rec.title}"`,
    });

    return this.hydrateTask(rec);
  }

  async addTaskComment(
    workspaceId: string,
    userId: string,
    taskId: string,
    body: string
  ): Promise<TaskComment> {
    const rec = this.tasks.get(taskId);
    if (!rec || rec.workspaceId !== workspaceId) {
      throw new ApiError(404, "TASK_NOT_FOUND", "Task not found");
    }
    const profile = this.users.get(userId)?.profile;
    const comment: TaskComment = {
      id: crypto.randomUUID(),
      taskId,
      workspaceId,
      authorId: userId,
      authorName: profile?.displayName ?? "Partner",
      body,
      createdAt: this.nowIso(),
    };
    this.comments.push(comment);
    return comment;
  }

  async listCalendarEvents(
    workspaceId: string,
    range?: { from?: string; to?: string }
  ): Promise<{ events: CalendarEvent[]; tasks: Task[] }> {
    let events = Array.from(this.events.values()).filter((e) => e.workspaceId === workspaceId);
    let tasks = Array.from(this.tasks.values())
      .filter((t) => t.workspaceId === workspaceId && t.dueDate !== null)
      .map((t) => this.hydrateTask(t));

    if (range?.from) {
      events = events.filter((e) => e.eventDate >= range.from!);
      tasks = tasks.filter((t) => t.dueDate! >= range.from!);
    }
    if (range?.to) {
      events = events.filter((e) => e.eventDate <= range.to!);
      tasks = tasks.filter((t) => t.dueDate! <= range.to!);
    }

    events.sort((a, b) => a.eventDate.localeCompare(b.eventDate));
    tasks.sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));
    return { events, tasks };
  }

  async createCalendarEvent(
    workspaceId: string,
    userId: string,
    input: CreateCalendarEventInput
  ): Promise<CalendarEvent> {
    const now = this.nowIso();
    const ev: CalendarEvent = {
      id: crypto.randomUUID(),
      workspaceId,
      createdBy: userId,
      title: input.title,
      description: input.description ?? null,
      eventDate: input.eventDate,
      startTime: input.startTime ?? null,
      endTime: input.endTime ?? null,
      location: input.location ?? null,
      allDay: input.allDay ?? false,
      createdAt: now,
      updatedAt: now,
    };
    this.events.set(ev.id, ev);

    await this.logActivity({
      workspaceId,
      actorId: userId,
      action: "event_created",
      entityType: "event",
      entityId: ev.id,
      summary: `Scheduled event "${ev.title}" on ${ev.eventDate}`,
    });

    return ev;
  }

  async updateCalendarEvent(
    workspaceId: string,
    userId: string,
    eventId: string,
    input: UpdateCalendarEventInput
  ): Promise<CalendarEvent> {
    const ev = this.events.get(eventId);
    if (!ev || ev.workspaceId !== workspaceId) {
      throw new ApiError(404, "EVENT_NOT_FOUND", "Calendar event not found");
    }

    Object.assign(ev, {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.eventDate !== undefined ? { eventDate: input.eventDate } : {}),
      ...(input.startTime !== undefined ? { startTime: input.startTime } : {}),
      ...(input.endTime !== undefined ? { endTime: input.endTime } : {}),
      ...(input.location !== undefined ? { location: input.location } : {}),
      ...(input.allDay !== undefined ? { allDay: input.allDay } : {}),
      updatedAt: this.nowIso(),
    });

    await this.logActivity({
      workspaceId,
      actorId: userId,
      action: "event_edited",
      entityType: "event",
      entityId: ev.id,
      summary: `Updated event "${ev.title}"`,
    });

    return ev;
  }

  async deleteCalendarEvent(workspaceId: string, userId: string, eventId: string): Promise<void> {
    const ev = this.events.get(eventId);
    if (!ev || ev.workspaceId !== workspaceId) {
      throw new ApiError(404, "EVENT_NOT_FOUND", "Calendar event not found");
    }
    this.events.delete(eventId);
    await this.logActivity({
      workspaceId,
      actorId: userId,
      action: "event_deleted",
      entityType: "event",
      entityId: null,
      summary: `Removed event "${ev.title}"`,
    });
  }

  async listReminders(workspaceId: string): Promise<Reminder[]> {
    return Array.from(this.reminders.values())
      .filter((r) => r.workspaceId === workspaceId)
      .sort((a, b) => a.remindAt.localeCompare(b.remindAt));
  }

  async createReminder(
    workspaceId: string,
    userId: string,
    input: CreateReminderInput
  ): Promise<Reminder> {
    if (input.taskId) {
      const task = this.tasks.get(input.taskId);
      if (!task || task.workspaceId !== workspaceId) {
        throw new ApiError(404, "TASK_NOT_FOUND", "Referenced task not found in workspace");
      }
    }

    const now = this.nowIso();
    const rem: Reminder = {
      id: crypto.randomUUID(),
      workspaceId,
      taskId: input.taskId ?? null,
      createdBy: userId,
      title: input.title,
      remindAt: input.remindAt,
      isTriggered: false,
      createdAt: now,
      updatedAt: now,
    };
    this.reminders.set(rem.id, rem);

    const wsMembers = this.members.filter((m) => m.workspaceId === workspaceId);
    for (const m of wsMembers) {
      const nid = crypto.randomUUID();
      this.notifications.set(nid, {
        id: nid,
        workspaceId,
        userId: m.userId,
        title: "Reminder scheduled",
        body: rem.title,
        link: "/notifications",
        isRead: false,
        createdAt: now,
      });
    }

    await this.logActivity({
      workspaceId,
      actorId: userId,
      action: "reminder_created",
      entityType: "reminder",
      entityId: rem.id,
      summary: `Set reminder "${rem.title}"`,
    });

    return rem;
  }

  async updateReminder(
    workspaceId: string,
    _userId: string,
    reminderId: string,
    input: UpdateReminderInput
  ): Promise<Reminder> {
    const rem = this.reminders.get(reminderId);
    if (!rem || rem.workspaceId !== workspaceId) {
      throw new ApiError(404, "REMINDER_NOT_FOUND", "Reminder not found");
    }
    if (input.title !== undefined) rem.title = input.title;
    if (input.remindAt !== undefined) rem.remindAt = input.remindAt;
    if (input.isTriggered !== undefined) rem.isTriggered = input.isTriggered;
    rem.updatedAt = this.nowIso();
    return rem;
  }

  async deleteReminder(workspaceId: string, _userId: string, reminderId: string): Promise<void> {
    const rem = this.reminders.get(reminderId);
    if (!rem || rem.workspaceId !== workspaceId) {
      throw new ApiError(404, "REMINDER_NOT_FOUND", "Reminder not found");
    }
    this.reminders.delete(reminderId);
  }

  async listNotifications(
    workspaceId: string,
    userId: string,
    page: number,
    limit: number
  ): Promise<PaginatedResponse<NotificationItem>> {
    const items = Array.from(this.notifications.values())
      .filter((n) => n.workspaceId === workspaceId && n.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const offset = (page - 1) * limit;
    return {
      data: items.slice(offset, offset + limit),
      pagination: {
        page,
        limit,
        total: items.length,
        totalPages: Math.max(1, Math.ceil(items.length / limit)),
      },
    };
  }

  async markNotificationRead(
    workspaceId: string,
    userId: string,
    notificationId: string,
    isRead: boolean
  ): Promise<NotificationItem> {
    const n = this.notifications.get(notificationId);
    if (!n || n.workspaceId !== workspaceId || n.userId !== userId) {
      throw new ApiError(404, "NOTIFICATION_NOT_FOUND", "Notification not found");
    }
    n.isRead = isRead;
    return n;
  }

  async markAllNotificationsRead(
    workspaceId: string,
    userId: string
  ): Promise<{ updatedCount: number }> {
    let updatedCount = 0;
    for (const n of this.notifications.values()) {
      if (n.workspaceId === workspaceId && n.userId === userId && !n.isRead) {
        n.isRead = true;
        updatedCount++;
      }
    }
    return { updatedCount };
  }

  async listActivity(
    workspaceId: string,
    page: number,
    limit: number
  ): Promise<PaginatedResponse<ActivityLog>> {
    const items = this.activities
      .filter((a) => a.workspaceId === workspaceId)
      .map((a) => ({
        ...a,
        actorName: a.actorId
          ? (this.users.get(a.actorId)?.profile.displayName ?? "Former member")
          : "Former member",
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const offset = (page - 1) * limit;
    return {
      data: items.slice(offset, offset + limit),
      pagination: {
        page,
        limit,
        total: items.length,
        totalPages: Math.max(1, Math.ceil(items.length / limit)),
      },
    };
  }

  async logActivity(params: {
    workspaceId: string;
    actorId: string;
    action: ActivityAction;
    entityType: "workspace" | "task" | "event" | "reminder" | "conversation";
    entityId: string | null;
    summary: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    const actorName = this.users.get(params.actorId)?.profile.displayName ?? "Partner";
    this.activities.push({
      id: crypto.randomUUID(),
      workspaceId: params.workspaceId,
      actorId: params.actorId,
      actorName,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      summary: params.summary,
      metadata: params.metadata ?? {},
      createdAt: this.nowIso(),
    });
  }

  async getWeeklyAnalytics(workspaceId: string): Promise<WeeklyAnalytics> {
    const rows = Array.from(this.tasks.values()).filter((t) => t.workspaceId === workspaceId);
    const today = this.todayIsoDate();
    const totalTasks = rows.length;
    const completedTasks = rows.filter((r) => r.status === "completed").length;
    const pendingTasks = rows.filter((r) => r.status === "pending").length;
    const overdueTasks = rows.filter(
      (r) => r.status === "pending" && r.dueDate !== null && r.dueDate < today
    ).length;
    const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

    return {
      summary: { totalTasks, completedTasks, pendingTasks, overdueTasks, completionRate },
      weeklyCompletions: [
        { weekLabel: "Current", completed: completedTasks, created: totalTasks },
      ],
      priorityDistribution: [
        { priority: "high", count: rows.filter((r) => r.priority === "high").length },
        { priority: "medium", count: rows.filter((r) => r.priority === "medium").length },
        { priority: "low", count: rows.filter((r) => r.priority === "low").length },
      ],
    };
  }

  /**
   * Simulates Migration 003 prepare_account_deletion() + ON DELETE SET NULL
   * + personal cascade semantics across ALL workspace memberships for userId.
   */
  async simulateAccountDeletion(
    userId: string,
    options?: {
      password?: string;
      beforeAuthDelete?: () => Promise<void>;
    }
  ): Promise<{
    deletedWorkspaceId: string | null;
    transferredToPartnerId: string | null;
    deletedWorkspaceIds: string[];
    transferredWorkspaces: Array<{ workspaceId: string; partnerId: string }>;
  }> {
    const userRecord = this.users.get(userId);
    if (!userRecord) {
      throw new ApiError(404, "USER_NOT_FOUND", "User not found");
    }

    if (options?.password !== undefined && this.hashPw(options.password) !== userRecord.passwordHash) {
      throw new ApiError(401, "INVALID_CREDENTIALS", "Reauthentication failed");
    }

    // Abort cleanly before mutating auth/workspace records if pre-cleanup (e.g. Storage) fails
    if (options?.beforeAuthDelete) {
      await options.beforeAuthDelete();
    }

    const userMemberships = this.members
      .filter((m) => m.userId === userId)
      .sort((a, b) => a.workspaceId.localeCompare(b.workspaceId));

    const deletedWorkspaceIds: string[] = [];
    const transferredWorkspaces: Array<{ workspaceId: string; partnerId: string }> = [];

    for (const membership of userMemberships) {
      const ws = this.workspaces.get(membership.workspaceId);
      const candidates = this.members
        .filter((m) => m.workspaceId === membership.workspaceId && m.userId !== userId)
        .sort((a, b) => {
          if (a.role !== b.role) return a.role === "owner" ? -1 : 1;
          const timeCmp = a.joinedAt.localeCompare(b.joinedAt);
          return timeCmp !== 0 ? timeCmp : a.userId.localeCompare(b.userId);
        });
      const partner = candidates[0] ?? null;

      if (partner && ws) {
        transferredWorkspaces.push({ workspaceId: ws.id, partnerId: partner.userId });
        if (membership.role === "owner") {
          partner.role = "owner";
        }
        if (ws.createdBy === userId) {
          ws.createdBy = partner.userId;
        }
      } else if (ws) {
        // Sole member: workspace is genuinely empty; delete workspace and scoped records
        deletedWorkspaceIds.push(ws.id);
        this.workspaces.delete(ws.id);
        for (const [id, t] of this.tasks) if (t.workspaceId === ws.id) this.tasks.delete(id);
        for (const [id, e] of this.events) if (e.workspaceId === ws.id) this.events.delete(id);
        for (const [id, r] of this.reminders) if (r.workspaceId === ws.id) this.reminders.delete(id);
        for (const [id, n] of this.notifications) if (n.workspaceId === ws.id) this.notifications.delete(id);
        for (const [id, inv] of this.invites) if (inv.workspaceId === ws.id) this.invites.delete(id);
        for (let i = this.comments.length - 1; i >= 0; i--) {
          if (this.comments[i]!.workspaceId === ws.id) this.comments.splice(i, 1);
        }
        for (let i = this.activities.length - 1; i >= 0; i--) {
          if (this.activities[i]!.workspaceId === ws.id) this.activities.splice(i, 1);
        }
      }
    }

    for (let i = this.members.length - 1; i >= 0; i--) {
      if (this.members[i]!.userId === userId) {
        this.members.splice(i, 1);
      }
    }

    // Personal sessions & notifications cascade
    for (const [tok, uid] of this.sessions) {
      if (uid === userId) this.sessions.delete(tok);
    }
    for (const [id, n] of this.notifications) {
      if (n.userId === userId) this.notifications.delete(id);
    }

    // Shared records survive with creator/author/actor -> null (ON DELETE SET NULL)
    for (const inv of this.invites.values()) {
      if (inv.createdBy === userId) inv.createdBy = null;
      if (inv.usedBy === userId) inv.usedBy = null;
    }
    for (const t of this.tasks.values()) {
      if (t.createdBy === userId) t.createdBy = null;
      if (t.completedBy === userId) t.completedBy = null;
      t.assigneeIds = t.assigneeIds.filter((id) => id !== userId);
    }
    for (const c of this.comments) {
      if (c.authorId === userId) c.authorId = null;
    }
    for (const e of this.events.values()) {
      if (e.createdBy === userId) e.createdBy = null;
    }
    for (const r of this.reminders.values()) {
      if (r.createdBy === userId) r.createdBy = null;
    }
    for (const a of this.activities) {
      if (a.actorId === userId) a.actorId = null;
    }

    // Chat continuity: transfer group admin or delete empty conversations; redact senderId -> null
    const userConvIds = Array.from(
      new Set(this.conversationMembers.filter((m) => m.userId === userId).map((m) => m.conversationId))
    ).sort();

    for (const convId of userConvIds) {
      const conv = this.conversations.get(convId);
      const selfMember = this.conversationMembers.find(
        (m) => m.conversationId === convId && m.userId === userId
      );
      if (!conv || !selfMember) continue;

      const remaining = this.conversationMembers
        .filter((m) => m.conversationId === convId && m.userId !== userId)
        .sort((a, b) => {
          if (a.role !== b.role) return a.role === "admin" ? -1 : 1;
          const timeCmp = a.joinedAt.localeCompare(b.joinedAt);
          return timeCmp !== 0 ? timeCmp : a.userId.localeCompare(b.userId);
        });

      if (remaining.length === 0) {
        this.conversations.delete(convId);
        for (const [mid, msg] of this.messages) {
          if (msg.conversationId === convId) this.messages.delete(mid);
        }
        for (const [rsKey, rs] of this.messageReadStates) {
          if (rs.conversationId === convId) this.messageReadStates.delete(rsKey);
        }
      } else {
        if (selfMember.role === "admin" && !remaining.some((m) => m.role === "admin")) {
          remaining[0]!.role = "admin";
        }
        if (conv.createdBy === userId) conv.createdBy = null;
      }
    }

    for (const conv of this.conversations.values()) {
      if (conv.createdBy === userId) conv.createdBy = null;
      if (conv.workspaceId && deletedWorkspaceIds.includes(conv.workspaceId)) {
        conv.workspaceId = null;
      }
    }
    for (let i = this.conversationMembers.length - 1; i >= 0; i--) {
      if (this.conversationMembers[i]!.userId === userId) {
        this.conversationMembers.splice(i, 1);
      }
    }
    for (const msg of this.messages.values()) {
      if (msg.senderId === userId) msg.senderId = null;
    }
    for (const [rsKey, rs] of this.messageReadStates) {
      if (rs.userId === userId) this.messageReadStates.delete(rsKey);
    }

    this.users.delete(userId);
    return {
      deletedWorkspaceId: deletedWorkspaceIds[0] ?? null,
      transferredToPartnerId: transferredWorkspaces[0]?.partnerId ?? null,
      deletedWorkspaceIds,
      transferredWorkspaces,
    };
  }

  // ==========================================================================
  // Chat & Conversations
  // ==========================================================================

  private readStateKey(conversationId: string, userId: string): string {
    return `${conversationId}:${userId}`;
  }

  private hydrateMessage(msg: StoredMessage): ChatMessage {
    const senderProfile = msg.senderId ? this.users.get(msg.senderId)?.profile ?? null : null;
    const replyTarget = msg.replyToId ? this.messages.get(msg.replyToId) ?? null : null;
    const replySender = replyTarget?.senderId ? this.users.get(replyTarget.senderId)?.profile ?? null : null;

    const replyTo: ChatMessageReplyPreview | null = replyTarget
      ? {
          id: replyTarget.id,
          senderId: replyTarget.senderId,
          senderName: replyTarget.senderId ? (replySender?.displayName ?? "Former member") : "Former member",
          body: replyTarget.deletedAt ? null : replyTarget.body,
          deletedAt: replyTarget.deletedAt,
        }
      : null;

    const attachments: ChatAttachment[] = msg.deletedAt
      ? []
      : this.messageAttachments
          .filter((ma) => ma.messageId === msg.id)
          .map((ma) => {
            const mi = this.mediaItems.get(ma.mediaId);
            if (!mi) return null;
            return {
              id: ma.id,
              mediaId: mi.id,
              kind: mi.kind,
              mimeType: mi.mimeType,
              fileName: mi.fileName,
              fileSizeBytes: mi.fileSizeBytes,
            };
          })
          .filter((a): a is ChatAttachment => a !== null);

    return {
      id: msg.id,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      senderName: msg.senderId ? (senderProfile?.displayName ?? "Former member") : "Former member",
      senderAvatarUrl: msg.senderId ? (senderProfile?.avatarUrl ?? null) : null,
      replyToId: msg.replyToId,
      replyTo,
      body: msg.deletedAt ? null : msg.body,
      deletedAt: msg.deletedAt,
      ...(attachments.length > 0 ? { attachments } : {}),
      createdAt: msg.createdAt,
      updatedAt: msg.updatedAt,
    };
  }

  private computeUnreadCount(conversationId: string, member: StoredConversationMember): number {
    const readState = this.messageReadStates.get(this.readStateKey(conversationId, member.userId));
    const watermark =
      readState && readState.readAt > member.lastReadAt ? readState.readAt : member.lastReadAt;

    let count = 0;
    for (const msg of this.messages.values()) {
      if (
        msg.conversationId === conversationId &&
        msg.deletedAt === null &&
        msg.senderId !== member.userId &&
        msg.createdAt > watermark
      ) {
        count++;
      }
    }
    return count;
  }

  private hydrateConversationSummary(conv: Conversation, viewerMember: StoredConversationMember): ConversationSummary {
    const members: ConversationMember[] = this.conversationMembers
      .filter((m) => m.conversationId === conv.id)
      .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt) || a.userId.localeCompare(b.userId))
      .map((m) => {
        const p = this.users.get(m.userId)?.profile;
        return {
          id: m.id,
          conversationId: m.conversationId,
          userId: m.userId,
          role: m.role,
          joinedAt: m.joinedAt,
          lastReadAt: m.lastReadAt,
          displayName: p?.displayName ?? "Member",
          avatarUrl: p?.avatarUrl ?? null,
          email: p?.email ?? "",
        };
      });

    const convMsgs = Array.from(this.messages.values())
      .filter((m) => m.conversationId === conv.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));

    return {
      ...conv,
      myRole: viewerMember.role,
      myLastReadAt: viewerMember.lastReadAt,
      unreadCount: this.computeUnreadCount(conv.id, viewerMember),
      members,
      lastMessage: convMsgs[0] ? this.hydrateMessage(convMsgs[0]) : null,
    };
  }

  private requireConversationMembership(
    conversationId: string,
    userId: string,
    workspaceId?: string
  ): { conv: Conversation; member: StoredConversationMember } {
    const conv = this.conversations.get(conversationId);
    if (!conv) {
      throw new ApiError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");
    }
    if (workspaceId && conv.workspaceId !== workspaceId) {
      throw new ApiError(404, "CONVERSATION_NOT_FOUND", "Conversation not found in active space");
    }
    const member = this.conversationMembers.find(
      (m) => m.conversationId === conversationId && m.userId === userId
    );
    if (!member) {
      throw new ApiError(403, "FORBIDDEN", "You are not a member of this conversation");
    }
    return { conv, member };
  }

  private resolveInviteeProfiles(
    memberIds: string[],
    memberEmails: string[],
    excludeUserIds: Set<string>
  ): Profile[] {
    const resolved = new Map<string, Profile>();

    for (const id of memberIds) {
      if (excludeUserIds.has(id)) continue;
      const entry = this.users.get(id);
      if (!entry || entry.privacyPrefs?.allowGroupInvites === false) {
        throw new ApiError(
          400,
          "INVITE_REJECTED",
          "One or more invited users could not be found or do not allow group invites"
        );
      }
      resolved.set(entry.profile.id, entry.profile);
    }

    for (const rawEmail of memberEmails) {
      const normalized = rawEmail.trim().toLowerCase();
      let found: (typeof this.users extends Map<string, infer V> ? V : never) | null = null;
      for (const entry of this.users.values()) {
        if (entry.profile.email.toLowerCase() === normalized) {
          found = entry;
          break;
        }
      }
      if (!found || found.privacyPrefs?.allowGroupInvites === false) {
        throw new ApiError(
          400,
          "INVITE_REJECTED",
          "One or more invited users could not be found or do not allow group invites"
        );
      }
      if (!excludeUserIds.has(found.profile.id)) {
        resolved.set(found.profile.id, found.profile);
      }
    }

    return Array.from(resolved.values());
  }

  private collectVisibleReadStates(conversationId: string, viewerUserId: string): MessageReadState[] {
    const memberIds = new Set(
      this.conversationMembers.filter((m) => m.conversationId === conversationId).map((m) => m.userId)
    );
    const states: MessageReadState[] = [];
    for (const rs of this.messageReadStates.values()) {
      if (rs.conversationId !== conversationId || !memberIds.has(rs.userId)) continue;
      const ownerPrefs = this.users.get(rs.userId)?.privacyPrefs;
      if (rs.userId === viewerUserId || ownerPrefs?.showReadReceipts !== false) {
        states.push({ ...rs });
      }
    }
    return states;
  }

  async listConversations(userId: string, workspaceId?: string): Promise<ConversationSummary[]> {
    const memberships = this.conversationMembers.filter((m) => m.userId === userId);
    const summaries: ConversationSummary[] = [];
    for (const m of memberships) {
      const conv = this.conversations.get(m.conversationId);
      if (conv && (!workspaceId || conv.workspaceId === workspaceId)) {
        summaries.push(this.hydrateConversationSummary(conv, m));
      }
    }
    return summaries.sort(
      (a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt) || b.createdAt.localeCompare(a.createdAt)
    );
  }

  async getOrCreateDirectConversation(workspaceId: string, userId: string): Promise<ConversationSummary> {
    const wsMembers = this.members.filter((m) => m.workspaceId === workspaceId);
    if (!wsMembers.some((m) => m.userId === userId)) {
      throw new ApiError(403, "FORBIDDEN", "You do not belong to this workspace");
    }
    if (wsMembers.length < 2) {
      throw new ApiError(
        409,
        "PARTNER_REQUIRED",
        "Wait for your partner to join your workspace before starting a direct chat"
      );
    }

    const wsUserIds = wsMembers.map((m) => m.userId);
    for (const conv of this.conversations.values()) {
      if (conv.type === "direct" && conv.workspaceId === workspaceId) {
        const cmIds = new Set(
          this.conversationMembers.filter((m) => m.conversationId === conv.id).map((m) => m.userId)
        );
        if (wsUserIds.every((id) => cmIds.has(id))) {
          const self = this.conversationMembers.find(
            (m) => m.conversationId === conv.id && m.userId === userId
          )!;
          return this.hydrateConversationSummary(conv, self);
        }
      }
    }

    const now = this.nextChatIso();
    const conv: Conversation = {
      id: crypto.randomUUID(),
      type: "direct",
      workspaceId,
      name: null,
      imagePath: null,
      createdBy: userId,
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now,
    };
    this.conversations.set(conv.id, conv);

    let viewerMember!: StoredConversationMember;
    for (const uid of wsUserIds) {
      const member: StoredConversationMember = {
        id: crypto.randomUUID(),
        conversationId: conv.id,
        userId: uid,
        role: "member",
        joinedAt: now,
        lastReadAt: now,
      };
      this.conversationMembers.push(member);
      if (uid === userId) viewerMember = member;
    }

    return this.hydrateConversationSummary(conv, viewerMember);
  }

  async createGroupConversation(
    userId: string,
    input: CreateGroupConversationInput,
    workspaceId?: string
  ): Promise<ConversationSummary> {
    if (!this.users.has(userId)) {
      throw new ApiError(404, "USER_NOT_FOUND", "User not found");
    }
    const exclude = new Set<string>([userId]);
    const invitees = this.resolveInviteeProfiles(input.memberIds, input.memberEmails, exclude);
    if (workspaceId && invitees.length > 0) {
      const wsUserIds = new Set(
        this.members.filter((m) => m.workspaceId === workspaceId).map((m) => m.userId)
      );
      if (invitees.some((p) => !wsUserIds.has(p.id))) {
        throw new ApiError(
          403,
          "CROSS_SPACE_MEMBER_REJECTED",
          "All group conversation members must belong to the active space"
        );
      }
    }
    if (1 + invitees.length > CHAT_LIMITS.MAX_GROUP_MEMBERS) {
      throw new ApiError(
        400,
        "GROUP_CAPACITY_EXCEEDED",
        `Group conversations support at most ${CHAT_LIMITS.MAX_GROUP_MEMBERS} members`
      );
    }

    const now = this.nextChatIso();
    const conv: Conversation = {
      id: crypto.randomUUID(),
      type: "group",
      workspaceId: workspaceId ?? null,
      name: input.name.trim(),
      imagePath: null,
      createdBy: userId,
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now,
    };
    this.conversations.set(conv.id, conv);

    const creatorMember: StoredConversationMember = {
      id: crypto.randomUUID(),
      conversationId: conv.id,
      userId,
      role: "admin",
      joinedAt: now,
      lastReadAt: now,
    };
    this.conversationMembers.push(creatorMember);

    for (const p of invitees) {
      this.conversationMembers.push({
        id: crypto.randomUUID(),
        conversationId: conv.id,
        userId: p.id,
        role: "member",
        joinedAt: now,
        lastReadAt: now,
      });
    }

    return this.hydrateConversationSummary(conv, creatorMember);
  }

  async getConversationById(
    conversationId: string,
    userId: string,
    workspaceId?: string
  ): Promise<{ conversation: ConversationSummary; readStates: MessageReadState[] }> {
    const { conv, member } = this.requireConversationMembership(conversationId, userId, workspaceId);
    return {
      conversation: this.hydrateConversationSummary(conv, member),
      readStates: this.collectVisibleReadStates(conversationId, userId),
    };
  }

  async updateConversation(
    conversationId: string,
    userId: string,
    input: UpdateConversationInput,
    workspaceId?: string
  ): Promise<ConversationSummary> {
    const { conv, member } = this.requireConversationMembership(conversationId, userId, workspaceId);
    if (conv.type !== "group") {
      throw new ApiError(400, "INVALID_OPERATION", "Direct conversations cannot be renamed");
    }
    if (member.role !== "admin") {
      throw new ApiError(403, "FORBIDDEN", "Only group admins can update group details");
    }
    conv.name = input.name.trim();
    conv.updatedAt = this.nextChatIso();
    return this.hydrateConversationSummary(conv, member);
  }

  async addConversationMember(
    conversationId: string,
    userId: string,
    input: AddConversationMemberInput,
    workspaceId?: string
  ): Promise<ConversationSummary> {
    const { conv, member } = this.requireConversationMembership(conversationId, userId, workspaceId);
    if (conv.type !== "group") {
      throw new ApiError(400, "INVALID_OPERATION", "Members cannot be added to a direct conversation");
    }
    if (member.role !== "admin") {
      throw new ApiError(403, "FORBIDDEN", "Only group admins can add members");
    }

    const currentMembers = this.conversationMembers.filter((m) => m.conversationId === conversationId);
    if (currentMembers.length >= CHAT_LIMITS.MAX_GROUP_MEMBERS) {
      throw new ApiError(
        400,
        "GROUP_CAPACITY_EXCEEDED",
        `Group conversations support at most ${CHAT_LIMITS.MAX_GROUP_MEMBERS} members`
      );
    }

    const existingIds = new Set(currentMembers.map((m) => m.userId));
    const [target] = this.resolveInviteeProfiles(
      input.userId ? [input.userId] : [],
      input.email ? [input.email] : [],
      new Set<string>()
    );
    if (!target) {
      throw new ApiError(400, "INVITE_REJECTED", "Unable to resolve invited user");
    }
    if (conv.workspaceId && !this.members.some((m) => m.workspaceId === conv.workspaceId && m.userId === target.id)) {
      throw new ApiError(
        403,
        "CROSS_SPACE_MEMBER_REJECTED",
        "User must be a member of this space before joining its conversations"
      );
    }
    if (existingIds.has(target.id)) {
      throw new ApiError(409, "ALREADY_MEMBER", "User is already a member of this conversation");
    }

    const now = this.nextChatIso();
    this.conversationMembers.push({
      id: crypto.randomUUID(),
      conversationId,
      userId: target.id,
      role: input.role ?? "member",
      joinedAt: now,
      lastReadAt: now,
    });

    return this.hydrateConversationSummary(conv, member);
  }

  async updateConversationMemberRole(
    conversationId: string,
    userId: string,
    targetUserId: string,
    role: ConversationRole,
    workspaceId?: string
  ): Promise<ConversationSummary> {
    const { conv, member } = this.requireConversationMembership(conversationId, userId, workspaceId);
    if (conv.type !== "group") {
      throw new ApiError(400, "INVALID_OPERATION", "Direct conversation roles cannot be changed");
    }
    if (member.role !== "admin") {
      throw new ApiError(403, "FORBIDDEN", "Only group admins can change member roles");
    }
    const target = this.conversationMembers.find(
      (m) => m.conversationId === conversationId && m.userId === targetUserId
    );
    if (!target) {
      throw new ApiError(404, "MEMBER_NOT_FOUND", "Target member not found in conversation");
    }
    if (target.role === "admin" && role === "member") {
      const otherAdmins = this.conversationMembers.filter(
        (m) => m.conversationId === conversationId && m.userId !== targetUserId && m.role === "admin"
      );
      if (otherAdmins.length === 0) {
        throw new ApiError(400, "LAST_ADMIN", "Assign another admin before stepping down");
      }
    }
    target.role = role;
    return this.hydrateConversationSummary(conv, member);
  }

  async removeConversationMember(
    conversationId: string,
    userId: string,
    targetUserId: string,
    workspaceId?: string
  ): Promise<{ deletedConversation: boolean; conversation: ConversationSummary | null }> {
    const { conv, member } = this.requireConversationMembership(conversationId, userId, workspaceId);
    if (conv.type !== "group") {
      throw new ApiError(400, "INVALID_OPERATION", "Members cannot leave or be removed from a direct conversation");
    }
    if (targetUserId !== userId && member.role !== "admin") {
      throw new ApiError(403, "FORBIDDEN", "Only group admins can remove other members");
    }

    const targetIdx = this.conversationMembers.findIndex(
      (m) => m.conversationId === conversationId && m.userId === targetUserId
    );
    if (targetIdx === -1) {
      throw new ApiError(404, "MEMBER_NOT_FOUND", "Target member not found in conversation");
    }

    const target = this.conversationMembers[targetIdx]!;
    const remaining = this.conversationMembers
      .filter((m) => m.conversationId === conversationId && m.userId !== targetUserId)
      .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt) || a.userId.localeCompare(b.userId));

    if (remaining.length === 0) {
      this.conversationMembers.splice(targetIdx, 1);
      this.conversations.delete(conversationId);
      for (const [mid, msg] of this.messages) {
        if (msg.conversationId === conversationId) this.messages.delete(mid);
      }
      for (const [k, rs] of this.messageReadStates) {
        if (rs.conversationId === conversationId) this.messageReadStates.delete(k);
      }
      return { deletedConversation: true, conversation: null };
    }

    if (target.role === "admin" && !remaining.some((m) => m.role === "admin")) {
      remaining[0]!.role = "admin";
    }

    this.conversationMembers.splice(targetIdx, 1);
    this.messageReadStates.delete(this.readStateKey(conversationId, targetUserId));

    if (targetUserId === userId) {
      return { deletedConversation: false, conversation: null };
    }
    return {
      deletedConversation: false,
      conversation: this.hydrateConversationSummary(conv, member),
    };
  }

  async listMessages(
    conversationId: string,
    userId: string,
    options: { limit?: number; before?: string } = {},
    workspaceId?: string
  ): Promise<MessagePageResponse> {
    this.requireConversationMembership(conversationId, userId, workspaceId);
    const limit = Math.min(
      CHAT_LIMITS.MAX_MESSAGE_PAGE_SIZE,
      Math.max(1, options.limit ?? CHAT_LIMITS.MESSAGE_PAGE_SIZE)
    );

    let cursorTs: string | null = null;
    let cursorId: string | null = null;
    if (options.before) {
      const pipe = options.before.indexOf("|");
      cursorTs = pipe >= 0 ? options.before.slice(0, pipe) : options.before;
      cursorId = pipe >= 0 ? options.before.slice(pipe + 1) : null;
      if (Number.isNaN(Date.parse(cursorTs))) {
        throw new ApiError(400, "INVALID_CURSOR", "Invalid message pagination cursor");
      }
    }

    let rows = Array.from(this.messages.values())
      .filter((m) => m.conversationId === conversationId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));

    if (cursorTs) {
      rows = rows.filter(
        (m) => m.createdAt < cursorTs! || (cursorId !== null && m.createdAt === cursorTs && m.id < cursorId)
      );
    }

    const hasMore = rows.length > limit;
    const pageDesc = rows.slice(0, limit);
    const chronological = pageDesc.reverse().map((m) => this.hydrateMessage(m));
    const oldest = chronological[0] ?? null;

    return {
      messages: chronological,
      hasMore,
      nextBefore: hasMore && oldest ? `${oldest.createdAt}|${oldest.id}` : null,
      readStates: this.collectVisibleReadStates(conversationId, userId),
    };
  }

  async sendMessage(
    conversationId: string,
    userId: string,
    input: SendMessageInput,
    workspaceId?: string
  ): Promise<ChatMessage> {
    const { conv, member } = this.requireConversationMembership(conversationId, userId, workspaceId);

    if (input.replyToId) {
      const replyTarget = this.messages.get(input.replyToId);
      if (!replyTarget || replyTarget.conversationId !== conversationId) {
        throw new ApiError(400, "INVALID_REPLY", "Reply target must belong to the same conversation");
      }
    }

    const attachmentIds = Array.from(new Set(input.attachmentMediaIds ?? []));
    for (const mediaId of attachmentIds) {
      const mi = this.mediaItems.get(mediaId);
      if (!mi) {
        throw new ApiError(400, "INVALID_ATTACHMENT", "Attachment media not found");
      }
      const matchesConv = mi.conversationId !== null && mi.conversationId === conversationId;
      const matchesWs =
        mi.conversationId === null &&
        conv.workspaceId !== null &&
        mi.workspaceId === conv.workspaceId;
      if (!matchesConv && !matchesWs) {
        throw new ApiError(403, "FORBIDDEN", "Attachment media scope does not match conversation");
      }
    }

    const now = this.nextChatIso();
    const msg: StoredMessage = {
      id: crypto.randomUUID(),
      conversationId,
      senderId: userId,
      replyToId: input.replyToId ?? null,
      body: input.body.trim(),
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.messages.set(msg.id, msg);

    for (const mediaId of attachmentIds) {
      this.messageAttachments.push({
        id: crypto.randomUUID(),
        messageId: msg.id,
        mediaId,
        createdAt: now,
      });
    }

    conv.lastMessageAt = now;
    if (member.lastReadAt < now) {
      member.lastReadAt = now;
    }
    const rsKey = this.readStateKey(conversationId, userId);
    const existingRs = this.messageReadStates.get(rsKey);
    if (!existingRs || existingRs.readAt <= now) {
      this.messageReadStates.set(rsKey, {
        id: existingRs?.id ?? crypto.randomUUID(),
        conversationId,
        userId,
        lastReadMessageId: msg.id,
        readAt: now,
      });
    }

    return this.hydrateMessage(msg);
  }

  async deleteMessage(
    conversationId: string,
    userId: string,
    messageId: string,
    workspaceId?: string
  ): Promise<ChatMessage> {
    this.requireConversationMembership(conversationId, userId, workspaceId);
    const msg = this.messages.get(messageId);
    if (!msg || msg.conversationId !== conversationId) {
      throw new ApiError(404, "MESSAGE_NOT_FOUND", "Message not found");
    }
    if (msg.senderId !== userId) {
      throw new ApiError(403, "FORBIDDEN", "You can only delete your own messages");
    }
    if (!msg.deletedAt) {
      const now = this.nextChatIso();
      msg.deletedAt = now;
      msg.body = null;
      msg.updatedAt = now;

      const attMediaIds: string[] = [];
      for (let i = this.messageAttachments.length - 1; i >= 0; i--) {
        if (this.messageAttachments[i]!.messageId === messageId) {
          attMediaIds.push(this.messageAttachments[i]!.mediaId);
          this.messageAttachments.splice(i, 1);
        }
      }
      for (const mediaId of Array.from(new Set(attMediaIds))) {
        this.deleteMediaIfUnreferencedInternal(mediaId);
      }
    }
    return this.hydrateMessage(msg);
  }

  async markConversationRead(
    conversationId: string,
    userId: string,
    input: MarkConversationReadInput,
    workspaceId?: string
  ): Promise<{ readState: MessageReadState; unreadCount: number }> {
    const { member } = this.requireConversationMembership(conversationId, userId, workspaceId);

    let targetMessageId: string | null = null;
    let targetReadAt: string;

    if (input.lastReadMessageId) {
      const targetMsg = this.messages.get(input.lastReadMessageId);
      if (!targetMsg || targetMsg.conversationId !== conversationId) {
        throw new ApiError(400, "INVALID_MESSAGE_ID", "lastReadMessageId must belong to the same conversation");
      }
      targetMessageId = targetMsg.id;
      targetReadAt = targetMsg.createdAt;
    } else {
      const latest = Array.from(this.messages.values())
        .filter((m) => m.conversationId === conversationId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))[0];
      targetMessageId = latest?.id ?? null;
      targetReadAt = latest ? latest.createdAt : this.nextChatIso();
    }

    const rsKey = this.readStateKey(conversationId, userId);
    const existing = this.messageReadStates.get(rsKey);
    const shouldKeepExisting = existing && existing.readAt > targetReadAt;
    const finalReadAt = shouldKeepExisting ? existing.readAt : targetReadAt;
    const finalMessageId = shouldKeepExisting ? existing.lastReadMessageId : targetMessageId;

    const readState: MessageReadState = {
      id: existing?.id ?? crypto.randomUUID(),
      conversationId,
      userId,
      lastReadMessageId: finalMessageId,
      readAt: finalReadAt,
    };
    this.messageReadStates.set(rsKey, readState);
    if (member.lastReadAt < finalReadAt) {
      member.lastReadAt = finalReadAt;
    }

    return {
      readState,
      unreadCount: this.computeUnreadCount(conversationId, member),
    };
  }

  /** Test helper for configuring privacy preferences cleanly without changing Phase 1 APIs. */
  setUserPrivacyPrefsForTest(
    userId: string,
    prefs: { allowGroupInvites?: boolean; showReadReceipts?: boolean }
  ): void {
    const entry = this.users.get(userId);
    if (!entry) throw new ApiError(404, "USER_NOT_FOUND", "User not found");
    entry.privacyPrefs = { ...entry.privacyPrefs, ...prefs };
  }

  /** Test helper to attach an extra workspace membership when simulating multi-workspace scenarios. */
  seedExtraWorkspaceForTest(userId: string, name: string, role: "owner" | "partner"): Workspace {
    const profile = this.users.get(userId)?.profile;
    if (!profile) throw new ApiError(404, "USER_NOT_FOUND", "User not found");
    const now = this.nowIso();
    const ws: Workspace = {
      id: crypto.randomUUID(),
      name,
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    };
    this.workspaces.set(ws.id, ws);
    this.members.push({
      id: crypto.randomUUID(),
      workspaceId: ws.id,
      userId,
      role,
      joinedAt: now,
      profile,
    });
    return ws;
  }

  // ==========================================================================
  // Media, Upload Intents, Cleanup & Shared Memories (Phase D)
  // ==========================================================================

  setStorageObjectForTest(storagePath: string, bytes: Uint8Array, reportedSize?: number): void {
    this.storageObjects.set(storagePath, { bytes, size: reportedSize ?? bytes.length });
  }

  setFailSignedUrlForTest(fail: boolean): void {
    this.failSignedUrlForTest = fail;
  }

  setFailStorageRemovePathsForTest(paths: string[]): void {
    this.failStorageRemovePathsForTest = new Set(paths);
  }

  expireUploadIntentForTest(intentId: string, pastIso: string): void {
    const intent = this.uploadIntents.get(intentId);
    if (!intent) return;
    intent.expiresAt = pastIso;
    if (intent.signedUrlExpiresAt) intent.signedUrlExpiresAt = pastIso;
    if (intent.uploadLeaseUntil) intent.uploadLeaseUntil = pastIso;
    if (intent.issuingStartedAt) intent.issuingStartedAt = pastIso;
    if (intent.claimedUntil) intent.claimedUntil = pastIso;
  }

  private enqueueCleanupPath(storagePath: string): void {
    if (!storagePath.trim() || this.cleanupQueue.has(storagePath)) return;
    const now = this.nowIso();
    this.cleanupQueue.set(storagePath, {
      id: crypto.randomUUID(),
      storageBucket: MEDIA_LIMITS.BUCKET,
      storagePath,
      attempts: 0,
      lastError: null,
      claimedUntil: null,
      nextRetryAt: now,
      createdAt: now,
    });
  }

  private canAccessMedia(userId: string, mi: MediaItem): boolean {
    if (mi.conversationId) {
      const isConvMem = this.conversationMembers.some(
        (m) => m.conversationId === mi.conversationId && m.userId === userId
      );
      if (!isConvMem) return false;
      // Deny if media is only attached to soft-deleted message(s) and not a memory/task item
      const attachedMsgs = this.messageAttachments
        .filter((ma) => ma.mediaId === mi.id)
        .map((ma) => this.messages.get(ma.messageId))
        .filter((m): m is StoredMessage => Boolean(m));
      if (attachedMsgs.length > 0 && attachedMsgs.every((m) => m.deletedAt !== null) && !mi.isMemory) {
        return false;
      }
      return true;
    }
    if (mi.workspaceId) {
      return this.members.some((m) => m.workspaceId === mi.workspaceId && m.userId === userId);
    }
    return false;
  }

  async createUploadIntent(
    userId: string,
    input: CreateUploadIntentInput,
    activeWorkspaceId?: string
  ): Promise<UploadIntentResponse> {
    validateKindMimeAndSize(input.kind, input.mimeType, input.fileSizeBytes);
    const safeName = sanitizeFileName(input.fileName);

    let workspaceId: string | null = null;
    let conversationId: string | null = null;
    let taskId: string | null = null;

    if (input.scope === "workspace") {
      const resolvedWsId = activeWorkspaceId ?? (await this.getCurrentWorkspaceId(userId));
      if (!resolvedWsId) {
        throw new ApiError(403, "NO_WORKSPACE", "Create or join a shared space first");
      }
      workspaceId = resolvedWsId;
      if (input.taskId) {
        const task = this.tasks.get(input.taskId);
        if (!task || task.workspaceId !== workspaceId) {
          throw new ApiError(404, "TASK_NOT_FOUND", "Task not found in workspace");
        }
        taskId = task.id;
      }
    } else {
      if (!input.conversationId) {
        throw new ApiError(400, "VALIDATION_ERROR", "conversationId is required");
      }
      this.requireConversationMembership(input.conversationId, userId, activeWorkspaceId);
      conversationId = input.conversationId;
    }

    const ext = extensionForMime(input.mimeType);
    const prefix = workspaceId ? `ws/${workspaceId}` : `conv/${conversationId}`;
    const storagePath = `${prefix}/${crypto.randomUUID()}.${ext}`;

    if (this.usedStoragePaths.has(storagePath)) {
      throw new ApiError(409, "PATH_CONFLICT", "Storage path already allocated");
    }
    this.usedStoragePaths.add(storagePath);

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const initialExpires = new Date(nowMs + MEDIA_LIMITS.UPLOAD_URL_TTL_SECONDS * 1000).toISOString();

    const intent: StoredUploadIntent = {
      id: crypto.randomUUID(),
      userId,
      workspaceId,
      conversationId,
      taskId,
      storagePath,
      expectedMimeType: input.mimeType,
      maxSizeBytes: input.fileSizeBytes,
      kind: input.kind,
      fileName: safeName,
      status: "pending",
      issuingStartedAt: null,
      signedUrlIssuedAt: null,
      signedUrlExpiresAt: null,
      uploadLeaseUntil: null,
      claimedUntil: null,
      claimToken: null,
      expiresAt: initialExpires,
      completedAt: null,
      createdAt: nowIso,
    };
    this.uploadIntents.set(intent.id, intent);

    // Step 1: reserve_upload_intent_for_url
    intent.status = "issuing";
    intent.issuingStartedAt = nowIso;

    // Step 2: createSignedUploadUrl (fail-closed: if this throws, intent remains in 'issuing')
    if (this.failSignedUrlForTest) {
      throw new ApiError(502, "STORAGE_ERROR", "Failed to generate signed upload URL");
    }
    const token = `mem_upload_${crypto.randomUUID()}`;
    const signedUrl = `https://storage.local/object/upload/sign/${MEDIA_LIMITS.BUCKET}/${storagePath}?token=${token}`;

    // Step 3: confirm_upload_intent_url_issued
    const confirmedIso = new Date().toISOString();
    const urlExpires = new Date(Date.now() + MEDIA_LIMITS.UPLOAD_URL_TTL_SECONDS * 1000).toISOString();
    intent.status = "uploading";
    intent.signedUrlIssuedAt = confirmedIso;
    intent.signedUrlExpiresAt = urlExpires;
    intent.uploadLeaseUntil = urlExpires;
    intent.expiresAt = urlExpires;

    return {
      intentId: intent.id,
      storagePath: intent.storagePath,
      signedUrl,
      token,
      expiresAt: urlExpires,
      uploadLeaseUntil: urlExpires,
    };
  }

  async completeUploadIntent(
    userId: string,
    intentId: string,
    input: CompleteUploadIntentInput
  ): Promise<{ media: MediaItem }> {
    const intent = this.uploadIntents.get(intentId);
    if (!intent || intent.userId !== userId) {
      throw new ApiError(404, "INTENT_NOT_FOUND", "Upload intent not found");
    }
    if (intent.completedAt !== null) {
      const existing = Array.from(this.mediaItems.values()).find(
        (m) => m.storagePath === intent.storagePath
      );
      if (existing) {
        return { media: existing };
      }
      throw new ApiError(409, "ALREADY_COMPLETED", "Upload intent has already been completed");
    }
    if (intent.status === "cancelled") {
      throw new ApiError(409, "INTENT_CANCELLED", "Upload intent was cancelled");
    }

    const nowMs = Date.now();
    const compGraceMs = 300 * 1000;
    const leaseMs = intent.uploadLeaseUntil ? Date.parse(intent.uploadLeaseUntil) : 0;
    if (!intent.uploadLeaseUntil || leaseMs + compGraceMs <= nowMs) {
      throw new ApiError(410, "INTENT_EXPIRED", "Upload intent lease has expired");
    }
    if (
      intent.status !== "uploading" &&
      !(intent.status === "completing" && (!intent.claimedUntil || Date.parse(intent.claimedUntil) < nowMs))
    ) {
      throw new ApiError(409, "INTENT_NOT_COMPLETABLE", "Upload intent is not in an uploadable state");
    }

    // Claim completion
    const claimToken = crypto.randomUUID();
    intent.status = "completing";
    intent.claimToken = claimToken;
    intent.claimedUntil = new Date(nowMs + 60_000).toISOString();

    const obj = this.storageObjects.get(intent.storagePath);
    if (!obj) {
      if (intent.claimToken === claimToken && intent.completedAt === null) {
        intent.status = "uploading";
        intent.claimToken = null;
        intent.claimedUntil = null;
      }
      throw new ApiError(400, "OBJECT_NOT_FOUND", "Uploaded object not found in Storage");
    }
    if (obj.size <= 0 || obj.size > intent.maxSizeBytes) {
      this.storageObjects.delete(intent.storagePath);
      if (intent.claimToken === claimToken && intent.completedAt === null) {
        intent.status = "cancelled";
        intent.claimToken = null;
        intent.claimedUntil = null;
      }
      throw new ApiError(400, "FILE_TOO_LARGE", "Uploaded object exceeds authorized size limit");
    }

    const magicCheck = verifyMagicBytes(obj.bytes.slice(0, 32), intent.expectedMimeType, intent.kind);
    if (!magicCheck.ok) {
      this.storageObjects.delete(intent.storagePath);
      if (intent.claimToken === claimToken && intent.completedAt === null) {
        intent.status = "cancelled";
        intent.claimToken = null;
        intent.claimedUntil = null;
      }
      throw new ApiError(400, "INVALID_FILE_SIGNATURE", magicCheck.reason);
    }

    if (intent.claimToken !== claimToken || Date.parse(intent.claimedUntil) < Date.now()) {
      throw new ApiError(409, "CLAIM_EXPIRED", "Completion claim was superseded or expired");
    }

    const media: MediaItem = {
      id: crypto.randomUUID(),
      workspaceId: intent.workspaceId,
      conversationId: intent.conversationId,
      taskId: intent.taskId,
      uploadedBy: userId,
      storageBucket: MEDIA_LIMITS.BUCKET,
      storagePath: intent.storagePath,
      fileName: intent.fileName,
      mimeType: magicCheck.detectedMime,
      fileSizeBytes: obj.size,
      kind: intent.kind,
      caption: input.caption ?? null,
      memoryDate: input.memoryDate ?? this.todayIsoDate(),
      isMemory: input.isMemory ?? false,
      createdAt: this.nowIso(),
    };
    this.mediaItems.set(media.id, media);
    intent.status = "completed";
    intent.completedAt = this.nowIso();
    intent.claimedUntil = null;
    intent.claimToken = null;

    return { media };
  }

  async cancelUploadIntent(userId: string, intentId: string): Promise<{ cancelled: boolean }> {
    const intent = this.uploadIntents.get(intentId);
    if (!intent || intent.userId !== userId || intent.completedAt !== null) {
      return { cancelled: false };
    }
    if (intent.status === "pending") {
      this.uploadIntents.delete(intent.id);
      return { cancelled: true };
    }
    if (intent.status === "uploading") {
      intent.status = "cancelled";
      intent.claimedUntil = null;
      intent.claimToken = null;
      return { cancelled: true };
    }
    return { cancelled: false };
  }

  async createSignedReadUrls(
    userId: string,
    mediaIds: string[],
    activeWorkspaceId?: string
  ): Promise<{ urls: SignedMediaUrl[] }> {
    const expiresAt = new Date(
      Date.now() + MEDIA_LIMITS.SIGNED_READ_URL_TTL_SECONDS * 1000
    ).toISOString();
    const urls: SignedMediaUrl[] = [];

    for (const mediaId of Array.from(new Set(mediaIds))) {
      const mi = this.mediaItems.get(mediaId);
      if (!mi) {
        throw new ApiError(404, "MEDIA_NOT_FOUND", "Media item not found");
      }
      const effectiveWsId =
        mi.workspaceId ??
        (mi.conversationId ? this.conversations.get(mi.conversationId)?.workspaceId ?? null : null);
      if (activeWorkspaceId && effectiveWsId !== activeWorkspaceId) {
        throw new ApiError(403, "FORBIDDEN", "You do not have access to this media item in the active space");
      }
      if (!this.canAccessMedia(userId, mi)) {
        throw new ApiError(403, "FORBIDDEN", "You do not have access to this media item");
      }
      urls.push({
        mediaId: mi.id,
        signedUrl: `https://storage.local/object/sign/${mi.storageBucket}/${mi.storagePath}?exp=${encodeURIComponent(expiresAt)}`,
        expiresAt,
      });
    }
    return { urls };
  }

  private deleteMediaIfUnreferencedInternal(mediaId: string): boolean {
    const mi = this.mediaItems.get(mediaId);
    if (!mi) return false;
    const hasMemoryRef = this.memoryMedia.some((mm) => mm.mediaId === mediaId);
    const hasAttachmentRef = this.messageAttachments.some((ma) => ma.mediaId === mediaId);
    const hasCoverRef = Array.from(this.memories.values()).some((m) => m.coverMediaId === mediaId);
    if (hasMemoryRef || hasAttachmentRef || hasCoverRef) {
      return false;
    }
    this.mediaItems.delete(mediaId);
    this.enqueueCleanupPath(mi.storagePath);
    return true;
  }

  async deleteMediaItem(userId: string, mediaId: string): Promise<{ deleted: boolean }> {
    const mi = this.mediaItems.get(mediaId);
    if (!mi) {
      throw new ApiError(404, "MEDIA_NOT_FOUND", "Media item not found");
    }
    if (!this.canAccessMedia(userId, mi)) {
      throw new ApiError(403, "FORBIDDEN", "You do not have access to this media item");
    }
    if (mi.uploadedBy !== userId) {
      const isWsOwner =
        mi.workspaceId !== null &&
        this.members.some(
          (m) => m.workspaceId === mi.workspaceId && m.userId === userId && m.role === "owner"
        );
      if (!isWsOwner) {
        throw new ApiError(403, "FORBIDDEN", "Only the uploader or workspace owner can delete media");
      }
    }
    return { deleted: this.deleteMediaIfUnreferencedInternal(mediaId) };
  }

  private hydrateMemory(rec: StoredMemoryRecord): Memory {
    const items: MemoryMediaItem[] = this.memoryMedia
      .filter((mm) => mm.memoryId === rec.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((mm) => {
        const media = this.mediaItems.get(mm.mediaId);
        if (!media) return null;
        return {
          id: mm.id,
          memoryId: mm.memoryId,
          mediaId: mm.mediaId,
          sortOrder: mm.sortOrder,
          media,
        };
      })
      .filter((x): x is MemoryMediaItem => x !== null);

    return {
      ...rec,
      items,
    };
  }

  async listMemories(
    workspaceId: string,
    options: { page?: number; limit?: number } = {}
  ): Promise<PaginatedResponse<Memory>> {
    const page = Math.max(1, options.page ?? 1);
    const limit = Math.min(50, Math.max(1, options.limit ?? 20));
    const all = Array.from(this.memories.values())
      .filter((m) => m.workspaceId === workspaceId)
      .sort((a, b) => b.memoryDate.localeCompare(a.memoryDate) || b.createdAt.localeCompare(a.createdAt));

    const total = all.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;
    const data = all.slice(offset, offset + limit).map((m) => this.hydrateMemory(m));
    return { data, pagination: { page, limit, total, totalPages } };
  }

  async createMemory(
    workspaceId: string,
    userId: string,
    input: CreateMemoryInput
  ): Promise<Memory> {
    const mediaIds = Array.from(new Set(input.mediaIds ?? []));
    for (const mid of mediaIds) {
      const mi = this.mediaItems.get(mid);
      if (!mi || mi.workspaceId !== workspaceId) {
        throw new ApiError(400, "INVALID_MEDIA", "Memory media must belong to the same workspace");
      }
    }
    if (input.coverMediaId) {
      const cover = this.mediaItems.get(input.coverMediaId);
      if (!cover || cover.workspaceId !== workspaceId) {
        throw new ApiError(400, "INVALID_MEDIA", "Cover media must belong to the same workspace");
      }
    }

    const now = this.nowIso();
    const rec: StoredMemoryRecord = {
      id: crypto.randomUUID(),
      workspaceId,
      createdBy: userId,
      title: input.title.trim(),
      description: input.description ?? null,
      memoryDate: input.memoryDate ?? this.todayIsoDate(),
      coverMediaId: input.coverMediaId ?? mediaIds[0] ?? null,
      createdAt: now,
      updatedAt: now,
    };
    this.memories.set(rec.id, rec);

    mediaIds.forEach((mediaId, idx) => {
      this.memoryMedia.push({
        id: crypto.randomUUID(),
        memoryId: rec.id,
        mediaId,
        sortOrder: idx,
      });
    });

    return this.hydrateMemory(rec);
  }

  async getMemoryById(workspaceId: string, memoryId: string): Promise<Memory> {
    const rec = this.memories.get(memoryId);
    if (!rec || rec.workspaceId !== workspaceId) {
      throw new ApiError(404, "MEMORY_NOT_FOUND", "Memory not found");
    }
    return this.hydrateMemory(rec);
  }

  async updateMemory(
    workspaceId: string,
    _userId: string,
    memoryId: string,
    input: UpdateMemoryInput
  ): Promise<Memory> {
    const rec = this.memories.get(memoryId);
    if (!rec || rec.workspaceId !== workspaceId) {
      throw new ApiError(404, "MEMORY_NOT_FOUND", "Memory not found");
    }

    const previousCandidateIds = new Set<string>(
      this.memoryMedia.filter((mm) => mm.memoryId === memoryId).map((mm) => mm.mediaId)
    );
    if (rec.coverMediaId) {
      previousCandidateIds.add(rec.coverMediaId);
    }

    if (input.mediaIds !== undefined) {
      const uniqueIds = Array.from(new Set(input.mediaIds));
      for (const mid of uniqueIds) {
        const mi = this.mediaItems.get(mid);
        if (!mi || mi.workspaceId !== workspaceId) {
          throw new ApiError(400, "INVALID_MEDIA", "Memory media must belong to the same workspace");
        }
      }
      if (input.coverMediaId === undefined && rec.coverMediaId && !uniqueIds.includes(rec.coverMediaId)) {
        rec.coverMediaId = null;
      }
      for (let i = this.memoryMedia.length - 1; i >= 0; i--) {
        if (this.memoryMedia[i]!.memoryId === memoryId) {
          this.memoryMedia.splice(i, 1);
        }
      }
      uniqueIds.forEach((mediaId, idx) => {
        this.memoryMedia.push({
          id: crypto.randomUUID(),
          memoryId,
          mediaId,
          sortOrder: idx,
        });
      });
    }

    if (input.coverMediaId !== undefined) {
      if (input.coverMediaId !== null) {
        const cover = this.mediaItems.get(input.coverMediaId);
        if (!cover || cover.workspaceId !== workspaceId) {
          throw new ApiError(400, "INVALID_MEDIA", "Cover media must belong to the same workspace");
        }
      }
      rec.coverMediaId = input.coverMediaId;
    }

    if (input.title !== undefined) rec.title = input.title.trim();
    if (input.description !== undefined) rec.description = input.description ?? null;
    if (input.memoryDate !== undefined) rec.memoryDate = input.memoryDate;
    rec.updatedAt = this.nowIso();

    const retainedIds = new Set<string>(
      this.memoryMedia.filter((mm) => mm.memoryId === memoryId).map((mm) => mm.mediaId)
    );
    if (rec.coverMediaId) {
      retainedIds.add(rec.coverMediaId);
    }
    for (const candidateId of previousCandidateIds) {
      if (!retainedIds.has(candidateId)) {
        this.deleteMediaIfUnreferencedInternal(candidateId);
      }
    }

    return this.hydrateMemory(rec);
  }

  async deleteMemory(
    workspaceId: string,
    _userId: string,
    memoryId: string
  ): Promise<{ deletedMediaCount: number }> {
    const rec = this.memories.get(memoryId);
    if (!rec || rec.workspaceId !== workspaceId) {
      throw new ApiError(404, "MEMORY_NOT_FOUND", "Memory not found");
    }

    const candidates = new Set<string>();
    if (rec.coverMediaId) candidates.add(rec.coverMediaId);
    for (let i = this.memoryMedia.length - 1; i >= 0; i--) {
      const mm = this.memoryMedia[i]!;
      if (mm.memoryId === memoryId) {
        candidates.add(mm.mediaId);
        this.memoryMedia.splice(i, 1);
      }
    }
    this.memories.delete(memoryId);

    let deletedMediaCount = 0;
    for (const mediaId of candidates) {
      if (this.deleteMediaIfUnreferencedInternal(mediaId)) {
        deletedMediaCount++;
      }
    }
    return { deletedMediaCount };
  }

  async drainStorageCleanup(limit: number = MEDIA_LIMITS.CLEANUP_BATCH_LIMIT): Promise<CleanupDrainResult> {
    const nowMs = Date.now();
    const graceMs = 600 * 1000;
    let sweptIntents = 0;

    // 1. enqueue_expired_upload_intents
    for (const intent of Array.from(this.uploadIntents.values())) {
      if (intent.completedAt !== null) continue;
      const urlExpMs = Math.max(
        intent.signedUrlExpiresAt ? Date.parse(intent.signedUrlExpiresAt) : 0,
        intent.uploadLeaseUntil ? Date.parse(intent.uploadLeaseUntil) : 0,
        Date.parse(intent.expiresAt)
      );
      const issuingExpMs = Math.max(
        (intent.issuingStartedAt ? Date.parse(intent.issuingStartedAt) : Date.parse(intent.createdAt)) +
          7200 * 1000,
        Date.parse(intent.expiresAt)
      );
      const isSweepable =
        (intent.status === "pending" && Date.parse(intent.expiresAt) + graceMs < nowMs) ||
        (intent.status === "issuing" && issuingExpMs + graceMs < nowMs) ||
        ((intent.status === "uploading" || intent.status === "cancelled") &&
          urlExpMs + graceMs < nowMs) ||
        (intent.status === "completing" &&
          urlExpMs + graceMs < nowMs &&
          (!intent.claimedUntil || Date.parse(intent.claimedUntil) + graceMs < nowMs));

      if (!isSweepable) continue;

      const hasMedia = Array.from(this.mediaItems.values()).some(
        (m) => m.storagePath === intent.storagePath
      );
      if (!hasMedia) {
        this.enqueueCleanupPath(intent.storagePath);
      }
      this.uploadIntents.delete(intent.id);
      sweptIntents++;
    }

    // 2. claim_storage_cleanup_batch -> Storage remove -> complete_storage_cleanup_item
    let claimedCount = 0;
    let deletedCount = 0;
    let failedCount = 0;

    const candidates = Array.from(this.cleanupQueue.values())
      .filter(
        (q) =>
          Date.parse(q.nextRetryAt) <= nowMs &&
          (!q.claimedUntil || Date.parse(q.claimedUntil) < nowMs)
      )
      .slice(0, limit);

    for (const item of candidates) {
      const stillReferenced =
        Array.from(this.mediaItems.values()).some((m) => m.storagePath === item.storagePath) ||
        Array.from(this.uploadIntents.values()).some(
          (i) => i.storagePath === item.storagePath && i.completedAt === null
        );
      if (stillReferenced) {
        this.cleanupQueue.delete(item.storagePath);
        continue;
      }

      item.claimedUntil = new Date(nowMs + 120_000).toISOString();
      claimedCount++;

      if (this.failStorageRemovePathsForTest.has(item.storagePath)) {
        item.attempts += 1;
        item.lastError = "Simulated Storage removal failure";
        item.claimedUntil = null;
        const backoffMins = Math.min(60, 1 << Math.min(item.attempts, 6));
        item.nextRetryAt = new Date(nowMs + backoffMins * 60_000).toISOString();
        failedCount++;
      } else {
        this.storageObjects.delete(item.storagePath);
        this.cleanupQueue.delete(item.storagePath);
        deletedCount++;
      }
    }

    return { sweptIntents, claimedCount, deletedCount, failedCount };
  }
}
