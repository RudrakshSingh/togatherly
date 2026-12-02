import crypto from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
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
  RegisterResult,
  TaskQueryFilters,
  TogetherlyStore,
} from "./store.js";

interface ProfileRow {
  id: string;
  email: string;
  display_name: string;
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
}

interface WorkspaceRow {
  id: string;
  name: string;
  description?: string | null;
  avatar_url?: string | null;
  theme?: string | null;
  status?: "pending_setup" | "active";
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

interface MemberRow {
  id: string;
  workspace_id: string;
  user_id: string;
  role: "owner" | "partner";
  joined_at: string;
  profiles?: ProfileRow | ProfileRow[] | null;
}

interface TaskRow {
  id: string;
  workspace_id: string;
  created_by: string | null;
  title: string;
  description: string | null;
  notes: string | null;
  status: "pending" | "completed";
  priority: TaskPriority;
  category: string;
  due_date: string | null;
  due_time: string | null;
  completed_at: string | null;
  completed_by: string | null;
  recurrence: Task["recurrence"];
  created_at: string;
  updated_at: string;
  task_assignees?: Array<{
    user_id: string;
    profiles?: ProfileRow | ProfileRow[] | null;
  }>;
}

interface ConversationRow {
  id: string;
  type: "direct" | "group";
  workspace_id: string | null;
  name: string | null;
  image_path: string | null;
  created_by: string | null;
  last_message_at: string;
  created_at: string;
  updated_at: string;
}

interface ConversationMemberRow {
  id: string;
  conversation_id: string;
  user_id: string;
  role: ConversationRole;
  joined_at: string;
  last_read_at: string;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  sender_id: string | null;
  reply_to_id: string | null;
  body: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

interface MessageReadStateRow {
  id: string;
  conversation_id: string;
  user_id: string;
  last_read_message_id: string | null;
  read_at: string;
}

interface ChatProfileSummary {
  id: string;
  email: string;
  display_name: string;
  avatar_url: string | null;
  privacy_prefs?: {
    showOnlineStatus?: boolean;
    showReadReceipts?: boolean;
    allowGroupInvites?: boolean;
  } | null;
}

function normalizeCursorIso(ts: string): string {
  return ts.trim().replace(/\+00:00$/, "Z");
}

function unwrapSingle<T>(val: T | T[] | null | undefined): T | null {
  if (!val) return null;
  return Array.isArray(val) ? (val[0] ?? null) : val;
}

function mapProfile(row: ProfileRow): Profile {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapWorkspace(row: WorkspaceRow): Workspace {
  return {
    id: row.id,
    name: row.name,
    ...(row.description !== undefined ? { description: row.description } : {}),
    ...(row.avatar_url !== undefined ? { avatarUrl: row.avatar_url } : {}),
    ...(row.theme !== undefined ? { theme: row.theme } : {}),
    ...(row.status !== undefined ? { status: row.status } : {}),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMember(row: MemberRow): WorkspaceMember {
  const p = unwrapSingle(row.profiles);
  if (!p) {
    throw new ApiError(500, "INTERNAL_ERROR", "Workspace member profile missing");
  }
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    userId: row.user_id,
    role: row.role,
    joinedAt: row.joined_at,
    profile: mapProfile(p),
  };
}

function mapTask(row: TaskRow): Task {
  const assignees: TaskAssignee[] = (row.task_assignees ?? [])
    .map((ta) => {
      const p = unwrapSingle(ta.profiles);
      if (!p) return null;
      return {
        userId: ta.user_id,
        displayName: p.display_name,
        avatarUrl: p.avatar_url,
      };
    })
    .filter((x): x is TaskAssignee => x !== null);

  return {
    id: row.id,
    workspaceId: row.workspace_id,
    createdBy: row.created_by,
    title: row.title,
    description: row.description,
    notes: row.notes,
    status: row.status,
    priority: row.priority,
    category: row.category,
    dueDate: row.due_date,
    dueTime: row.due_time,
    completedAt: row.completed_at,
    completedBy: row.completed_by,
    recurrence: row.recurrence ?? null,
    assignees,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function getWeekStart(date: Date): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay();
  const diff = (day + 6) % 7;
  d.setUTCDate(d.getUTCDate() - diff);
  return d;
}

export class SupabaseStore implements TogetherlyStore {
  private readonly admin: SupabaseClient;
  private readonly authClient: SupabaseClient;
  private readonly deletingUsers = new Set<string>();

  constructor() {
    const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
    const anonKey =
      process.env.SUPABASE_PUBLISHABLE_KEY ??
      process.env.SUPABASE_ANON_KEY ??
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
      process.env.VITE_SUPABASE_ANON_KEY;
    const serviceRoleKey = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!url || !anonKey || !serviceRoleKey) {
      throw new ApiError(
        503,
        "SUPABASE_NOT_CONFIGURED",
        "Supabase credentials are not configured on the server"
      );
    }

    this.admin = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    this.authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }

  private async getProfileById(userId: string): Promise<Profile> {
    const { data, error } = await this.admin
      .from("profiles")
      .select("*")
      .eq("id", userId)
      .single();

    if (error) {
      if (error.code === "PGRST116") {
        throw new ApiError(404, "PROFILE_NOT_FOUND", "User profile not found");
      }

      console.error("[getProfileById] Supabase query failed:", {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      });

      throw new ApiError(
        500,
        "PROFILE_LOOKUP_FAILED",
        "Unable to load user profile"
      );
    }

    if (!data) {
      throw new ApiError(404, "PROFILE_NOT_FOUND", "User profile not found");
    }

    return mapProfile(data as ProfileRow);
  }

  private deriveSafeDisplayName(
    preferred?: string | null,
    metadata?: Record<string, unknown> | null,
    email?: string | null
  ): string {
    const rawMeta =
      metadata && typeof metadata.display_name === "string" ? metadata.display_name : null;
    const emailLocal = email ? email.split("@")[0] : null;
    let candidate = (preferred ?? rawMeta ?? emailLocal ?? "Partner").trim();
    if (candidate.length < 2) {
      candidate = `${candidate || "T"} User`.trim();
    }
    return candidate.slice(0, 40);
  }

  /**
   * Ensures a verified Supabase Auth user has a corresponding `public.profiles` row,
   * safely healing partially registered users without modifying unrelated records.
   */
  private async ensureProfileForAuthUser(
    authUser: {
      id: string;
      email?: string | null;
      user_metadata?: Record<string, unknown> | null;
    },
    preferredDisplayName?: string
  ): Promise<Profile> {
    const { data: existing, error: fetchErr } = await this.admin
      .from("profiles")
      .select("*")
      .eq("id", authUser.id)
      .maybeSingle();

    if (fetchErr) {
      console.error("[ensureProfileForAuthUser] Lookup failed:", {
        code: fetchErr.code,
        message: fetchErr.message,
      });
      throw new ApiError(500, "PROFILE_LOOKUP_FAILED", "Unable to load user profile");
    }

    if (existing) {
      return mapProfile(existing as ProfileRow);
    }

    const email = authUser.email?.trim();
    if (!email) {
      throw new ApiError(500, "PROFILE_SYNC_FAILED", "Verified account is missing an email address");
    }

    const displayName = this.deriveSafeDisplayName(
      preferredDisplayName,
      authUser.user_metadata,
      email
    );

    const { data: upserted, error: upsertErr } = await this.admin
      .from("profiles")
      .upsert(
        {
          id: authUser.id,
          email,
          display_name: displayName,
        },
        { onConflict: "id" }
      )
      .select("*")
      .single();

    if (upsertErr || !upserted) {
      console.error("[ensureProfileForAuthUser] Upsert failed:", {
        code: upsertErr?.code,
        message: upsertErr?.message,
      });
      throw new ApiError(500, "PROFILE_SYNC_FAILED", "Unable to initialize user profile");
    }

    return mapProfile(upserted as ProfileRow);
  }

  private async ensureValidAssignees(workspaceId: string, assigneeIds: string[]): Promise<string[]> {
    const unique = Array.from(new Set(assigneeIds));
    if (unique.length === 0) return [];

    const { data, error } = await this.admin
      .from("workspace_members")
      .select("user_id")
      .eq("workspace_id", workspaceId)
      .in("user_id", unique);

    if (error) {
      throw new ApiError(500, "DB_ERROR", error.message);
    }

    const memberSet = new Set((data ?? []).map((r: { user_id: string }) => r.user_id));
    for (const id of unique) {
      if (!memberSet.has(id)) {
        throw new ApiError(400, "INVALID_ASSIGNEE", "All assignees must belong to the workspace");
      }
    }
    return unique;
  }

  private async fetchTaskWithAssignees(workspaceId: string, taskId: string): Promise<Task> {
    const { data, error } = await this.admin
      .from("tasks")
      .select("*, task_assignees(user_id, profiles(id, email, display_name, avatar_url, created_at, updated_at))")
      .eq("id", taskId)
      .eq("workspace_id", workspaceId)
      .single();

    if (error || !data) {
      throw new ApiError(404, "TASK_NOT_FOUND", "Task not found");
    }
    return mapTask(data as TaskRow);
  }

  async register(input: RegisterInput): Promise<RegisterResult> {
    const { data, error } = await this.authClient.auth.signUp({
      email: input.email,
      password: input.password,
      options: {
        data: { display_name: input.displayName },
      },
    });

    if (error || !data.user) {
      const msg = error?.message ?? "Registration failed";
      const status = msg.toLowerCase().includes("already") ? 409 : 400;
      throw new ApiError(status, "REGISTER_FAILED", msg);
    }

    // Supabase Auth returns an obfuscated user with empty identities when email already exists
    if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new ApiError(
        409,
        "REGISTER_FAILED",
        "An account with this email already exists. Please sign in instead."
      );
    }

    const profile = await this.ensureProfileForAuthUser(
      {
        id: data.user.id,
        email: data.user.email ?? input.email,
        user_metadata: (data.user.user_metadata as Record<string, unknown> | undefined) ?? null,
      },
      input.displayName
    );
    if (!data.session) {
      return {
        confirmationRequired: true,
        message: "Account created. Please confirm your email before signing in.",
        user: profile,
      };
    }

    return {
      confirmationRequired: false,
      user: profile,
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token ?? null,
      expiresAt: data.session.expires_at ?? null,
    };
  }

  async login(input: LoginInput): Promise<AuthSessionResult> {
    const { data, error } = await this.authClient.auth.signInWithPassword({
      email: input.email,
      password: input.password,
    });

    if (error || !data.session || !data.user) {
      throw new ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }

    const profile = await this.ensureProfileForAuthUser({
      id: data.user.id,
      email: data.user.email ?? input.email,
      user_metadata: (data.user.user_metadata as Record<string, unknown> | undefined) ?? null,
    });
    return {
      user: profile,
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token ?? null,
      expiresAt: data.session.expires_at ?? null,
    };
  }

  async logout(accessToken: string): Promise<void> {
    await this.admin.auth.admin.signOut(accessToken).catch(() => undefined);
  }

  async authenticateUserId(accessToken: string): Promise<string> {
    const { data, error } = await this.admin.auth.getUser(accessToken);
    if (error || !data.user) {
      throw new ApiError(401, "UNAUTHORIZED", "Invalid or expired session");
    }
    return data.user.id;
  }

  async authenticate(accessToken: string): Promise<Profile> {
    const { data, error } = await this.admin.auth.getUser(accessToken);
    if (error || !data.user) {
      throw new ApiError(401, "UNAUTHORIZED", "Invalid or expired session");
    }
    return this.ensureProfileForAuthUser({
      id: data.user.id,
      email: data.user.email ?? null,
      user_metadata: (data.user.user_metadata as Record<string, unknown> | undefined) ?? null,
    });
  }

  async updateProfile(userId: string, input: UpdateProfileInput): Promise<Profile> {
    const updates: Record<string, unknown> = {};
    if (input.displayName !== undefined) updates.display_name = input.displayName;
    if (input.avatarUrl !== undefined) updates.avatar_url = input.avatarUrl;

    const { data, error } = await this.admin
      .from("profiles")
      .update(updates)
      .eq("id", userId)
      .select("*")
      .single();

    if (error || !data) {
      throw new ApiError(400, "PROFILE_UPDATE_FAILED", error?.message ?? "Could not update profile");
    }
    return mapProfile(data as ProfileRow);
  }

  async deleteAccount(
    userId: string,
    accessToken: string | null,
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
      const profile = await this.getProfileById(userId);

      // Re-authenticate with current password before destructive deletion
      const { data: reauthData, error: reauthErr } =
        await this.authClient.auth.signInWithPassword({
          email: profile.email,
          password: input.password,
        });

      if (reauthErr || !reauthData.user || reauthData.user.id !== userId) {
        throw new ApiError(401, "INVALID_PASSWORD", "Current password is incorrect");
      }

      if (reauthData.session?.access_token) {
        await this.admin.auth.admin
          .signOut(reauthData.session.access_token)
          .catch(() => undefined);
      }

      // Revoke active session before deleting auth user
      if (accessToken) {
        await this.admin.auth.admin
          .signOut(accessToken, "global")
          .catch(() => undefined);
      }

      // Deleting the auth user cascades to profiles -> trg_profiles_before_delete
      // executes prepare_account_deletion() atomically in the same DB transaction.
      const { error: deleteErr } = await this.admin.auth.admin.deleteUser(userId);
      if (deleteErr) {
        const msg = deleteErr.message.toLowerCase();
        if (!msg.includes("not found")) {
          throw new ApiError(
            500,
            "ACCOUNT_DELETE_FAILED",
            "Unable to delete account. Please try again."
          );
        }
      }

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

  async listUserWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
    const { data: myMemberships, error: memErr } = await this.admin
      .from("workspace_members")
      .select("workspace_id, role, joined_at")
      .eq("user_id", userId)
      .order("joined_at", { ascending: true });

    if (memErr) throw new ApiError(500, "DB_ERROR", memErr.message);
    const rows = (myMemberships ?? []) as Array<{
      workspace_id: string;
      role: "owner" | "partner";
      joined_at: string;
    }>;
    if (rows.length === 0) return [];

    const wsIds = rows.map((r) => r.workspace_id);
    const [{ data: wsRows, error: wsErr }, { data: allMemRows, error: allMemErr }] =
      await Promise.all([
        this.admin.from("workspaces").select("*").in("id", wsIds),
        this.admin.from("workspace_members").select("workspace_id").in("workspace_id", wsIds),
      ]);

    if (wsErr) throw new ApiError(500, "DB_ERROR", wsErr.message);
    if (allMemErr) throw new ApiError(500, "DB_ERROR", allMemErr.message);

    const wsById = new Map<string, Workspace>();
    for (const w of (wsRows ?? []) as WorkspaceRow[]) {
      wsById.set(w.id, mapWorkspace(w));
    }
    const countByWs = new Map<string, number>();
    for (const m of (allMemRows ?? []) as Array<{ workspace_id: string }>) {
      countByWs.set(m.workspace_id, (countByWs.get(m.workspace_id) ?? 0) + 1);
    }

    return rows
      .map((r) => {
        const ws = wsById.get(r.workspace_id);
        if (!ws) return null;
        return {
          workspace: ws,
          role: r.role,
          memberCount: countByWs.get(r.workspace_id) ?? 1,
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

    const { data, error } = await this.admin.rpc("create_workspace_with_owner", {
      p_name: normalized.name,
      p_user_id: userId,
    });

    const row = unwrapSingle(data as WorkspaceRow | WorkspaceRow[] | null);
    if (error || !row) {
      const msg = error?.message ?? "Failed to create workspace";
      const status = msg.toLowerCase().includes("already") ? 409 : 400;
      throw new ApiError(status, "WORKSPACE_CREATE_FAILED", msg);
    }

    const extraPatch: Record<string, unknown> = {};
    if (normalized.description !== undefined) extraPatch.description = normalized.description;
    if (normalized.avatarUrl !== undefined) extraPatch.avatar_url = normalized.avatarUrl;
    if (normalized.theme !== undefined) extraPatch.theme = normalized.theme;

    if (Object.keys(extraPatch).length > 0) {
      const { data: updated } = await this.admin
        .from("workspaces")
        .update(extraPatch)
        .eq("id", row.id)
        .select("*")
        .single();
      if (updated) {
        return mapWorkspace(updated as WorkspaceRow);
      }
    }
    return mapWorkspace(row);
  }

  async getCurrentWorkspaceId(userId: string): Promise<string | null> {
    const { data: membership, error: memErr } = await this.admin
      .from("workspace_members")
      .select("workspace_id")
      .eq("user_id", userId)
      .order("joined_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (memErr) {
      throw new ApiError(500, "DB_ERROR", memErr.message);
    }
    return membership ? (membership as { workspace_id: string }).workspace_id : null;
  }

  async getWorkspaceById(
    userId: string,
    workspaceId: string
  ): Promise<{ workspace: Workspace; members: WorkspaceMember[] }> {
    const membership = await this.getWorkspaceMembership(userId, workspaceId);
    if (!membership) {
      throw new ApiError(403, "FORBIDDEN", "You are not a member of this space");
    }

    const [{ data: ws, error: wsErr }, members] = await Promise.all([
      this.admin.from("workspaces").select("*").eq("id", workspaceId).single(),
      this.getWorkspaceMembers(workspaceId),
    ]);

    if (wsErr || !ws) {
      throw new ApiError(404, "WORKSPACE_NOT_FOUND", "Space not found");
    }

    return {
      workspace: mapWorkspace(ws as WorkspaceRow),
      members,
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

    const patch: Record<string, unknown> = {};
    if (input.name !== undefined) patch.name = input.name.trim();
    if (input.description !== undefined) patch.description = input.description ?? null;
    if (input.avatarUrl !== undefined) patch.avatar_url = input.avatarUrl ?? null;
    if (input.theme !== undefined) patch.theme = input.theme;

    const { data, error } = await this.admin
      .from("workspaces")
      .update(patch)
      .eq("id", workspaceId)
      .select("*")
      .single();

    if (error || !data) {
      throw new ApiError(400, "WORKSPACE_UPDATE_FAILED", error?.message ?? "Failed to update space");
    }
    return mapWorkspace(data as WorkspaceRow);
  }

  async deleteWorkspace(workspaceId: string, userId: string): Promise<void> {
    const membership = await this.getWorkspaceMembership(userId, workspaceId);
    if (!membership) throw new ApiError(403, "FORBIDDEN", "You are not a member of this space");
    if (membership.role !== "owner") {
      throw new ApiError(403, "FORBIDDEN", "Only a space owner can delete this space");
    }

    const { error } = await this.admin.from("workspaces").delete().eq("id", workspaceId);
    if (error) {
      throw new ApiError(500, "DB_ERROR", error.message);
    }
    void this.drainStorageCleanup(MEDIA_LIMITS.CLEANUP_BATCH_LIMIT).catch(() => undefined);
  }

  async leaveWorkspace(workspaceId: string, userId: string): Promise<void> {
    const members = await this.getWorkspaceMembers(workspaceId);
    const self = members.find((m) => m.userId === userId);
    if (!self) throw new ApiError(403, "FORBIDDEN", "You are not a member of this space");

    const remaining = members.filter((m) => m.userId !== userId);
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

    for (let attempt = 0; attempt < 3; attempt++) {
      const { error: delErr } = await this.admin
        .from("workspace_members")
        .delete()
        .eq("workspace_id", workspaceId)
        .eq("user_id", userId);
      if (!delErr) break;
      const isLockConflict =
        delErr.code === "55P03" || delErr.message.toLowerCase().includes("concurrent");
      if (isLockConflict && attempt < 2) {
        await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
        continue;
      }
      if (isLockConflict) {
        throw new ApiError(
          409,
          "CONCURRENT_MODIFICATION",
          "Another membership update is in progress. Please try again."
        );
      }
      throw new ApiError(500, "DB_ERROR", delErr.message);
    }

    // Also remove user from any conversations belonging to this space
    const { data: spaceConvs } = await this.admin
      .from("conversations")
      .select("id")
      .eq("workspace_id", workspaceId);
    const spaceConvIds = ((spaceConvs ?? []) as Array<{ id: string }>).map((c) => c.id);
    if (spaceConvIds.length > 0) {
      await this.admin
        .from("conversation_members")
        .delete()
        .in("conversation_id", spaceConvIds)
        .eq("user_id", userId);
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
    const members = await this.getWorkspaceMembers(workspaceId);
    const actor = members.find((m) => m.userId === actorId);
    if (!actor || actor.role !== "owner") {
      throw new ApiError(403, "FORBIDDEN", "Only a space owner can remove members");
    }
    const target = members.find((m) => m.userId === targetUserId);
    if (!target) {
      throw new ApiError(404, "MEMBER_NOT_FOUND", "Member not found in this space");
    }
    if (target.role === "owner") {
      throw new ApiError(403, "FORBIDDEN", "Cannot remove another space owner");
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      const { error } = await this.admin
        .from("workspace_members")
        .delete()
        .eq("workspace_id", workspaceId)
        .eq("user_id", targetUserId);
      if (!error) break;
      const isLockConflict =
        error.code === "55P03" || error.message.toLowerCase().includes("concurrent");
      if (isLockConflict && attempt < 2) {
        await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
        continue;
      }
      if (isLockConflict) {
        throw new ApiError(
          409,
          "CONCURRENT_MODIFICATION",
          "Another membership update is in progress. Please try again."
        );
      }
      throw new ApiError(500, "DB_ERROR", error.message);
    }

    const { data: spaceConvs } = await this.admin
      .from("conversations")
      .select("id")
      .eq("workspace_id", workspaceId);
    const spaceConvIds = ((spaceConvs ?? []) as Array<{ id: string }>).map((c) => c.id);
    if (spaceConvIds.length > 0) {
      await this.admin
        .from("conversation_members")
        .delete()
        .in("conversation_id", spaceConvIds)
        .eq("user_id", targetUserId);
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
    const members = await this.getWorkspaceMembers(workspaceId);
    const actor = members.find((m) => m.userId === actorId);
    if (!actor || actor.role !== "owner") {
      throw new ApiError(403, "FORBIDDEN", "Only a space owner can transfer ownership");
    }
    const target = members.find((m) => m.userId === targetUserId);
    if (!target) {
      throw new ApiError(404, "MEMBER_NOT_FOUND", "Target user is not a member of this space");
    }

    const { error: promoteErr } = await this.admin
      .from("workspace_members")
      .update({ role: "owner" })
      .eq("workspace_id", workspaceId)
      .eq("user_id", targetUserId);
    if (promoteErr) throw new ApiError(500, "DB_ERROR", promoteErr.message);

    const { error: demoteErr } = await this.admin
      .from("workspace_members")
      .update({ role: "partner" })
      .eq("workspace_id", workspaceId)
      .eq("user_id", actorId);
    if (demoteErr) throw new ApiError(500, "DB_ERROR", demoteErr.message);

    return this.getWorkspaceMembers(workspaceId);
  }

  async getWorkspaceMembership(userId: string, workspaceId: string): Promise<WorkspaceMember | null> {
    const { data, error } = await this.admin
      .from("workspace_members")
      .select("*, profiles(*)")
      .eq("workspace_id", workspaceId)
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      throw new ApiError(500, "DB_ERROR", error.message);
    }
    return data ? mapMember(data as MemberRow) : null;
  }

  async getWorkspaceMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    const { data, error } = await this.admin
      .from("workspace_members")
      .select("*, profiles(*)")
      .eq("workspace_id", workspaceId)
      .order("joined_at", { ascending: true });

    if (error) {
      throw new ApiError(500, "DB_ERROR", error.message);
    }
    return (data ?? []).map((r) => mapMember(r as MemberRow));
  }

  async createInviteCode(
    workspaceId: string,
    userId: string,
    codeHash: string,
    expiresAt: string
  ): Promise<void> {
    const members = await this.getWorkspaceMembers(workspaceId);
    if (members.length >= WORKSPACE_LIMITS.MAX_MEMBERS) {
      throw new ApiError(
        409,
        "WORKSPACE_FULL",
        `Space already has the maximum of ${WORKSPACE_LIMITS.MAX_MEMBERS} members`
      );
    }

    // Invalidate previous unused codes from this workspace so only the newest active code remains valid
    await this.admin
      .from("invite_codes")
      .update({ used_at: new Date().toISOString(), used_by: userId })
      .eq("workspace_id", workspaceId)
      .is("used_at", null);

    const { error } = await this.admin.from("invite_codes").insert({
      workspace_id: workspaceId,
      created_by: userId,
      code_hash: codeHash,
      expires_at: expiresAt,
    });

    if (error) {
      throw new ApiError(500, "INVITE_CREATE_FAILED", error.message);
    }
  }

  async redeemInviteCode(codeHash: string, userId: string): Promise<Workspace> {
    const { data, error } = await this.admin.rpc("redeem_invite_code", {
      p_code_hash: codeHash,
      p_user_id: userId,
    });

    const row = unwrapSingle(data as WorkspaceRow | WorkspaceRow[] | null);
    if (error || !row) {
      const msg = error?.message ?? "Invalid invitation code";
      const lower = msg.toLowerCase();
      if (lower.includes("expired")) {
        throw new ApiError(410, "INVITE_EXPIRED", msg);
      }
      if (lower.includes("already been used")) {
        throw new ApiError(409, "INVITE_USED", msg);
      }
      if (
        lower.includes("full") ||
        lower.includes("8 members") ||
        lower.includes("2 members") ||
        lower.includes("already belong") ||
        lower.includes("already a member")
      ) {
        throw new ApiError(409, "WORKSPACE_FULL", msg);
      }
      throw new ApiError(400, "INVALID_INVITE_CODE", msg);
    }

    return mapWorkspace(row);
  }

  async listTasks(workspaceId: string, filters: TaskQueryFilters): Promise<PaginatedResponse<Task>> {
    const today = todayIsoDate();

    // Fast SQL-paginated path when assigneeId and priority-weight sort are not required
    const canPaginateInSql =
      !filters.assigneeId &&
      filters.sortBy !== "priority";

    if (canPaginateInSql) {
      let query = this.admin
        .from("tasks")
        .select(
          "*, task_assignees(user_id, profiles(id, email, display_name, avatar_url, created_at, updated_at))",
          { count: "exact" }
        )
        .eq("workspace_id", workspaceId);

      if (filters.status) {
        query = query.eq("status", filters.status);
      }
      if (filters.priority) {
        query = query.eq("priority", filters.priority);
      }
      if (filters.category) {
        query = query.ilike("category", filters.category);
      }
      if (filters.dueFilter && filters.dueFilter !== "all") {
        if (filters.dueFilter === "today") {
          query = query.eq("due_date", today);
        } else if (filters.dueFilter === "upcoming") {
          query = query.eq("status", "pending").gt("due_date", today);
        } else if (filters.dueFilter === "overdue") {
          query = query.eq("status", "pending").lt("due_date", today);
        }
      }
      if (filters.search) {
        const sanitized = filters.search.trim().replace(/[,%()]/g, "");
        if (sanitized.length > 0) {
          query = query.or(
            `title.ilike.%${sanitized}%,description.ilike.%${sanitized}%,notes.ilike.%${sanitized}%`
          );
        }
      }

      const ascending = filters.sortOrder !== "desc";
      if (filters.sortBy === "due_date") {
        query = query.order("due_date", { ascending, nullsFirst: false });
      } else {
        query = query.order("created_at", { ascending });
      }

      const offset = (filters.page - 1) * filters.limit;
      const { data, count, error } = await query.range(offset, offset + filters.limit - 1);
      if (error) {
        throw new ApiError(500, "DB_ERROR", error.message);
      }

      const total = count ?? 0;
      return {
        data: (data ?? []).map((r) => mapTask(r as TaskRow)),
        pagination: {
          page: filters.page,
          limit: filters.limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / filters.limit)),
        },
      };
    }

    const { data, error } = await this.admin
      .from("tasks")
      .select("*, task_assignees(user_id, profiles(id, email, display_name, avatar_url, created_at, updated_at))")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(1000);

    if (error) {
      throw new ApiError(500, "DB_ERROR", error.message);
    }

    let items = (data ?? []).map((r) => mapTask(r as TaskRow));

    if (filters.status) {
      items = items.filter((t) => t.status === filters.status);
    }
    if (filters.priority) {
      items = items.filter((t) => t.priority === filters.priority);
    }
    if (filters.category) {
      items = items.filter((t) => t.category.toLowerCase() === filters.category!.toLowerCase());
    }
    if (filters.assigneeId) {
      items = items.filter((t) => t.assignees.some((a) => a.userId === filters.assigneeId));
    }
    if (filters.dueFilter && filters.dueFilter !== "all") {
      if (filters.dueFilter === "today") {
        items = items.filter((t) => t.dueDate === today);
      } else if (filters.dueFilter === "upcoming") {
        items = items.filter((t) => t.status === "pending" && t.dueDate !== null && t.dueDate > today);
      } else if (filters.dueFilter === "overdue") {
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

    const priorityWeight: Record<TaskPriority, number> = { high: 3, medium: 2, low: 1 };
    const dir = filters.sortOrder === "desc" ? -1 : 1;
    items.sort((a, b) => {
      if (filters.sortBy === "priority") {
        return (priorityWeight[a.priority] - priorityWeight[b.priority]) * dir;
      }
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
    const paged = items.slice(offset, offset + filters.limit);

    return {
      data: paged,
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
    const { data, error } = await this.admin
      .from("tasks")
      .select("*, task_assignees(user_id, profiles(id, email, display_name, avatar_url, created_at, updated_at))")
      .eq("id", taskId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();

    if (error) {
      throw new ApiError(500, "DB_ERROR", error.message);
    }
    if (!data) return null;

    const { data: commentsRaw, error: cErr } = await this.admin
      .from("task_comments")
      .select("*, profiles(display_name)")
      .eq("task_id", taskId)
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: true });

    if (cErr) {
      throw new ApiError(500, "DB_ERROR", cErr.message);
    }

    const comments: TaskComment[] = (commentsRaw ?? []).map(
      (c: {
        id: string;
        task_id: string;
        workspace_id: string;
        author_id: string | null;
        body: string;
        created_at: string;
        profiles?: { display_name: string } | Array<{ display_name: string }> | null;
      }) => ({
        id: c.id,
        taskId: c.task_id,
        workspaceId: c.workspace_id,
        authorId: c.author_id,
        authorName: c.author_id ? (unwrapSingle(c.profiles)?.display_name ?? "Former member") : "Former member",
        body: c.body,
        createdAt: c.created_at,
      })
    );

    return {
      task: mapTask(data as TaskRow),
      comments,
    };
  }

  async createTask(workspaceId: string, userId: string, input: CreateTaskInput): Promise<Task> {
    const validAssignees = await this.ensureValidAssignees(workspaceId, input.assigneeIds ?? []);

    const { data, error } = await this.admin
      .from("tasks")
      .insert({
        workspace_id: workspaceId,
        created_by: userId,
        title: input.title,
        description: input.description ?? null,
        notes: input.notes ?? null,
        priority: input.priority ?? "medium",
        category: input.category ?? "Home",
        due_date: input.dueDate ?? null,
        due_time: input.dueTime ?? null,
        recurrence: input.recurrence ?? null,
      })
      .select("id")
      .single();

    if (error || !data) {
      throw new ApiError(400, "TASK_CREATE_FAILED", error?.message ?? "Could not create task");
    }

    const taskId = (data as { id: string }).id;
    if (validAssignees.length > 0) {
      const { error: aErr } = await this.admin.from("task_assignees").insert(
        validAssignees.map((uid) => ({ task_id: taskId, user_id: uid }))
      );
      if (aErr) {
        await this.admin.from("tasks").delete().eq("id", taskId).eq("workspace_id", workspaceId);
        throw new ApiError(400, "ASSIGNEE_FAILED", aErr.message);
      }
    }

    await this.logActivity({
      workspaceId,
      actorId: userId,
      action: "task_created",
      entityType: "task",
      entityId: taskId,
      summary: `Created task "${input.title}"`,
    });

    return this.fetchTaskWithAssignees(workspaceId, taskId);
  }

  async updateTask(
    workspaceId: string,
    userId: string,
    taskId: string,
    input: UpdateTaskInput
  ): Promise<Task> {
    const existing = await this.fetchTaskWithAssignees(workspaceId, taskId);
    const updates: Record<string, unknown> = {};

    if (input.title !== undefined) updates.title = input.title;
    if (input.description !== undefined) updates.description = input.description;
    if (input.notes !== undefined) updates.notes = input.notes;
    if (input.priority !== undefined) updates.priority = input.priority;
    if (input.category !== undefined) updates.category = input.category;
    if (input.dueDate !== undefined) updates.due_date = input.dueDate;
    if (input.dueTime !== undefined) updates.due_time = input.dueTime;
    if (input.recurrence !== undefined) updates.recurrence = input.recurrence;
    if (input.status !== undefined) {
      updates.status = input.status;
      if (input.status === "completed") {
        updates.completed_at = new Date().toISOString();
        updates.completed_by = userId;
      } else {
        updates.completed_at = null;
        updates.completed_by = null;
      }
    }

    if (Object.keys(updates).length > 0) {
      const { error } = await this.admin
        .from("tasks")
        .update(updates)
        .eq("id", taskId)
        .eq("workspace_id", workspaceId);

      if (error) {
        throw new ApiError(400, "TASK_UPDATE_FAILED", error.message);
      }
    }

    if (input.assigneeIds !== undefined) {
      const validAssignees = await this.ensureValidAssignees(workspaceId, input.assigneeIds);
      await this.admin.from("task_assignees").delete().eq("task_id", taskId);
      if (validAssignees.length > 0) {
        const { error: aErr } = await this.admin
          .from("task_assignees")
          .insert(validAssignees.map((uid) => ({ task_id: taskId, user_id: uid })));
        if (aErr) {
          throw new ApiError(400, "ASSIGNEE_FAILED", aErr.message);
        }
      }
    }

    await this.logActivity({
      workspaceId,
      actorId: userId,
      action: "task_edited",
      entityType: "task",
      entityId: taskId,
      summary: `Updated task "${input.title ?? existing.title}"`,
    });

    return this.fetchTaskWithAssignees(workspaceId, taskId);
  }

  async deleteTask(workspaceId: string, userId: string, taskId: string): Promise<void> {
    const existing = await this.fetchTaskWithAssignees(workspaceId, taskId);
    const { error } = await this.admin
      .from("tasks")
      .delete()
      .eq("id", taskId)
      .eq("workspace_id", workspaceId);

    if (error) {
      throw new ApiError(400, "TASK_DELETE_FAILED", error.message);
    }

    await this.logActivity({
      workspaceId,
      actorId: userId,
      action: "task_deleted",
      entityType: "task",
      entityId: null,
      summary: `Deleted task "${existing.title}"`,
    });
  }

  async setTaskCompletion(
    workspaceId: string,
    userId: string,
    taskId: string,
    completed: boolean
  ): Promise<Task> {
    const existing = await this.fetchTaskWithAssignees(workspaceId, taskId);
    const { error } = await this.admin
      .from("tasks")
      .update({
        status: completed ? "completed" : "pending",
        completed_at: completed ? new Date().toISOString() : null,
        completed_by: completed ? userId : null,
      })
      .eq("id", taskId)
      .eq("workspace_id", workspaceId);

    if (error) {
      throw new ApiError(400, "TASK_COMPLETE_FAILED", error.message);
    }

    await this.logActivity({
      workspaceId,
      actorId: userId,
      action: completed ? "task_completed" : "task_reopened",
      entityType: "task",
      entityId: taskId,
      summary: completed
        ? `Completed task "${existing.title}"`
        : `Reopened task "${existing.title}"`,
    });

    return this.fetchTaskWithAssignees(workspaceId, taskId);
  }

  async addTaskComment(
    workspaceId: string,
    userId: string,
    taskId: string,
    body: string
  ): Promise<TaskComment> {
    await this.fetchTaskWithAssignees(workspaceId, taskId);
    const profile = await this.getProfileById(userId);

    const { data, error } = await this.admin
      .from("task_comments")
      .insert({
        task_id: taskId,
        workspace_id: workspaceId,
        author_id: userId,
        body,
      })
      .select("*")
      .single();

    if (error || !data) {
      throw new ApiError(400, "COMMENT_CREATE_FAILED", error?.message ?? "Could not post comment");
    }

    const row = data as {
      id: string;
      task_id: string;
      workspace_id: string;
      author_id: string;
      body: string;
      created_at: string;
    };

    return {
      id: row.id,
      taskId: row.task_id,
      workspaceId: row.workspace_id,
      authorId: row.author_id,
      authorName: profile.displayName,
      body: row.body,
      createdAt: row.created_at,
    };
  }

  async listCalendarEvents(
    workspaceId: string,
    range?: { from?: string; to?: string }
  ): Promise<{ events: CalendarEvent[]; tasks: Task[] }> {
    let evQuery = this.admin
      .from("calendar_events")
      .select("*")
      .eq("workspace_id", workspaceId)
      .order("event_date", { ascending: true });

    let taskQuery = this.admin
      .from("tasks")
      .select("*, task_assignees(user_id, profiles(id, email, display_name, avatar_url, created_at, updated_at))")
      .eq("workspace_id", workspaceId)
      .not("due_date", "is", null)
      .order("due_date", { ascending: true });

    if (range?.from) {
      evQuery = evQuery.gte("event_date", range.from);
      taskQuery = taskQuery.gte("due_date", range.from);
    }
    if (range?.to) {
      evQuery = evQuery.lte("event_date", range.to);
      taskQuery = taskQuery.lte("due_date", range.to);
    }

    const [{ data: evData, error: evErr }, { data: tData, error: tErr }] = await Promise.all([
      evQuery,
      taskQuery,
    ]);

    if (evErr) throw new ApiError(500, "DB_ERROR", evErr.message);
    if (tErr) throw new ApiError(500, "DB_ERROR", tErr.message);

    const events: CalendarEvent[] = (evData ?? []).map(
      (e: {
        id: string;
        workspace_id: string;
        created_by: string | null;
        title: string;
        description: string | null;
        event_date: string;
        start_time: string | null;
        end_time: string | null;
        location: string | null;
        all_day: boolean;
        created_at: string;
        updated_at: string;
      }) => ({
        id: e.id,
        workspaceId: e.workspace_id,
        createdBy: e.created_by,
        title: e.title,
        description: e.description,
        eventDate: e.event_date,
        startTime: e.start_time,
        endTime: e.end_time,
        location: e.location,
        allDay: e.all_day,
        createdAt: e.created_at,
        updatedAt: e.updated_at,
      })
    );

    return {
      events,
      tasks: (tData ?? []).map((r) => mapTask(r as TaskRow)),
    };
  }

  async createCalendarEvent(
    workspaceId: string,
    userId: string,
    input: CreateCalendarEventInput
  ): Promise<CalendarEvent> {
    const { data, error } = await this.admin
      .from("calendar_events")
      .insert({
        workspace_id: workspaceId,
        created_by: userId,
        title: input.title,
        description: input.description ?? null,
        event_date: input.eventDate,
        start_time: input.startTime ?? null,
        end_time: input.endTime ?? null,
        location: input.location ?? null,
        all_day: input.allDay ?? false,
      })
      .select("*")
      .single();

    if (error || !data) {
      throw new ApiError(400, "EVENT_CREATE_FAILED", error?.message ?? "Could not create event");
    }

    const e = data as {
      id: string;
      workspace_id: string;
      created_by: string;
      title: string;
      description: string | null;
      event_date: string;
      start_time: string | null;
      end_time: string | null;
      location: string | null;
      all_day: boolean;
      created_at: string;
      updated_at: string;
    };

    await this.logActivity({
      workspaceId,
      actorId: userId,
      action: "event_created",
      entityType: "event",
      entityId: e.id,
      summary: `Scheduled event "${e.title}" on ${e.event_date}`,
    });

    return {
      id: e.id,
      workspaceId: e.workspace_id,
      createdBy: e.created_by,
      title: e.title,
      description: e.description,
      eventDate: e.event_date,
      startTime: e.start_time,
      endTime: e.end_time,
      location: e.location,
      allDay: e.all_day,
      createdAt: e.created_at,
      updatedAt: e.updated_at,
    };
  }

  async updateCalendarEvent(
    workspaceId: string,
    userId: string,
    eventId: string,
    input: UpdateCalendarEventInput
  ): Promise<CalendarEvent> {
    const updates: Record<string, unknown> = {};
    if (input.title !== undefined) updates.title = input.title;
    if (input.description !== undefined) updates.description = input.description;
    if (input.eventDate !== undefined) updates.event_date = input.eventDate;
    if (input.startTime !== undefined) updates.start_time = input.startTime;
    if (input.endTime !== undefined) updates.end_time = input.endTime;
    if (input.location !== undefined) updates.location = input.location;
    if (input.allDay !== undefined) updates.all_day = input.allDay;

    const { data, error } = await this.admin
      .from("calendar_events")
      .update(updates)
      .eq("id", eventId)
      .eq("workspace_id", workspaceId)
      .select("*")
      .single();

    if (error || !data) {
      throw new ApiError(404, "EVENT_NOT_FOUND", error?.message ?? "Calendar event not found");
    }

    const e = data as {
      id: string;
      workspace_id: string;
      created_by: string;
      title: string;
      description: string | null;
      event_date: string;
      start_time: string | null;
      end_time: string | null;
      location: string | null;
      all_day: boolean;
      created_at: string;
      updated_at: string;
    };

    await this.logActivity({
      workspaceId,
      actorId: userId,
      action: "event_edited",
      entityType: "event",
      entityId: e.id,
      summary: `Updated event "${e.title}"`,
    });

    return {
      id: e.id,
      workspaceId: e.workspace_id,
      createdBy: e.created_by,
      title: e.title,
      description: e.description,
      eventDate: e.event_date,
      startTime: e.start_time,
      endTime: e.end_time,
      location: e.location,
      allDay: e.all_day,
      createdAt: e.created_at,
      updatedAt: e.updated_at,
    };
  }

  async deleteCalendarEvent(workspaceId: string, userId: string, eventId: string): Promise<void> {
    const { data: existing } = await this.admin
      .from("calendar_events")
      .select("title")
      .eq("id", eventId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();

    if (!existing) {
      throw new ApiError(404, "EVENT_NOT_FOUND", "Calendar event not found");
    }

    const { error } = await this.admin
      .from("calendar_events")
      .delete()
      .eq("id", eventId)
      .eq("workspace_id", workspaceId);

    if (error) {
      throw new ApiError(400, "EVENT_DELETE_FAILED", error.message);
    }

    await this.logActivity({
      workspaceId,
      actorId: userId,
      action: "event_deleted",
      entityType: "event",
      entityId: null,
      summary: `Removed event "${(existing as { title: string }).title}"`,
    });
  }

  async listReminders(workspaceId: string): Promise<Reminder[]> {
    const { data, error } = await this.admin
      .from("reminders")
      .select("*")
      .eq("workspace_id", workspaceId)
      .order("remind_at", { ascending: true });

    if (error) throw new ApiError(500, "DB_ERROR", error.message);

    return (data ?? []).map(
      (r: {
        id: string;
        workspace_id: string;
        task_id: string | null;
        created_by: string | null;
        title: string;
        remind_at: string;
        is_triggered: boolean;
        created_at: string;
        updated_at: string;
      }) => ({
        id: r.id,
        workspaceId: r.workspace_id,
        taskId: r.task_id,
        createdBy: r.created_by,
        title: r.title,
        remindAt: r.remind_at,
        isTriggered: r.is_triggered,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })
    );
  }

  async createReminder(
    workspaceId: string,
    userId: string,
    input: CreateReminderInput
  ): Promise<Reminder> {
    if (input.taskId) {
      await this.fetchTaskWithAssignees(workspaceId, input.taskId);
    }

    const { data, error } = await this.admin
      .from("reminders")
      .insert({
        workspace_id: workspaceId,
        task_id: input.taskId ?? null,
        created_by: userId,
        title: input.title,
        remind_at: input.remindAt,
      })
      .select("*")
      .single();

    if (error || !data) {
      throw new ApiError(400, "REMINDER_CREATE_FAILED", error?.message ?? "Could not create reminder");
    }

    const r = data as {
      id: string;
      workspace_id: string;
      task_id: string | null;
      created_by: string;
      title: string;
      remind_at: string;
      is_triggered: boolean;
      created_at: string;
      updated_at: string;
    };

    // Create in-app notifications for workspace members
    const members = await this.getWorkspaceMembers(workspaceId);
    if (members.length > 0) {
      await this.admin.from("notifications").insert(
        members.map((m) => ({
          workspace_id: workspaceId,
          user_id: m.userId,
          title: "Reminder scheduled",
          body: `${r.title} (${new Date(r.remind_at).toLocaleString()})`,
          link: "/notifications",
        }))
      );
    }

    await this.logActivity({
      workspaceId,
      actorId: userId,
      action: "reminder_created",
      entityType: "reminder",
      entityId: r.id,
      summary: `Set reminder "${r.title}"`,
    });

    return {
      id: r.id,
      workspaceId: r.workspace_id,
      taskId: r.task_id,
      createdBy: r.created_by,
      title: r.title,
      remindAt: r.remind_at,
      isTriggered: r.is_triggered,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  async updateReminder(
    workspaceId: string,
    _userId: string,
    reminderId: string,
    input: UpdateReminderInput
  ): Promise<Reminder> {
    const updates: Record<string, unknown> = {};
    if (input.title !== undefined) updates.title = input.title;
    if (input.remindAt !== undefined) updates.remind_at = input.remindAt;
    if (input.isTriggered !== undefined) updates.is_triggered = input.isTriggered;

    const { data, error } = await this.admin
      .from("reminders")
      .update(updates)
      .eq("id", reminderId)
      .eq("workspace_id", workspaceId)
      .select("*")
      .single();

    if (error || !data) {
      throw new ApiError(404, "REMINDER_NOT_FOUND", error?.message ?? "Reminder not found");
    }

    const r = data as {
      id: string;
      workspace_id: string;
      task_id: string | null;
      created_by: string;
      title: string;
      remind_at: string;
      is_triggered: boolean;
      created_at: string;
      updated_at: string;
    };

    return {
      id: r.id,
      workspaceId: r.workspace_id,
      taskId: r.task_id,
      createdBy: r.created_by,
      title: r.title,
      remindAt: r.remind_at,
      isTriggered: r.is_triggered,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  async deleteReminder(workspaceId: string, _userId: string, reminderId: string): Promise<void> {
    const { data: existing } = await this.admin
      .from("reminders")
      .select("id")
      .eq("id", reminderId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();

    if (!existing) {
      throw new ApiError(404, "REMINDER_NOT_FOUND", "Reminder not found");
    }

    const { error } = await this.admin
      .from("reminders")
      .delete()
      .eq("id", reminderId)
      .eq("workspace_id", workspaceId);

    if (error) {
      throw new ApiError(400, "REMINDER_DELETE_FAILED", error.message);
    }
  }

  async listNotifications(
    workspaceId: string,
    userId: string,
    page: number,
    limit: number
  ): Promise<PaginatedResponse<NotificationItem>> {
    const offset = (page - 1) * limit;
    const { data, count, error } = await this.admin
      .from("notifications")
      .select("*", { count: "exact" })
      .eq("workspace_id", workspaceId)
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) throw new ApiError(500, "DB_ERROR", error.message);

    const total = count ?? 0;
    return {
      data: (data ?? []).map(
        (n: {
          id: string;
          workspace_id: string;
          user_id: string;
          title: string;
          body: string;
          link: string | null;
          is_read: boolean;
          created_at: string;
        }) => ({
          id: n.id,
          workspaceId: n.workspace_id,
          userId: n.user_id,
          title: n.title,
          body: n.body,
          link: n.link,
          isRead: n.is_read,
          createdAt: n.created_at,
        })
      ),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async markNotificationRead(
    workspaceId: string,
    userId: string,
    notificationId: string,
    isRead: boolean
  ): Promise<NotificationItem> {
    const { data, error } = await this.admin
      .from("notifications")
      .update({ is_read: isRead })
      .eq("id", notificationId)
      .eq("workspace_id", workspaceId)
      .eq("user_id", userId)
      .select("*")
      .single();

    if (error || !data) {
      throw new ApiError(404, "NOTIFICATION_NOT_FOUND", "Notification not found");
    }

    const n = data as {
      id: string;
      workspace_id: string;
      user_id: string;
      title: string;
      body: string;
      link: string | null;
      is_read: boolean;
      created_at: string;
    };

    return {
      id: n.id,
      workspaceId: n.workspace_id,
      userId: n.user_id,
      title: n.title,
      body: n.body,
      link: n.link,
      isRead: n.is_read,
      createdAt: n.created_at,
    };
  }

  async markAllNotificationsRead(
    workspaceId: string,
    userId: string
  ): Promise<{ updatedCount: number }> {
    const { data, error } = await this.admin
      .from("notifications")
      .update({ is_read: true })
      .eq("workspace_id", workspaceId)
      .eq("user_id", userId)
      .eq("is_read", false)
      .select("id");

    if (error) throw new ApiError(500, "DB_ERROR", error.message);
    return { updatedCount: data?.length ?? 0 };
  }

  async listActivity(
    workspaceId: string,
    page: number,
    limit: number
  ): Promise<PaginatedResponse<ActivityLog>> {
    const offset = (page - 1) * limit;
    const { data, count, error } = await this.admin
      .from("activity_logs")
      .select("*, profiles(display_name)", { count: "exact" })
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) throw new ApiError(500, "DB_ERROR", error.message);

    const total = count ?? 0;
    return {
      data: (data ?? []).map(
        (a: {
          id: string;
          workspace_id: string;
          actor_id: string | null;
          action: ActivityAction;
          entity_type: ActivityLog["entityType"];
          entity_id: string | null;
          summary: string;
          metadata: Record<string, unknown>;
          created_at: string;
          profiles?: { display_name: string } | Array<{ display_name: string }> | null;
        }) => ({
          id: a.id,
          workspaceId: a.workspace_id,
          actorId: a.actor_id,
          actorName: a.actor_id ? (unwrapSingle(a.profiles)?.display_name ?? "Former member") : "Former member",
          action: a.action,
          entityType: a.entity_type,
          entityId: a.entity_id,
          summary: a.summary,
          metadata: a.metadata ?? {},
          createdAt: a.created_at,
        })
      ),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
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
    await this.admin.from("activity_logs").insert({
      workspace_id: params.workspaceId,
      actor_id: params.actorId,
      action: params.action,
      entity_type: params.entityType,
      entity_id: params.entityId,
      summary: params.summary,
      metadata: params.metadata ?? {},
    });
  }

  async getWeeklyAnalytics(workspaceId: string): Promise<WeeklyAnalytics> {
    const { data, error } = await this.admin
      .from("tasks")
      .select("id, status, priority, due_date, completed_at, created_at")
      .eq("workspace_id", workspaceId);

    if (error) throw new ApiError(500, "DB_ERROR", error.message);

    const rows = (data ?? []) as Array<{
      id: string;
      status: "pending" | "completed";
      priority: TaskPriority;
      due_date: string | null;
      completed_at: string | null;
      created_at: string;
    }>;

    const today = todayIsoDate();
    const totalTasks = rows.length;
    const completedTasks = rows.filter((r) => r.status === "completed").length;
    const pendingTasks = rows.filter((r) => r.status === "pending").length;
    const overdueTasks = rows.filter(
      (r) => r.status === "pending" && r.due_date !== null && r.due_date < today
    ).length;
    const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

    // Build last 6 weeks buckets
    const currentWeekStart = getWeekStart(new Date());
    const weeks: Array<{ startMs: number; endMs: number; weekLabel: string; completed: number; created: number }> = [];
    for (let i = 5; i >= 0; i--) {
      const start = new Date(currentWeekStart);
      start.setUTCDate(start.getUTCDate() - i * 7);
      const end = new Date(start);
      end.setUTCDate(end.getUTCDate() + 7);
      const label = start.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
      weeks.push({
        startMs: start.getTime(),
        endMs: end.getTime(),
        weekLabel: label,
        completed: 0,
        created: 0,
      });
    }

    for (const r of rows) {
      const createdMs = Date.parse(r.created_at);
      const completedMs = r.completed_at ? Date.parse(r.completed_at) : null;
      for (const w of weeks) {
        if (createdMs >= w.startMs && createdMs < w.endMs) w.created++;
        if (completedMs !== null && completedMs >= w.startMs && completedMs < w.endMs) w.completed++;
      }
    }

    const priorityDistribution: Array<{ priority: TaskPriority; count: number }> = [
      { priority: "high", count: rows.filter((r) => r.priority === "high").length },
      { priority: "medium", count: rows.filter((r) => r.priority === "medium").length },
      { priority: "low", count: rows.filter((r) => r.priority === "low").length },
    ];

    return {
      summary: {
        totalTasks,
        completedTasks,
        pendingTasks,
        overdueTasks,
        completionRate,
      },
      weeklyCompletions: weeks.map(({ weekLabel, completed, created }) => ({
        weekLabel,
        completed,
        created,
      })),
      priorityDistribution,
    };
  }

  // ==========================================================================
  // Chat & Conversations (Phase C)
  // ==========================================================================

  private async fetchChatProfilesMap(userIds: string[]): Promise<Map<string, ChatProfileSummary>> {
    const unique = Array.from(new Set(userIds.filter(Boolean)));
    const map = new Map<string, ChatProfileSummary>();
    if (unique.length === 0) return map;

    const { data, error } = await this.admin
      .from("profiles")
      .select("id, email, display_name, avatar_url, privacy_prefs")
      .in("id", unique);

    if (error) throw new ApiError(500, "DB_ERROR", error.message);
    for (const row of (data ?? []) as ChatProfileSummary[]) {
      map.set(row.id, row);
    }
    return map;
  }

  private async hydrateMessagesBatch(
    rows: MessageRow[],
    profileMapOverride?: Map<string, ChatProfileSummary>
  ): Promise<ChatMessage[]> {
    if (rows.length === 0) return [];

    const replyIds = Array.from(
      new Set(rows.map((r) => r.reply_to_id).filter((id): id is string => Boolean(id)))
    );
    const replyMap = new Map<string, Pick<MessageRow, "id" | "sender_id" | "body" | "deleted_at">>();
    if (replyIds.length > 0) {
      const { data: replyRows, error: replyErr } = await this.admin
        .from("messages")
        .select("id, sender_id, body, deleted_at")
        .in("id", replyIds);
      if (replyErr) throw new ApiError(500, "DB_ERROR", replyErr.message);
      for (const rr of (replyRows ?? []) as Array<
        Pick<MessageRow, "id" | "sender_id" | "body" | "deleted_at">
      >) {
        replyMap.set(rr.id, rr);
      }
    }

    const neededUserIds = new Set<string>();
    for (const r of rows) {
      if (r.sender_id) neededUserIds.add(r.sender_id);
    }
    for (const rr of replyMap.values()) {
      if (rr.sender_id) neededUserIds.add(rr.sender_id);
    }

    const profileMap =
      profileMapOverride && Array.from(neededUserIds).every((id) => profileMapOverride.has(id))
        ? profileMapOverride
        : await this.fetchChatProfilesMap(Array.from(neededUserIds));

    const nonDeletedIds = rows.filter((r) => !r.deleted_at).map((r) => r.id);
    const attachmentsByMsg = new Map<string, ChatAttachment[]>();
    if (nonDeletedIds.length > 0) {
      const { data: attRows, error: attErr } = await this.admin
        .from("message_attachments")
        .select(
          "id, message_id, media_id, media_items:media_id(id, kind, mime_type, file_name, file_size_bytes)"
        )
        .in("message_id", nonDeletedIds);
      if (attErr) throw new ApiError(500, "DB_ERROR", attErr.message);
      for (const ar of (attRows ?? []) as unknown as Array<{
        id: string;
        message_id: string;
        media_id: string;
        media_items: {
          id: string;
          kind: MediaKind;
          mime_type: string;
          file_name: string;
          file_size_bytes: number;
        } | null;
      }>) {
        if (!ar.media_items) continue;
        const list = attachmentsByMsg.get(ar.message_id) ?? [];
        list.push({
          id: ar.id,
          mediaId: ar.media_id,
          kind: ar.media_items.kind,
          mimeType: ar.media_items.mime_type,
          fileName: ar.media_items.file_name,
          fileSizeBytes: ar.media_items.file_size_bytes,
        });
        attachmentsByMsg.set(ar.message_id, list);
      }
    }

    return rows.map((r) => {
      const sender = r.sender_id ? profileMap.get(r.sender_id) ?? null : null;
      const replyTarget = r.reply_to_id ? replyMap.get(r.reply_to_id) ?? null : null;
      const replySender = replyTarget?.sender_id ? profileMap.get(replyTarget.sender_id) ?? null : null;

      const replyTo: ChatMessageReplyPreview | null = replyTarget
        ? {
            id: replyTarget.id,
            senderId: replyTarget.sender_id,
            senderName: replyTarget.sender_id
              ? (replySender?.display_name ?? "Former member")
              : "Former member",
            body: replyTarget.deleted_at ? null : replyTarget.body,
            deletedAt: replyTarget.deleted_at,
          }
        : null;

      const atts = r.deleted_at ? [] : (attachmentsByMsg.get(r.id) ?? []);

      return {
        id: r.id,
        conversationId: r.conversation_id,
        senderId: r.sender_id,
        senderName: r.sender_id ? (sender?.display_name ?? "Former member") : "Former member",
        senderAvatarUrl: r.sender_id ? (sender?.avatar_url ?? null) : null,
        replyToId: r.reply_to_id,
        replyTo,
        body: r.deleted_at ? null : r.body,
        deletedAt: r.deleted_at,
        ...(atts.length > 0 ? { attachments: atts } : {}),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };
    });
  }

  private async computeConversationUnreadCount(
    conversationId: string,
    userId: string,
    watermark: string
  ): Promise<number> {
    const { count, error } = await this.admin
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("conversation_id", conversationId)
      .is("deleted_at", null)
      .or(`sender_id.is.null,sender_id.neq.${userId}`)
      .gt("created_at", watermark);

    if (error) throw new ApiError(500, "DB_ERROR", error.message);
    return count ?? 0;
  }

  private async requireSupabaseConversationMembership(
    conversationId: string,
    userId: string,
    workspaceId?: string
  ): Promise<{ conv: ConversationRow; member: ConversationMemberRow }> {
    const [convRes, memRes] = await Promise.all([
      this.admin.from("conversations").select("*").eq("id", conversationId).maybeSingle(),
      this.admin
        .from("conversation_members")
        .select("*")
        .eq("conversation_id", conversationId)
        .eq("user_id", userId)
        .maybeSingle(),
    ]);

    if (convRes.error) throw new ApiError(500, "DB_ERROR", convRes.error.message);
    if (!convRes.data) {
      throw new ApiError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");
    }

    const conv = convRes.data as ConversationRow;
    if (workspaceId && conv.workspace_id !== workspaceId) {
      throw new ApiError(404, "CONVERSATION_NOT_FOUND", "Conversation not found in active space");
    }

    if (memRes.error) throw new ApiError(500, "DB_ERROR", memRes.error.message);
    if (!memRes.data) {
      throw new ApiError(403, "FORBIDDEN", "You are not a member of this conversation");
    }

    return {
      conv,
      member: memRes.data as ConversationMemberRow,
    };
  }

  private async hydrateConversationSummaries(
    convs: ConversationRow[],
    viewerUserId: string
  ): Promise<ConversationSummary[]> {
    if (convs.length === 0) return [];
    const convIds = convs.map((c) => c.id);

    const [membersRes, readStatesRes, latestMsgsPerConv] = await Promise.all([
      this.admin
        .from("conversation_members")
        .select("*")
        .in("conversation_id", convIds)
        .order("joined_at", { ascending: true })
        .order("user_id", { ascending: true }),
      this.admin
        .from("message_read_states")
        .select("*")
        .in("conversation_id", convIds)
        .eq("user_id", viewerUserId),
      Promise.all(
        convIds.map(async (cid) => {
          const { data, error } = await this.admin
            .from("messages")
            .select("*")
            .eq("conversation_id", cid)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(1);
          if (error) throw new ApiError(500, "DB_ERROR", error.message);
          return ((data ?? [])[0] as MessageRow | undefined) ?? null;
        })
      ),
    ]);

    if (membersRes.error) throw new ApiError(500, "DB_ERROR", membersRes.error.message);
    if (readStatesRes.error) throw new ApiError(500, "DB_ERROR", readStatesRes.error.message);

    const allMemberRows = (membersRes.data ?? []) as ConversationMemberRow[];
    const viewerReadMap = new Map<string, MessageReadStateRow>();
    for (const rs of (readStatesRes.data ?? []) as MessageReadStateRow[]) {
      viewerReadMap.set(rs.conversation_id, rs);
    }

    const latestRawMsgs = latestMsgsPerConv.filter((m): m is MessageRow => m !== null);
    const profileIds = new Set<string>(allMemberRows.map((m) => m.user_id));
    for (const m of latestRawMsgs) {
      if (m.sender_id) profileIds.add(m.sender_id);
    }
    const profileMap = await this.fetchChatProfilesMap(Array.from(profileIds));
    const hydratedLatestList = await this.hydrateMessagesBatch(latestRawMsgs, profileMap);
    const latestByConv = new Map<string, ChatMessage>();
    for (const msg of hydratedLatestList) {
      latestByConv.set(msg.conversationId, msg);
    }

    const unreadEntries = await Promise.all(
      convs.map(async (conv) => {
        const viewerMem = allMemberRows.find(
          (m) => m.conversation_id === conv.id && m.user_id === viewerUserId
        );
        if (!viewerMem) return [conv.id, 0] as const;
        const rs = viewerReadMap.get(conv.id);
        const watermark =
          rs && Date.parse(rs.read_at) > Date.parse(viewerMem.last_read_at)
            ? rs.read_at
            : viewerMem.last_read_at;
        if (Date.parse(conv.last_message_at) <= Date.parse(watermark)) {
          return [conv.id, 0] as const;
        }
        const unread = await this.computeConversationUnreadCount(conv.id, viewerUserId, watermark);
        return [conv.id, unread] as const;
      })
    );
    const unreadByConv = new Map<string, number>(unreadEntries);

    return convs.map((conv) => {
      const memRows = allMemberRows.filter((m) => m.conversation_id === conv.id);
      const viewerMem = memRows.find((m) => m.user_id === viewerUserId);
      const members: ConversationMember[] = memRows.map((m) => {
        const p = profileMap.get(m.user_id);
        return {
          id: m.id,
          conversationId: m.conversation_id,
          userId: m.user_id,
          role: m.role,
          joinedAt: m.joined_at,
          lastReadAt: m.last_read_at,
          displayName: p?.display_name ?? "Member",
          avatarUrl: p?.avatar_url ?? null,
          email: p?.email ?? "",
        };
      });

      return {
        id: conv.id,
        type: conv.type,
        workspaceId: conv.workspace_id,
        name: conv.name,
        imagePath: conv.image_path,
        createdBy: conv.created_by,
        lastMessageAt: conv.last_message_at,
        createdAt: conv.created_at,
        updatedAt: conv.updated_at,
        myRole: viewerMem?.role ?? "member",
        myLastReadAt: viewerMem?.last_read_at ?? conv.created_at,
        unreadCount: unreadByConv.get(conv.id) ?? 0,
        members,
        lastMessage: latestByConv.get(conv.id) ?? null,
      };
    });
  }

  private async resolveSupabaseInvitees(
    memberIds: string[],
    memberEmails: string[],
    excludeUserIds: Set<string>
  ): Promise<ChatProfileSummary[]> {
    const resolved = new Map<string, ChatProfileSummary>();
    const idsToCheck = Array.from(new Set(memberIds.filter((id) => !excludeUserIds.has(id))));
    if (idsToCheck.length > 0) {
      const map = await this.fetchChatProfilesMap(idsToCheck);
      for (const id of idsToCheck) {
        const p = map.get(id);
        if (!p || p.privacy_prefs?.allowGroupInvites === false) {
          throw new ApiError(
            400,
            "INVITE_REJECTED",
            "One or more invited users could not be found or do not allow group invites"
          );
        }
        resolved.set(p.id, p);
      }
    }

    const uniqueEmails = Array.from(new Set(memberEmails.map((e) => e.trim().toLowerCase())));
    for (const email of uniqueEmails) {
      const { data, error } = await this.admin
        .from("profiles")
        .select("id, email, display_name, avatar_url, privacy_prefs")
        .ilike("email", email)
        .maybeSingle();

      if (error) throw new ApiError(500, "DB_ERROR", error.message);
      const p = data as ChatProfileSummary | null;
      if (!p || p.privacy_prefs?.allowGroupInvites === false) {
        throw new ApiError(
          400,
          "INVITE_REJECTED",
          "One or more invited users could not be found or do not allow group invites"
        );
      }
      if (!excludeUserIds.has(p.id)) {
        resolved.set(p.id, p);
      }
    }

    return Array.from(resolved.values());
  }

  private async collectVisibleReadStates(
    conversationId: string,
    viewerUserId: string
  ): Promise<MessageReadState[]> {
    const { data, error } = await this.admin
      .from("message_read_states")
      .select("*")
      .eq("conversation_id", conversationId);

    if (error) throw new ApiError(500, "DB_ERROR", error.message);
    const rows = (data ?? []) as MessageReadStateRow[];
    if (rows.length === 0) return [];

    const profileMap = await this.fetchChatProfilesMap(rows.map((r) => r.user_id));
    return rows
      .filter((r) => {
        if (r.user_id === viewerUserId) return true;
        return profileMap.get(r.user_id)?.privacy_prefs?.showReadReceipts !== false;
      })
      .map((r) => ({
        id: r.id,
        conversationId: r.conversation_id,
        userId: r.user_id,
        lastReadMessageId: r.last_read_message_id,
        readAt: r.read_at,
      }));
  }

  async listConversations(userId: string, workspaceId?: string): Promise<ConversationSummary[]> {
    const { data: memberships, error: memErr } = await this.admin
      .from("conversation_members")
      .select("conversation_id")
      .eq("user_id", userId);

    if (memErr) throw new ApiError(500, "DB_ERROR", memErr.message);
    const convIds = ((memberships ?? []) as Array<{ conversation_id: string }>).map(
      (m) => m.conversation_id
    );
    if (convIds.length === 0) return [];

    let convQuery = this.admin
      .from("conversations")
      .select("*")
      .in("id", convIds);

    if (workspaceId) {
      convQuery = convQuery.eq("workspace_id", workspaceId);
    }

    const { data: convRows, error: convErr } = await convQuery
      .order("last_message_at", { ascending: false })
      .order("created_at", { ascending: false });

    if (convErr) throw new ApiError(500, "DB_ERROR", convErr.message);
    return this.hydrateConversationSummaries((convRows ?? []) as ConversationRow[], userId);
  }

  async getOrCreateDirectConversation(workspaceId: string, userId: string): Promise<ConversationSummary> {
    const { data: wsMembersData, error: wsMemErr } = await this.admin
      .from("workspace_members")
      .select("user_id")
      .eq("workspace_id", workspaceId)
      .order("joined_at", { ascending: true });

    if (wsMemErr) throw new ApiError(500, "DB_ERROR", wsMemErr.message);
    const wsUserIds = ((wsMembersData ?? []) as Array<{ user_id: string }>).map((m) => m.user_id);
    if (!wsUserIds.includes(userId)) {
      throw new ApiError(403, "FORBIDDEN", "You do not belong to this workspace");
    }
    if (wsUserIds.length < 2) {
      throw new ApiError(
        409,
        "PARTNER_REQUIRED",
        "Wait for your partner to join your workspace before starting a direct chat"
      );
    }

    const { data: existingConvs, error: existingErr } = await this.admin
      .from("conversations")
      .select("*")
      .eq("type", "direct")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: true });

    if (existingErr) throw new ApiError(500, "DB_ERROR", existingErr.message);
    const existingList = (existingConvs ?? []) as ConversationRow[];

    if (existingList.length > 0) {
      const summaries = await this.hydrateConversationSummaries(existingList, userId);
      const match = summaries.find((s) =>
        wsUserIds.every((uid) => s.members.some((cm) => cm.userId === uid))
      );
      if (match) return match;
    }

    const { data: insertedConv, error: createErr } = await this.admin
      .from("conversations")
      .insert({
        type: "direct",
        workspace_id: workspaceId,
        name: null,
        created_by: userId,
      })
      .select("*")
      .single();

    if (createErr || !insertedConv) {
      throw new ApiError(500, "DB_ERROR", createErr?.message ?? "Failed to create direct conversation");
    }

    const conv = insertedConv as ConversationRow;
    const { error: memInsertErr } = await this.admin.from("conversation_members").insert(
      wsUserIds.map((uid) => ({
        conversation_id: conv.id,
        user_id: uid,
        role: "member",
      }))
    );

    if (memInsertErr) {
      await this.admin.from("conversations").delete().eq("id", conv.id);
      throw new ApiError(500, "DB_ERROR", memInsertErr.message);
    }

    const [hydrated] = await this.hydrateConversationSummaries([conv], userId);
    if (!hydrated) throw new ApiError(500, "DB_ERROR", "Failed to load direct conversation");
    return hydrated;
  }

  async createGroupConversation(
    userId: string,
    input: CreateGroupConversationInput,
    workspaceId?: string
  ): Promise<ConversationSummary> {
    await this.getProfileById(userId);
    const invitees = await this.resolveSupabaseInvitees(
      input.memberIds,
      input.memberEmails,
      new Set([userId])
    );

    if (workspaceId && invitees.length > 0) {
      const { data: wsMembers } = await this.admin
        .from("workspace_members")
        .select("user_id")
        .eq("workspace_id", workspaceId)
        .in(
          "user_id",
          invitees.map((p) => p.id)
        );
      const allowedSet = new Set(
        ((wsMembers ?? []) as Array<{ user_id: string }>).map((m) => m.user_id)
      );
      if (invitees.some((p) => !allowedSet.has(p.id))) {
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

    const { data: insertedConv, error: convErr } = await this.admin
      .from("conversations")
      .insert({
        type: "group",
        workspace_id: workspaceId ?? null,
        name: input.name.trim(),
        created_by: userId,
      })
      .select("*")
      .single();

    if (convErr || !insertedConv) {
      throw new ApiError(500, "DB_ERROR", convErr?.message ?? "Failed to create group conversation");
    }

    const conv = insertedConv as ConversationRow;
    const memberRows = [
      { conversation_id: conv.id, user_id: userId, role: "admin" as const },
      ...invitees.map((p) => ({
        conversation_id: conv.id,
        user_id: p.id,
        role: "member" as const,
      })),
    ];

    const { error: memErr } = await this.admin.from("conversation_members").insert(memberRows);
    if (memErr) {
      await this.admin.from("conversations").delete().eq("id", conv.id);
      throw new ApiError(500, "DB_ERROR", memErr.message);
    }

    const [hydrated] = await this.hydrateConversationSummaries([conv], userId);
    if (!hydrated) throw new ApiError(500, "DB_ERROR", "Failed to load group conversation");
    return hydrated;
  }

  async getConversationById(
    conversationId: string,
    userId: string,
    workspaceId?: string
  ): Promise<{ conversation: ConversationSummary; readStates: MessageReadState[] }> {
    const { conv } = await this.requireSupabaseConversationMembership(conversationId, userId, workspaceId);
    const [summaries, readStates] = await Promise.all([
      this.hydrateConversationSummaries([conv], userId),
      this.collectVisibleReadStates(conversationId, userId),
    ]);
    const conversation = summaries[0];
    if (!conversation) throw new ApiError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");
    return { conversation, readStates };
  }

  async updateConversation(
    conversationId: string,
    userId: string,
    input: UpdateConversationInput,
    workspaceId?: string
  ): Promise<ConversationSummary> {
    const { conv, member } = await this.requireSupabaseConversationMembership(
      conversationId,
      userId,
      workspaceId
    );
    if (conv.type !== "group") {
      throw new ApiError(400, "INVALID_OPERATION", "Direct conversations cannot be renamed");
    }
    if (member.role !== "admin") {
      throw new ApiError(403, "FORBIDDEN", "Only group admins can update group details");
    }

    const { data: updated, error } = await this.admin
      .from("conversations")
      .update({ name: input.name.trim() })
      .eq("id", conversationId)
      .select("*")
      .single();

    if (error || !updated) {
      throw new ApiError(500, "DB_ERROR", error?.message ?? "Failed to update conversation");
    }
    const [hydrated] = await this.hydrateConversationSummaries([updated as ConversationRow], userId);
    if (!hydrated) throw new ApiError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");
    return hydrated;
  }

  async addConversationMember(
    conversationId: string,
    userId: string,
    input: AddConversationMemberInput,
    workspaceId?: string
  ): Promise<ConversationSummary> {
    const { conv, member } = await this.requireSupabaseConversationMembership(
      conversationId,
      userId,
      workspaceId
    );
    if (conv.type !== "group") {
      throw new ApiError(400, "INVALID_OPERATION", "Members cannot be added to a direct conversation");
    }
    if (member.role !== "admin") {
      throw new ApiError(403, "FORBIDDEN", "Only group admins can add members");
    }

    const { data: existingRows, error: listErr } = await this.admin
      .from("conversation_members")
      .select("user_id")
      .eq("conversation_id", conversationId);

    if (listErr) throw new ApiError(500, "DB_ERROR", listErr.message);
    const existingIds = new Set(((existingRows ?? []) as Array<{ user_id: string }>).map((r) => r.user_id));
    if (existingIds.size >= CHAT_LIMITS.MAX_GROUP_MEMBERS) {
      throw new ApiError(
        400,
        "GROUP_CAPACITY_EXCEEDED",
        `Group conversations support at most ${CHAT_LIMITS.MAX_GROUP_MEMBERS} members`
      );
    }

    const [target] = await this.resolveSupabaseInvitees(
      input.userId ? [input.userId] : [],
      input.email ? [input.email] : [],
      new Set<string>()
    );
    if (conv.workspace_id && target) {
      const targetWsMem = await this.getWorkspaceMembership(target.id, conv.workspace_id);
      if (!targetWsMem) {
        throw new ApiError(
          403,
          "CROSS_SPACE_MEMBER_REJECTED",
          "User must be a member of this space before joining its conversations"
        );
      }
    }
    if (!target) {
      throw new ApiError(400, "INVITE_REJECTED", "Unable to resolve invited user");
    }
    if (existingIds.has(target.id)) {
      throw new ApiError(409, "ALREADY_MEMBER", "User is already a member of this conversation");
    }

    const { error: insertErr } = await this.admin.from("conversation_members").insert({
      conversation_id: conversationId,
      user_id: target.id,
      role: input.role ?? "member",
    });

    if (insertErr) {
      if (insertErr.code === "23505") {
        throw new ApiError(409, "ALREADY_MEMBER", "User is already a member of this conversation");
      }
      throw new ApiError(500, "DB_ERROR", insertErr.message);
    }

    const [hydrated] = await this.hydrateConversationSummaries([conv], userId);
    if (!hydrated) throw new ApiError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");
    return hydrated;
  }

  async updateConversationMemberRole(
    conversationId: string,
    userId: string,
    targetUserId: string,
    role: ConversationRole,
    workspaceId?: string
  ): Promise<ConversationSummary> {
    const { conv, member } = await this.requireSupabaseConversationMembership(
      conversationId,
      userId,
      workspaceId
    );
    if (conv.type !== "group") {
      throw new ApiError(400, "INVALID_OPERATION", "Direct conversation roles cannot be changed");
    }
    if (member.role !== "admin") {
      throw new ApiError(403, "FORBIDDEN", "Only group admins can change member roles");
    }

    const { data: rows, error: memErr } = await this.admin
      .from("conversation_members")
      .select("*")
      .eq("conversation_id", conversationId);

    if (memErr) throw new ApiError(500, "DB_ERROR", memErr.message);
    const members = (rows ?? []) as ConversationMemberRow[];
    const target = members.find((m) => m.user_id === targetUserId);
    if (!target) {
      throw new ApiError(404, "MEMBER_NOT_FOUND", "Target member not found in conversation");
    }
    if (target.role === "admin" && role === "member") {
      const otherAdmins = members.filter((m) => m.user_id !== targetUserId && m.role === "admin");
      if (otherAdmins.length === 0) {
        throw new ApiError(400, "LAST_ADMIN", "Assign another admin before stepping down");
      }
    }

    const { error: updateErr } = await this.admin
      .from("conversation_members")
      .update({ role })
      .eq("conversation_id", conversationId)
      .eq("user_id", targetUserId);

    if (updateErr) throw new ApiError(500, "DB_ERROR", updateErr.message);
    const [hydrated] = await this.hydrateConversationSummaries([conv], userId);
    if (!hydrated) throw new ApiError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");
    return hydrated;
  }

  async removeConversationMember(
    conversationId: string,
    userId: string,
    targetUserId: string,
    workspaceId?: string
  ): Promise<{ deletedConversation: boolean; conversation: ConversationSummary | null }> {
    const { conv, member } = await this.requireSupabaseConversationMembership(
      conversationId,
      userId,
      workspaceId
    );
    if (conv.type !== "group") {
      throw new ApiError(400, "INVALID_OPERATION", "Members cannot leave or be removed from a direct conversation");
    }
    if (targetUserId !== userId && member.role !== "admin") {
      throw new ApiError(403, "FORBIDDEN", "Only group admins can remove other members");
    }

    const { data: rows, error: memErr } = await this.admin
      .from("conversation_members")
      .select("*")
      .eq("conversation_id", conversationId)
      .order("joined_at", { ascending: true })
      .order("user_id", { ascending: true });

    if (memErr) throw new ApiError(500, "DB_ERROR", memErr.message);
    const members = (rows ?? []) as ConversationMemberRow[];
    const target = members.find((m) => m.user_id === targetUserId);
    if (!target) {
      throw new ApiError(404, "MEMBER_NOT_FOUND", "Target member not found in conversation");
    }

    const remaining = members.filter((m) => m.user_id !== targetUserId);
    if (remaining.length === 0) {
      const { error: delConvErr } = await this.admin.from("conversations").delete().eq("id", conversationId);
      if (delConvErr) throw new ApiError(500, "DB_ERROR", delConvErr.message);
      return { deletedConversation: true, conversation: null };
    }

    if (target.role === "admin" && !remaining.some((m) => m.role === "admin")) {
      const successor = remaining[0]!;
      const { error: promoteErr } = await this.admin
        .from("conversation_members")
        .update({ role: "admin" })
        .eq("conversation_id", conversationId)
        .eq("user_id", successor.user_id);
      if (promoteErr) throw new ApiError(500, "DB_ERROR", promoteErr.message);
    }

    await this.admin
      .from("message_read_states")
      .delete()
      .eq("conversation_id", conversationId)
      .eq("user_id", targetUserId);

    const { error: delMemErr } = await this.admin
      .from("conversation_members")
      .delete()
      .eq("conversation_id", conversationId)
      .eq("user_id", targetUserId);

    if (delMemErr) throw new ApiError(500, "DB_ERROR", delMemErr.message);

    if (targetUserId === userId) {
      return { deletedConversation: false, conversation: null };
    }
    const [hydrated] = await this.hydrateConversationSummaries([conv], userId);
    return { deletedConversation: false, conversation: hydrated ?? null };
  }

  async listMessages(
    conversationId: string,
    userId: string,
    options: { limit?: number; before?: string } = {},
    workspaceId?: string
  ): Promise<MessagePageResponse> {
    await this.requireSupabaseConversationMembership(conversationId, userId, workspaceId);

    const limit = Math.min(
      CHAT_LIMITS.MAX_MESSAGE_PAGE_SIZE,
      Math.max(1, options.limit ?? CHAT_LIMITS.MESSAGE_PAGE_SIZE)
    );

    let query = this.admin
      .from("messages")
      .select("*")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit + 1);

    if (options.before) {
      const raw = options.before.trim();
      const pipe = raw.indexOf("|");
      const rawTs = pipe >= 0 ? raw.slice(0, pipe) : raw;
      const cursorId = pipe >= 0 ? raw.slice(pipe + 1) : null;
      if (Number.isNaN(Date.parse(rawTs))) {
        throw new ApiError(400, "INVALID_CURSOR", "Invalid message pagination cursor");
      }
      if (cursorId && !/^[0-9a-fA-F-]{36}$/.test(cursorId)) {
        throw new ApiError(400, "INVALID_CURSOR", "Invalid message pagination cursor");
      }
      const ts = normalizeCursorIso(rawTs);
      if (cursorId) {
        query = query.or(`created_at.lt.${ts},and(created_at.eq.${ts},id.lt.${cursorId})`);
      } else {
        query = query.lt("created_at", ts);
      }
    }

    const [{ data, error }, readStates] = await Promise.all([
      query,
      this.collectVisibleReadStates(conversationId, userId),
    ]);

    if (error) throw new ApiError(500, "DB_ERROR", error.message);
    const rows = (data ?? []) as MessageRow[];
    const hasMore = rows.length > limit;
    const chronologicalRows = rows.slice(0, limit).reverse();
    const messages = await this.hydrateMessagesBatch(chronologicalRows);
    const oldest = messages[0] ?? null;

    return {
      messages,
      hasMore,
      nextBefore: hasMore && oldest ? `${normalizeCursorIso(oldest.createdAt)}|${oldest.id}` : null,
      readStates,
    };
  }

  async sendMessage(
    conversationId: string,
    userId: string,
    input: SendMessageInput,
    workspaceId?: string
  ): Promise<ChatMessage> {
    const { conv } = await this.requireSupabaseConversationMembership(
      conversationId,
      userId,
      workspaceId
    );

    if (input.replyToId) {
      const { data: replyRow, error: replyErr } = await this.admin
        .from("messages")
        .select("id, conversation_id")
        .eq("id", input.replyToId)
        .maybeSingle();
      if (replyErr) throw new ApiError(500, "DB_ERROR", replyErr.message);
      if (!replyRow || (replyRow as { conversation_id: string }).conversation_id !== conversationId) {
        throw new ApiError(400, "INVALID_REPLY", "Reply target must belong to the same conversation");
      }
    }

    const attachmentIds = Array.from(new Set(input.attachmentMediaIds ?? []));
    if (attachmentIds.length > 0) {
      const { data: mediaRows, error: mediaErr } = await this.admin
        .from("media_items")
        .select("id, conversation_id, workspace_id")
        .in("id", attachmentIds);
      if (mediaErr) throw new ApiError(500, "DB_ERROR", mediaErr.message);
      const found = (mediaRows ?? []) as Array<{
        id: string;
        conversation_id: string | null;
        workspace_id: string | null;
      }>;
      if (found.length !== attachmentIds.length) {
        throw new ApiError(400, "INVALID_ATTACHMENT", "One or more attachment media items were not found");
      }
      for (const m of found) {
        const matchesConv = m.conversation_id !== null && m.conversation_id === conversationId;
        const matchesWs =
          m.conversation_id === null &&
          conv.workspace_id !== null &&
          m.workspace_id === conv.workspace_id;
        if (!matchesConv && !matchesWs) {
          throw new ApiError(403, "FORBIDDEN", "Attachment media scope does not match conversation");
        }
      }
    }

    const { data: inserted, error: insertErr } = await this.admin
      .from("messages")
      .insert({
        conversation_id: conversationId,
        sender_id: userId,
        reply_to_id: input.replyToId ?? null,
        body: input.body.trim(),
      })
      .select("*")
      .single();

    if (insertErr || !inserted) {
      throw new ApiError(400, "MESSAGE_SEND_FAILED", insertErr?.message ?? "Could not send message");
    }

    const row = inserted as MessageRow;
    if (attachmentIds.length > 0) {
      const { error: attInsertErr } = await this.admin.from("message_attachments").insert(
        attachmentIds.map((mediaId) => ({
          message_id: row.id,
          media_id: mediaId,
        }))
      );
      if (attInsertErr) {
        throw new ApiError(400, "ATTACHMENT_LINK_FAILED", attInsertErr.message);
      }
    }
    await Promise.all([
      this.admin
        .from("conversations")
        .update({ last_message_at: row.created_at })
        .eq("id", conversationId),
      this.admin
        .from("conversation_members")
        .update({ last_read_at: row.created_at })
        .eq("conversation_id", conversationId)
        .eq("user_id", userId)
        .lt("last_read_at", row.created_at),
      this.admin.from("message_read_states").upsert(
        {
          conversation_id: conversationId,
          user_id: userId,
          last_read_message_id: row.id,
          read_at: row.created_at,
        },
        { onConflict: "conversation_id,user_id" }
      ),
    ]);

    const [hydrated] = await this.hydrateMessagesBatch([row]);
    if (!hydrated) throw new ApiError(500, "DB_ERROR", "Failed to load sent message");
    return hydrated;
  }

  async deleteMessage(
    conversationId: string,
    userId: string,
    messageId: string,
    workspaceId?: string
  ): Promise<ChatMessage> {
    await this.requireSupabaseConversationMembership(conversationId, userId, workspaceId);

    const { data: existing, error: fetchErr } = await this.admin
      .from("messages")
      .select("*")
      .eq("id", messageId)
      .eq("conversation_id", conversationId)
      .maybeSingle();

    if (fetchErr) throw new ApiError(500, "DB_ERROR", fetchErr.message);
    if (!existing) {
      throw new ApiError(404, "MESSAGE_NOT_FOUND", "Message not found");
    }
    const row = existing as MessageRow;
    if (row.sender_id !== userId) {
      throw new ApiError(403, "FORBIDDEN", "You can only delete your own messages");
    }
    if (row.deleted_at) {
      const [already] = await this.hydrateMessagesBatch([row]);
      return already!;
    }

    const { data: updated, error: delErr } = await this.admin
      .from("messages")
      .update({ deleted_at: new Date().toISOString(), body: null })
      .eq("id", messageId)
      .select("*")
      .single();

    if (delErr || !updated) {
      throw new ApiError(500, "DB_ERROR", delErr?.message ?? "Could not delete message");
    }

    // Clean up message_attachments and any now-unreferenced media items
    const { data: attRows } = await this.admin
      .from("message_attachments")
      .select("media_id")
      .eq("message_id", messageId);
    const attMediaIds = Array.from(
      new Set(((attRows ?? []) as Array<{ media_id: string }>).map((a) => a.media_id))
    );
    if (attMediaIds.length > 0) {
      await this.admin.from("message_attachments").delete().eq("message_id", messageId);
      for (const mediaId of attMediaIds) {
        await this.admin.rpc("delete_media_if_unreferenced", { p_media_id: mediaId });
      }
      void this.drainStorageCleanup(MEDIA_LIMITS.CLEANUP_BATCH_LIMIT).catch(() => undefined);
    }

    const [hydrated] = await this.hydrateMessagesBatch([updated as MessageRow]);
    return hydrated!;
  }

  async markConversationRead(
    conversationId: string,
    userId: string,
    input: MarkConversationReadInput,
    workspaceId?: string
  ): Promise<{ readState: MessageReadState; unreadCount: number }> {
    const { member } = await this.requireSupabaseConversationMembership(
      conversationId,
      userId,
      workspaceId
    );

    const targetQuery = input.lastReadMessageId
      ? this.admin
          .from("messages")
          .select("id, conversation_id, created_at")
          .eq("id", input.lastReadMessageId)
          .maybeSingle()
      : this.admin
          .from("messages")
          .select("id, created_at")
          .eq("conversation_id", conversationId)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(1);

    const [targetRes, existingRes] = await Promise.all([
      targetQuery,
      this.admin
        .from("message_read_states")
        .select("*")
        .eq("conversation_id", conversationId)
        .eq("user_id", userId)
        .maybeSingle(),
    ]);

    if (targetRes.error) throw new ApiError(500, "DB_ERROR", targetRes.error.message);
    if (existingRes.error) throw new ApiError(500, "DB_ERROR", existingRes.error.message);

    let targetMessageId: string | null = null;
    let targetReadAt: string;

    if (input.lastReadMessageId) {
      const msgData = targetRes.data as { id: string; conversation_id: string; created_at: string } | null;
      if (!msgData || msgData.conversation_id !== conversationId) {
        throw new ApiError(
          400,
          "INVALID_MESSAGE_ID",
          "lastReadMessageId must belong to the same conversation"
        );
      }
      targetMessageId = msgData.id;
      targetReadAt = msgData.created_at;
    } else {
      const latestRows = (targetRes.data ?? []) as Array<{ id: string; created_at: string }>;
      const latest = latestRows[0] ?? null;
      targetMessageId = latest?.id ?? null;
      targetReadAt = latest?.created_at ?? new Date().toISOString();
    }

    const existingRs = (existingRes.data as MessageReadStateRow | null) ?? null;
    let saved: MessageReadStateRow | null = null;

    const tryConditionalUpdate = async (): Promise<MessageReadStateRow> => {
      const { data: updated, error: updErr } = await this.admin
        .from("message_read_states")
        .update({
          last_read_message_id: targetMessageId,
          read_at: targetReadAt,
        })
        .eq("conversation_id", conversationId)
        .eq("user_id", userId)
        .lt("read_at", targetReadAt)
        .select("*")
        .maybeSingle();

      if (updErr) throw new ApiError(500, "DB_ERROR", updErr.message);
      if (updated) return updated as MessageReadStateRow;

      // Another concurrent request already advanced read_at >= targetReadAt
      const { data: latestRow, error: refetchErr } = await this.admin
        .from("message_read_states")
        .select("*")
        .eq("conversation_id", conversationId)
        .eq("user_id", userId)
        .single();
      if (refetchErr || !latestRow) {
        throw new ApiError(500, "DB_ERROR", refetchErr?.message ?? "Failed to load read state");
      }
      return latestRow as MessageReadStateRow;
    };

    if (existingRs) {
      saved =
        Date.parse(existingRs.read_at) >= Date.parse(targetReadAt)
          ? existingRs
          : await tryConditionalUpdate();
    } else {
      const { data: inserted, error: insertErr } = await this.admin
        .from("message_read_states")
        .insert({
          conversation_id: conversationId,
          user_id: userId,
          last_read_message_id: targetMessageId,
          read_at: targetReadAt,
        })
        .select("*")
        .single();

      if (insertErr) {
        if (insertErr.code === "23505") {
          saved = await tryConditionalUpdate();
        } else {
          throw new ApiError(500, "DB_ERROR", insertErr.message);
        }
      } else {
        saved = inserted as MessageReadStateRow;
      }
    }

    const finalReadAt = saved.read_at;
    const finalWatermark =
      Date.parse(member.last_read_at) > Date.parse(finalReadAt) ? member.last_read_at : finalReadAt;

    const [, unreadCount] = await Promise.all([
      Date.parse(finalReadAt) > Date.parse(member.last_read_at)
        ? this.admin
            .from("conversation_members")
            .update({ last_read_at: finalReadAt })
            .eq("conversation_id", conversationId)
            .eq("user_id", userId)
            .lt("last_read_at", finalReadAt)
        : Promise.resolve(null),
      this.computeConversationUnreadCount(conversationId, userId, finalWatermark),
    ]);

    return {
      readState: {
        id: saved.id,
        conversationId: saved.conversation_id,
        userId: saved.user_id,
        lastReadMessageId: saved.last_read_message_id,
        readAt: saved.read_at,
      },
      unreadCount,
    };
  }

  // ==========================================================================
  // Media, Upload Intents, Cleanup & Shared Memories (Phase D)
  // ==========================================================================

  private mapMediaRow(row: {
    id: string;
    workspace_id: string | null;
    conversation_id: string | null;
    task_id: string | null;
    uploaded_by: string | null;
    storage_bucket: string;
    storage_path: string;
    file_name: string;
    mime_type: string;
    file_size_bytes: number;
    kind: MediaKind;
    caption: string | null;
    memory_date: string;
    is_memory: boolean;
    created_at: string;
  }): MediaItem {
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      conversationId: row.conversation_id,
      taskId: row.task_id,
      uploadedBy: row.uploaded_by,
      storageBucket: row.storage_bucket,
      storagePath: row.storage_path,
      fileName: row.file_name,
      mimeType: row.mime_type,
      fileSizeBytes: Number(row.file_size_bytes),
      kind: row.kind,
      caption: row.caption,
      memoryDate: row.memory_date,
      isMemory: row.is_memory,
      createdAt: row.created_at,
    };
  }

  private async canAccessSupabaseMedia(
    userId: string,
    mi: {
      id: string;
      workspace_id: string | null;
      conversation_id: string | null;
      is_memory: boolean;
    }
  ): Promise<boolean> {
    if (mi.conversation_id) {
      const { data: mem } = await this.admin
        .from("conversation_members")
        .select("id")
        .eq("conversation_id", mi.conversation_id)
        .eq("user_id", userId)
        .maybeSingle();
      if (!mem) return false;

      if (!mi.is_memory) {
        const { data: attRows } = await this.admin
          .from("message_attachments")
          .select("message_id, messages:message_id(deleted_at)")
          .eq("media_id", mi.id);
        const linked = (attRows ?? []) as unknown as Array<{
          message_id: string;
          messages: { deleted_at: string | null } | null;
        }>;
        if (linked.length > 0 && linked.every((l) => l.messages?.deleted_at !== null)) {
          return false;
        }
      }
      return true;
    }

    if (mi.workspace_id) {
      const { data: wsMem } = await this.admin
        .from("workspace_members")
        .select("id")
        .eq("workspace_id", mi.workspace_id)
        .eq("user_id", userId)
        .maybeSingle();
      return Boolean(wsMem);
    }

    return false;
  }

  async createUploadIntent(
    userId: string,
    input: CreateUploadIntentInput,
    activeWorkspaceId?: string
  ): Promise<UploadIntentResponse> {
    validateKindMimeAndSize(input.kind, input.mimeType, input.fileSizeBytes);
    sanitizeFileName(input.fileName);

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
        const { data: taskRow } = await this.admin
          .from("tasks")
          .select("id, workspace_id")
          .eq("id", input.taskId)
          .maybeSingle();
        if (!taskRow || (taskRow as { workspace_id: string }).workspace_id !== workspaceId) {
          throw new ApiError(404, "TASK_NOT_FOUND", "Task not found in workspace");
        }
        taskId = input.taskId;
      }
    } else {
      if (!input.conversationId) {
        throw new ApiError(400, "VALIDATION_ERROR", "conversationId is required");
      }
      await this.requireSupabaseConversationMembership(
        input.conversationId,
        userId,
        activeWorkspaceId
      );
      conversationId = input.conversationId;
    }

    const ext = extensionForMime(input.mimeType);
    const prefix = workspaceId ? `ws/${workspaceId}` : `conv/${conversationId}`;
    const storagePath = `${prefix}/${crypto.randomUUID()}.${ext}`;
    const initialExpires = new Date(
      Date.now() + MEDIA_LIMITS.UPLOAD_URL_TTL_SECONDS * 1000
    ).toISOString();

    const { data: inserted, error: insErr } = await this.admin
      .from("media_upload_intents")
      .insert({
        user_id: userId,
        workspace_id: workspaceId,
        conversation_id: conversationId,
        task_id: taskId,
        storage_path: storagePath,
        expected_mime_type: input.mimeType,
        max_size_bytes: input.fileSizeBytes,
        expires_at: initialExpires,
      })
      .select("id")
      .single();

    if (insErr || !inserted) {
      throw new ApiError(500, "DB_ERROR", insErr?.message ?? "Failed to create upload intent");
    }
    const intentId = (inserted as { id: string }).id;

    // Step 1: reserve_upload_intent_for_url
    const { data: reservedRows, error: resErr } = await this.admin.rpc(
      "reserve_upload_intent_for_url",
      { p_intent_id: intentId, p_user_id: userId }
    );
    if (resErr || !Array.isArray(reservedRows) || reservedRows.length === 0) {
      throw new ApiError(409, "INTENT_RESERVE_FAILED", resErr?.message ?? "Could not reserve upload intent");
    }

    // Step 2: createSignedUploadUrl (upsert: false)
    const { data: signedData, error: signErr } = await this.admin.storage
      .from(MEDIA_LIMITS.BUCKET)
      .createSignedUploadUrl(storagePath, { upsert: false });

    if (signErr || !signedData) {
      // Fail-closed: leave intent in 'issuing' state for 7200s + grace sweeper
      throw new ApiError(502, "STORAGE_ERROR", signErr?.message ?? "Failed to issue signed upload URL");
    }

    // Step 3: confirm_upload_intent_url_issued
    const { data: confirmedRows, error: confErr } = await this.admin.rpc(
      "confirm_upload_intent_url_issued",
      { p_intent_id: intentId, p_user_id: userId }
    );
    if (confErr || !Array.isArray(confirmedRows) || confirmedRows.length === 0) {
      throw new ApiError(500, "INTENT_CONFIRM_FAILED", confErr?.message ?? "Failed to confirm upload URL");
    }

    const confirmed = confirmedRows[0] as {
      id: string;
      storage_path: string;
      signed_url_expires_at: string;
      upload_lease_until: string;
    };

    // Bounded opportunistic cleanup (never blocks user request)
    void this.drainStorageCleanup(MEDIA_LIMITS.CLEANUP_BATCH_LIMIT).catch(() => undefined);

    return {
      intentId: confirmed.id,
      storagePath: confirmed.storage_path,
      signedUrl: signedData.signedUrl,
      token: signedData.token,
      expiresAt: confirmed.signed_url_expires_at,
      uploadLeaseUntil: confirmed.upload_lease_until,
    };
  }

  private async releaseUploadIntentClaim(
    intentId: string,
    userId: string,
    claimToken: string,
    nextStatus: "uploading" | "cancelled"
  ): Promise<void> {
    await this.admin
      .from("media_upload_intents")
      .update({
        status: nextStatus,
        claimed_until: null,
        claim_token: null,
      })
      .eq("id", intentId)
      .eq("user_id", userId)
      .eq("status", "completing")
      .eq("claim_token", claimToken)
      .is("completed_at", null);
  }

  private async resolveUnclaimableIntent(
    userId: string,
    intentId: string
  ): Promise<{ media: MediaItem }> {
    const { data: intentRow, error: intentErr } = await this.admin
      .from("media_upload_intents")
      .select("id, status, completed_at, upload_lease_until, storage_path")
      .eq("id", intentId)
      .eq("user_id", userId)
      .maybeSingle();

    if (intentErr) {
      throw new ApiError(500, "DB_ERROR", intentErr.message);
    }
    if (!intentRow) {
      throw new ApiError(404, "INTENT_NOT_FOUND", "Upload intent not found");
    }

    const row = intentRow as {
      id: string;
      status: string;
      completed_at: string | null;
      upload_lease_until: string | null;
      storage_path: string;
    };

    if (row.status === "completed" && row.completed_at !== null) {
      const { data: existingMedia, error: mediaErr } = await this.admin
        .from("media_items")
        .select("*")
        .eq("storage_path", row.storage_path)
        .maybeSingle();
      if (mediaErr) {
        throw new ApiError(500, "DB_ERROR", mediaErr.message);
      }
      if (existingMedia) {
        return {
          media: this.mapMediaRow(existingMedia as Parameters<SupabaseStore["mapMediaRow"]>[0]),
        };
      }
      throw new ApiError(409, "ALREADY_COMPLETED", "Upload intent was already completed");
    }

    if (row.status === "cancelled") {
      throw new ApiError(409, "INTENT_CANCELLED", "Upload intent was cancelled");
    }

    const leaseMs = row.upload_lease_until ? Date.parse(row.upload_lease_until) : 0;
    if (!row.upload_lease_until || leaseMs + 300_000 <= Date.now()) {
      throw new ApiError(410, "INTENT_EXPIRED", "Upload intent lease has expired");
    }

    throw new ApiError(
      409,
      "INTENT_NOT_COMPLETABLE",
      "Upload completion is already in progress or intent is not uploadable"
    );
  }

  async completeUploadIntent(
    userId: string,
    intentId: string,
    input: CompleteUploadIntentInput
  ): Promise<{ media: MediaItem }> {
    const { data: claimedRows, error: claimErr } = await this.admin.rpc(
      "claim_upload_intent_for_completion",
      {
        p_intent_id: intentId,
        p_user_id: userId,
        p_lease_seconds: 60,
        p_completion_grace_seconds: 300,
      }
    );

    if (claimErr) {
      throw new ApiError(500, "DB_ERROR", claimErr.message);
    }
    if (!Array.isArray(claimedRows) || claimedRows.length === 0) {
      return this.resolveUnclaimableIntent(userId, intentId);
    }

    const claimed = claimedRows[0] as {
      id: string;
      storage_path: string;
      expected_mime_type: string;
      max_size_bytes: number;
      claim_token: string;
    };

    try {
      // Verify object existence and actual size via Storage info()
      const { data: infoData, error: infoErr } = await this.admin.storage
        .from(MEDIA_LIMITS.BUCKET)
        .info(claimed.storage_path);

      if (infoErr || !infoData) {
        throw new ApiError(400, "OBJECT_NOT_FOUND", "Uploaded object not found in Storage");
      }

      const actualSize = Number(infoData.size ?? 0);
      if (!Number.isFinite(actualSize) || actualSize <= 0 || actualSize > Number(claimed.max_size_bytes)) {
        await this.admin.storage.from(MEDIA_LIMITS.BUCKET).remove([claimed.storage_path]);
        throw new ApiError(400, "FILE_TOO_LARGE", "Uploaded object size exceeds authorized limit");
      }

      // Bounded Range read (0..31 bytes) for magic-byte verification
      const { data: readSign, error: readSignErr } = await this.admin.storage
        .from(MEDIA_LIMITS.BUCKET)
        .createSignedUrl(claimed.storage_path, 60);
      if (readSignErr || !readSign?.signedUrl) {
        throw new ApiError(502, "STORAGE_ERROR", "Could not inspect uploaded object");
      }

      const rangeRes = await fetch(readSign.signedUrl, {
        headers: { Range: "bytes=0-31" },
        signal: AbortSignal.timeout(8000),
      });
      if (!rangeRes.ok) {
        throw new ApiError(502, "STORAGE_ERROR", "Failed to read object header bytes");
      }
      let headerBytes: Uint8Array;
      if (rangeRes.body) {
        const reader = rangeRes.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        while (total < 32) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          chunks.push(value);
          total += value.byteLength;
        }
        await reader.cancel().catch(() => undefined);
        const combined = new Uint8Array(Math.min(32, total));
        let offset = 0;
        for (const chunk of chunks) {
          const take = Math.min(chunk.byteLength, 32 - offset);
          combined.set(chunk.subarray(0, take), offset);
          offset += take;
          if (offset >= 32) break;
        }
        headerBytes = combined;
      } else {
        const buf = new Uint8Array(await rangeRes.arrayBuffer());
        headerBytes = buf.slice(0, 32);
      }

      const kind: MediaKind = claimed.expected_mime_type.startsWith("video/")
        ? "video"
        : claimed.expected_mime_type === "application/pdf"
        ? "document"
        : "image";

      const magicCheck = verifyMagicBytes(
        headerBytes,
        claimed.expected_mime_type,
        kind
      );

      if (magicCheck.ok === false) {
        await this.admin.storage
          .from(MEDIA_LIMITS.BUCKET)
          .remove([claimed.storage_path]);

        throw new ApiError(
          400,
          "INVALID_FILE_SIGNATURE",
          magicCheck.reason
        );
      }

      const safeFileName = sanitizeFileName(
        `${claimed.storage_path.split("/").pop() ?? "upload"}`
      );

      const { data: createdMedia, error: completeErr } = await this.admin.rpc(
        "complete_upload_intent_and_create_media",
        {
          p_intent_id: claimed.id,
          p_user_id: userId,
          p_claim_token: claimed.claim_token,
          p_file_name: safeFileName,
          p_mime_type: magicCheck.detectedMime,
          p_file_size_bytes: actualSize,
          p_kind: kind,
          p_caption: input.caption ?? null,
          p_memory_date: input.memoryDate ?? new Date().toISOString().slice(0, 10),
          p_is_memory: input.isMemory ?? false,
        }
      );

      if (completeErr || !createdMedia) {
        throw new ApiError(
          409,
          "INTENT_COMPLETE_FAILED",
          completeErr?.message ?? "Failed to complete upload intent"
        );
      }

      return {
        media: this.mapMediaRow(createdMedia as Parameters<SupabaseStore["mapMediaRow"]>[0]),
      };
    } catch (err) {
      const isPermanentValidationFailure =
        err instanceof ApiError &&
        (err.code === "FILE_TOO_LARGE" || err.code === "INVALID_FILE_SIGNATURE");

      await this.releaseUploadIntentClaim(
        claimed.id,
        userId,
        claimed.claim_token,
        isPermanentValidationFailure ? "cancelled" : "uploading"
      ).catch(() => undefined);

      throw err;
    }
  }

  async cancelUploadIntent(userId: string, intentId: string): Promise<{ cancelled: boolean }> {
    const { data: aborted } = await this.admin.rpc("abort_pre_url_upload_intent", {
      p_intent_id: intentId,
      p_user_id: userId,
    });
    if (aborted === true) {
      return { cancelled: true };
    }
    const { data: cancelled } = await this.admin.rpc("cancel_post_url_upload_intent", {
      p_intent_id: intentId,
      p_user_id: userId,
    });
    return { cancelled: Boolean(cancelled) };
  }

  async createSignedReadUrls(
    userId: string,
    mediaIds: string[],
    activeWorkspaceId?: string
  ): Promise<{ urls: SignedMediaUrl[] }> {
    const uniqueIds = Array.from(new Set(mediaIds));
    const { data: rows, error } = await this.admin
      .from("media_items")
      .select("id, workspace_id, conversation_id, storage_path, is_memory")
      .in("id", uniqueIds);

    if (error) throw new ApiError(500, "DB_ERROR", error.message);
    const mediaList = (rows ?? []) as Array<{
      id: string;
      workspace_id: string | null;
      conversation_id: string | null;
      storage_path: string;
      is_memory: boolean;
    }>;

    if (mediaList.length !== uniqueIds.length) {
      throw new ApiError(404, "MEDIA_NOT_FOUND", "One or more media items were not found");
    }

    const wsIds = Array.from(
      new Set(mediaList.map((m) => m.workspace_id).filter((id): id is string => Boolean(id)))
    );
    const convIds = Array.from(
      new Set(mediaList.map((m) => m.conversation_id).filter((id): id is string => Boolean(id)))
    );
    const convMediaIds = mediaList.filter((m) => m.conversation_id && !m.is_memory).map((m) => m.id);

    const [wsMemRes, convMemRes, convRes, attRes] = await Promise.all([
      wsIds.length > 0
        ? this.admin
            .from("workspace_members")
            .select("workspace_id")
            .eq("user_id", userId)
            .in("workspace_id", wsIds)
        : Promise.resolve({ data: [] as Array<{ workspace_id: string }>, error: null }),
      convIds.length > 0
        ? this.admin
            .from("conversation_members")
            .select("conversation_id")
            .eq("user_id", userId)
            .in("conversation_id", convIds)
        : Promise.resolve({ data: [] as Array<{ conversation_id: string }>, error: null }),
      convIds.length > 0
        ? this.admin.from("conversations").select("id, workspace_id").in("id", convIds)
        : Promise.resolve({
            data: [] as Array<{ id: string; workspace_id: string | null }>,
            error: null,
          }),
      convMediaIds.length > 0
        ? this.admin
            .from("message_attachments")
            .select("media_id, messages!inner(deleted_at)")
            .in("media_id", convMediaIds)
        : Promise.resolve({
            data: [] as Array<{ media_id: string; messages: { deleted_at: string | null } }>,
            error: null,
          }),
    ]);

    if (wsMemRes.error) throw new ApiError(500, "DB_ERROR", "Unable to verify space access");
    if (convMemRes.error) throw new ApiError(500, "DB_ERROR", "Unable to verify conversation access");
    if (convRes.error) throw new ApiError(500, "DB_ERROR", "Unable to verify conversation scope");

    const allowedWsIds = new Set(
      ((wsMemRes.data ?? []) as Array<{ workspace_id: string }>).map((r) => r.workspace_id)
    );
    const allowedConvIds = new Set(
      ((convMemRes.data ?? []) as Array<{ conversation_id: string }>).map((r) => r.conversation_id)
    );
    const convWsMap = new Map(
      ((convRes.data ?? []) as Array<{ id: string; workspace_id: string | null }>).map((c) => [
        c.id,
        c.workspace_id,
      ])
    );

    const attachmentStates = new Map<string, { total: number; nonDeleted: number }>();
    for (const att of (attRes.data ?? []) as unknown as Array<{
      media_id: string;
      messages: { deleted_at: string | null } | Array<{ deleted_at: string | null }>;
    }>) {
      const msg = Array.isArray(att.messages) ? att.messages[0] : att.messages;
      const cur = attachmentStates.get(att.media_id) ?? { total: 0, nonDeleted: 0 };
      cur.total += 1;
      if (!msg || msg.deleted_at === null) cur.nonDeleted += 1;
      attachmentStates.set(att.media_id, cur);
    }

    for (const mi of mediaList) {
      const effectiveWsId =
        mi.workspace_id ?? (mi.conversation_id ? convWsMap.get(mi.conversation_id) ?? null : null);
      if (activeWorkspaceId && effectiveWsId !== activeWorkspaceId) {
        throw new ApiError(
          403,
          "FORBIDDEN",
          "You do not have access to this media item in the active space"
        );
      }

      if (mi.conversation_id) {
        if (!allowedConvIds.has(mi.conversation_id)) {
          throw new ApiError(403, "FORBIDDEN", "You do not have access to this media item");
        }
        if (!mi.is_memory) {
          const st = attachmentStates.get(mi.id);
          if (st && st.total > 0 && st.nonDeleted === 0) {
            throw new ApiError(403, "FORBIDDEN", "This media item is no longer available");
          }
        }
      } else if (!mi.workspace_id || !allowedWsIds.has(mi.workspace_id)) {
        throw new ApiError(403, "FORBIDDEN", "You do not have access to this media item");
      }
    }

    const ttl = MEDIA_LIMITS.SIGNED_READ_URL_TTL_SECONDS;
    const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
    const { data: signedList, error: signErr } = await this.admin.storage
      .from(MEDIA_LIMITS.BUCKET)
      .createSignedUrls(
        mediaList.map((m) => m.storage_path),
        ttl
      );

    if (signErr || !signedList) {
      throw new ApiError(502, "STORAGE_ERROR", signErr?.message ?? "Failed to create signed read URLs");
    }

    const byPath = new Map(signedList.map((s) => [s.path, s.signedUrl]));
    return {
      urls: mediaList.map((m) => ({
        mediaId: m.id,
        signedUrl: byPath.get(m.storage_path) ?? "",
        expiresAt,
      })),
    };
  }

  async deleteMediaItem(userId: string, mediaId: string): Promise<{ deleted: boolean }> {
    const { data: row, error } = await this.admin
      .from("media_items")
      .select("id, workspace_id, conversation_id, uploaded_by, is_memory")
      .eq("id", mediaId)
      .maybeSingle();

    if (error) throw new ApiError(500, "DB_ERROR", error.message);
    if (!row) throw new ApiError(404, "MEDIA_NOT_FOUND", "Media item not found");

    const mi = row as {
      id: string;
      workspace_id: string | null;
      conversation_id: string | null;
      uploaded_by: string | null;
      is_memory: boolean;
    };

    const allowed = await this.canAccessSupabaseMedia(userId, mi);
    if (!allowed) {
      throw new ApiError(403, "FORBIDDEN", "You do not have access to this media item");
    }

    if (mi.uploaded_by !== userId) {
      let isOwner = false;
      if (mi.workspace_id) {
        const { data: wm } = await this.admin
          .from("workspace_members")
          .select("role")
          .eq("workspace_id", mi.workspace_id)
          .eq("user_id", userId)
          .maybeSingle();
        isOwner = (wm as { role?: string } | null)?.role === "owner";
      }
      if (!isOwner) {
        throw new ApiError(403, "FORBIDDEN", "Only the uploader or workspace owner can delete media");
      }
    }

    const { data: deleted, error: delErr } = await this.admin.rpc("delete_media_if_unreferenced", {
      p_media_id: mediaId,
    });
    if (delErr) throw new ApiError(500, "DB_ERROR", delErr.message);

    void this.drainStorageCleanup(MEDIA_LIMITS.CLEANUP_BATCH_LIMIT).catch(() => undefined);
    return { deleted: Boolean(deleted) };
  }

  private async hydrateMemoriesBatch(
    memRows: Array<{
      id: string;
      workspace_id: string;
      created_by: string | null;
      title: string;
      description: string | null;
      memory_date: string;
      cover_media_id: string | null;
      created_at: string;
      updated_at: string;
    }>
  ): Promise<Memory[]> {
    if (memRows.length === 0) return [];
    const memIds = memRows.map((m) => m.id);
    const { data: linkRows, error: linkErr } = await this.admin
      .from("memory_media")
      .select("id, memory_id, media_id, sort_order, media_items:media_id(*)")
      .in("memory_id", memIds)
      .order("sort_order", { ascending: true });

    if (linkErr) throw new ApiError(500, "DB_ERROR", linkErr.message);

    const itemsByMem = new Map<string, MemoryMediaItem[]>();
    for (const lr of (linkRows ?? []) as unknown as Array<{
      id: string;
      memory_id: string;
      media_id: string;
      sort_order: number;
      media_items: Parameters<SupabaseStore["mapMediaRow"]>[0] | null;
    }>) {
      if (!lr.media_items) continue;
      const list = itemsByMem.get(lr.memory_id) ?? [];
      list.push({
        id: lr.id,
        memoryId: lr.memory_id,
        mediaId: lr.media_id,
        sortOrder: lr.sort_order,
        media: this.mapMediaRow(lr.media_items),
      });
      itemsByMem.set(lr.memory_id, list);
    }

    const coverPaths = Array.from(
      new Set(
        memRows
          .map((m) => {
            const items = itemsByMem.get(m.id) ?? [];
            const coverItem =
              (m.cover_media_id ? items.find((i) => i.mediaId === m.cover_media_id) : undefined) ??
              items.find((i) => i.media.kind === "image");
            return coverItem?.media.storagePath ?? null;
          })
          .filter((p): p is string => Boolean(p))
      )
    );

    const coverUrlByPath = new Map<string, string>();
    if (coverPaths.length > 0) {
      const { data: signedList } = await this.admin.storage
        .from(MEDIA_LIMITS.BUCKET)
        .createSignedUrls(coverPaths, MEDIA_LIMITS.SIGNED_READ_URL_TTL_SECONDS);
      for (const entry of signedList ?? []) {
        if (entry.path && entry.signedUrl) {
          coverUrlByPath.set(entry.path, entry.signedUrl);
        }
      }
    }

    return memRows.map((m) => {
      const items = itemsByMem.get(m.id) ?? [];
      const coverItem =
        (m.cover_media_id ? items.find((i) => i.mediaId === m.cover_media_id) : undefined) ??
        items.find((i) => i.media.kind === "image");
      const coverSignedUrl = coverItem ? (coverUrlByPath.get(coverItem.media.storagePath) ?? null) : null;
      return {
        id: m.id,
        workspaceId: m.workspace_id,
        createdBy: m.created_by,
        title: m.title,
        description: m.description,
        memoryDate: m.memory_date,
        coverMediaId: m.cover_media_id,
        ...(coverSignedUrl ? { coverSignedUrl } : {}),
        items,
        createdAt: m.created_at,
        updatedAt: m.updated_at,
      };
    });
  }

  async listMemories(
    workspaceId: string,
    options: { page?: number; limit?: number } = {}
  ): Promise<PaginatedResponse<Memory>> {
    const page = Math.max(1, options.page ?? 1);
    const limit = Math.min(50, Math.max(1, options.limit ?? 20));
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    const { data, count, error } = await this.admin
      .from("memories")
      .select("*", { count: "exact" })
      .eq("workspace_id", workspaceId)
      .order("memory_date", { ascending: false })
      .order("created_at", { ascending: false })
      .range(from, to);

    if (error) throw new ApiError(500, "DB_ERROR", error.message);
    const total = count ?? 0;
    const memories = await this.hydrateMemoriesBatch(
      (data ?? []) as Parameters<SupabaseStore["hydrateMemoriesBatch"]>[0]
    );
    return {
      data: memories,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  async createMemory(
    workspaceId: string,
    userId: string,
    input: CreateMemoryInput
  ): Promise<Memory> {
    const mediaIds = Array.from(new Set(input.mediaIds ?? []));
    const checkIds = Array.from(
      new Set([...mediaIds, ...(input.coverMediaId ? [input.coverMediaId] : [])])
    );
    if (checkIds.length > 0) {
      const { data: found, error: mediaErr } = await this.admin
        .from("media_items")
        .select("id, workspace_id")
        .in("id", checkIds);
      if (mediaErr) throw new ApiError(500, "DB_ERROR", mediaErr.message);
      const valid = (found ?? []) as Array<{ id: string; workspace_id: string | null }>;
      if (valid.length !== checkIds.length || valid.some((v) => v.workspace_id !== workspaceId)) {
        throw new ApiError(400, "INVALID_MEDIA", "Memory media must belong to the same workspace");
      }
    }

    const { data: created, error: createErr } = await this.admin
      .from("memories")
      .insert({
        workspace_id: workspaceId,
        created_by: userId,
        title: input.title.trim(),
        description: input.description ?? null,
        memory_date: input.memoryDate ?? new Date().toISOString().slice(0, 10),
        cover_media_id: input.coverMediaId ?? mediaIds[0] ?? null,
      })
      .select("*")
      .single();

    if (createErr || !created) {
      throw new ApiError(400, "MEMORY_CREATE_FAILED", createErr?.message ?? "Could not create memory");
    }

    const memRow = created as Parameters<SupabaseStore["hydrateMemoriesBatch"]>[0][number];
    if (mediaIds.length > 0) {
      const { error: linkErr } = await this.admin.from("memory_media").insert(
        mediaIds.map((mediaId, idx) => ({
          memory_id: memRow.id,
          media_id: mediaId,
          sort_order: idx,
        }))
      );
      if (linkErr) throw new ApiError(400, "MEMORY_MEDIA_FAILED", linkErr.message);
    }

    const [hydrated] = await this.hydrateMemoriesBatch([memRow]);
    return hydrated!;
  }

  async getMemoryById(workspaceId: string, memoryId: string): Promise<Memory> {
    const { data, error } = await this.admin
      .from("memories")
      .select("*")
      .eq("id", memoryId)
      .eq("workspace_id", workspaceId)
      .maybeSingle();

    if (error) throw new ApiError(500, "DB_ERROR", error.message);
    if (!data) throw new ApiError(404, "MEMORY_NOT_FOUND", "Memory not found");
    const [hydrated] = await this.hydrateMemoriesBatch([
      data as Parameters<SupabaseStore["hydrateMemoriesBatch"]>[0][number],
    ]);
    return hydrated!;
  }

  async updateMemory(
    workspaceId: string,
    _userId: string,
    memoryId: string,
    input: UpdateMemoryInput
  ): Promise<Memory> {
    const existing = await this.getMemoryById(workspaceId, memoryId);
    const previousCandidateIds = new Set<string>(existing.items.map((i) => i.mediaId));
    if (existing.coverMediaId) {
      previousCandidateIds.add(existing.coverMediaId);
    }

    const patch: Record<string, unknown> = {};
    if (input.title !== undefined) patch.title = input.title.trim();
    if (input.description !== undefined) patch.description = input.description ?? null;
    if (input.memoryDate !== undefined) patch.memory_date = input.memoryDate;
    if (input.coverMediaId !== undefined) patch.cover_media_id = input.coverMediaId;

    const idsToValidate = new Set<string>(input.mediaIds ?? []);
    if (input.coverMediaId) {
      idsToValidate.add(input.coverMediaId);
    }
    if (idsToValidate.size > 0) {
      const validateArr = Array.from(idsToValidate);
      const { data: found, error: mediaErr } = await this.admin
        .from("media_items")
        .select("id, workspace_id")
        .in("id", validateArr);
      if (mediaErr) throw new ApiError(500, "DB_ERROR", "Unable to validate memory media");
      const valid = (found ?? []) as Array<{ id: string; workspace_id: string | null }>;
      if (valid.length !== validateArr.length || valid.some((v) => v.workspace_id !== workspaceId)) {
        throw new ApiError(400, "INVALID_MEDIA", "Memory media must belong to the same workspace");
      }
    }

    if (input.mediaIds !== undefined) {
      const uniqueIds = Array.from(new Set(input.mediaIds));
      if (
        input.coverMediaId === undefined &&
        existing.coverMediaId &&
        !uniqueIds.includes(existing.coverMediaId)
      ) {
        patch.cover_media_id = null;
      }
      await this.admin.from("memory_media").delete().eq("memory_id", memoryId);
      if (uniqueIds.length > 0) {
        const { error: insErr } = await this.admin.from("memory_media").insert(
          uniqueIds.map((mediaId, idx) => ({
            memory_id: memoryId,
            media_id: mediaId,
            sort_order: idx,
          }))
        );
        if (insErr) throw new ApiError(400, "MEMORY_MEDIA_FAILED", insErr.message);
      }
    }

    if (Object.keys(patch).length > 0) {
      const { error: updErr } = await this.admin
        .from("memories")
        .update(patch)
        .eq("id", existing.id)
        .eq("workspace_id", workspaceId);
      if (updErr) throw new ApiError(400, "MEMORY_UPDATE_FAILED", updErr.message);
    }

    const retainedIds = new Set<string>(
      input.mediaIds !== undefined ? input.mediaIds : existing.items.map((i) => i.mediaId)
    );
    const effectiveCoverId =
      patch.cover_media_id !== undefined
        ? (patch.cover_media_id as string | null)
        : existing.coverMediaId;
    if (effectiveCoverId) {
      retainedIds.add(effectiveCoverId);
    }

    const removeCandidates = Array.from(previousCandidateIds).filter((id) => !retainedIds.has(id));
    if (removeCandidates.length > 0) {
      const results = await Promise.all(
        removeCandidates.map((candidateId) =>
          this.admin.rpc("delete_media_if_unreferenced", { p_media_id: candidateId })
        )
      );
      if (results.some((r) => Boolean(r.data))) {
        void this.drainStorageCleanup(MEDIA_LIMITS.CLEANUP_BATCH_LIMIT).catch(() => undefined);
      }
    }

    return this.getMemoryById(workspaceId, memoryId);
  }

  async deleteMemory(
    workspaceId: string,
    _userId: string,
    memoryId: string
  ): Promise<{ deletedMediaCount: number }> {
    const { data: deletedCount, error } = await this.admin.rpc(
      "delete_memory_and_unreferenced_media",
      { p_memory_id: memoryId, p_workspace_id: workspaceId }
    );
    if (error) {
      if (error.code === "P0002") {
        throw new ApiError(404, "MEMORY_NOT_FOUND", "Memory not found");
      }
      throw new ApiError(500, "DB_ERROR", error.message);
    }

    void this.drainStorageCleanup(MEDIA_LIMITS.CLEANUP_BATCH_LIMIT).catch(() => undefined);
    return { deletedMediaCount: Number(deletedCount ?? 0) };
  }

  async drainStorageCleanup(
    limit: number = MEDIA_LIMITS.CLEANUP_BATCH_LIMIT
  ): Promise<CleanupDrainResult> {
    let sweptIntents = 0;
    try {
      const { data: swept } = await this.admin.rpc("enqueue_expired_upload_intents", {
        p_limit: 20,
        p_grace_seconds: 600,
      });
      sweptIntents = Number(swept ?? 0);
    } catch {
      // Non-fatal opportunistic sweep
    }

    const { data: batchRows, error: claimErr } = await this.admin.rpc(
      "claim_storage_cleanup_batch",
      { p_limit: limit, p_lease_seconds: 120 }
    );
    if (claimErr || !Array.isArray(batchRows)) {
      return { sweptIntents, claimedCount: 0, deletedCount: 0, failedCount: 0 };
    }

    let deletedCount = 0;
    let failedCount = 0;
    const items = batchRows as Array<{
      id: string;
      storage_bucket: string;
      storage_path: string;
      attempts: number;
    }>;

    for (const item of items) {
      try {
        const { error: rmErr } = await this.admin.storage
          .from(item.storage_bucket || MEDIA_LIMITS.BUCKET)
          .remove([item.storage_path]);

        if (rmErr) {
          failedCount++;
          await this.admin.rpc("complete_storage_cleanup_item", {
            p_id: item.id,
            p_deleted: false,
            p_error: rmErr.message,
          });
        } else {
          deletedCount++;
          await this.admin.rpc("complete_storage_cleanup_item", {
            p_id: item.id,
            p_deleted: true,
            p_error: null,
          });
        }
      } catch (err) {
        failedCount++;
        const msg = err instanceof Error ? err.message : "Storage removal error";
        await this.admin.rpc("complete_storage_cleanup_item", {
          p_id: item.id,
          p_deleted: false,
          p_error: msg,
        });
      }
    }

    return {
      sweptIntents,
      claimedCount: items.length,
      deletedCount,
      failedCount,
    };
  }
}
