-- ============================================================================
-- Togetherly — Revised Additive Migration 003 (FOR REVIEW BEFORE EXECUTION)
-- Security & Data-Integrity Audit Revision
-- Non-destructive: does NOT drop, truncate, or reset existing tables/data.
-- Safe to run in Supabase SQL Editor. Does NOT modify 001 or 002 files.
-- Note: Enum values added below are NOT referenced in DDL defaults/queries
--       within this file so PostgreSQL transactional execution stays valid.
-- ============================================================================

-- ============================================================================
-- 1. EXTEND EXISTING ENUMS & TABLES (Additive)
-- ============================================================================

ALTER TYPE activity_action ADD VALUE IF NOT EXISTS 'workspace_updated';
ALTER TYPE activity_action ADD VALUE IF NOT EXISTS 'member_left';
ALTER TYPE activity_action ADD VALUE IF NOT EXISTS 'media_uploaded';
ALTER TYPE activity_action ADD VALUE IF NOT EXISTS 'memory_created';
ALTER TYPE activity_action ADD VALUE IF NOT EXISTS 'message_sent';

ALTER TYPE activity_entity_type ADD VALUE IF NOT EXISTS 'media';
ALTER TYPE activity_entity_type ADD VALUE IF NOT EXISTS 'memory';
ALTER TYPE activity_entity_type ADD VALUE IF NOT EXISTS 'conversation';

-- Profile preferences & presence
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS notification_prefs JSONB NOT NULL DEFAULT '{
    "tasks": true,
    "comments": true,
    "messages": true,
    "calendar": true,
    "reminders": true,
    "media": true,
    "browserAlerts": false
  }'::jsonb,
  ADD COLUMN IF NOT EXISTS privacy_prefs JSONB NOT NULL DEFAULT '{
    "showOnlineStatus": true,
    "showReadReceipts": true,
    "allowGroupInvites": true
  }'::jsonb,
  ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Workspace image & preferences
ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS image_path TEXT,
  ADD COLUMN IF NOT EXISTS preferences JSONB NOT NULL DEFAULT '{
    "defaultCategory": "Home",
    "weekStartsOn": "monday"
  }'::jsonb;

-- ============================================================================
-- 2. SAFE ACCOUNT DELETION FOREIGN KEY POLICY & TRIGGER FIX
-- Preserve surviving partner's shared tasks/events/comments/invites when
-- one user deletes their account (instead of cascading away shared data).
-- ============================================================================

ALTER TABLE workspaces ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE workspaces DROP CONSTRAINT IF EXISTS workspaces_created_by_fkey;
ALTER TABLE workspaces
  ADD CONSTRAINT workspaces_created_by_fkey
  FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL;

ALTER TABLE invite_codes ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE invite_codes DROP CONSTRAINT IF EXISTS invite_codes_created_by_fkey;
ALTER TABLE invite_codes
  ADD CONSTRAINT invite_codes_created_by_fkey
  FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL;

ALTER TABLE tasks ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_created_by_fkey;
ALTER TABLE tasks
  ADD CONSTRAINT tasks_created_by_fkey
  FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL;

ALTER TABLE task_comments ALTER COLUMN author_id DROP NOT NULL;
ALTER TABLE task_comments DROP CONSTRAINT IF EXISTS task_comments_author_id_fkey;
ALTER TABLE task_comments
  ADD CONSTRAINT task_comments_author_id_fkey
  FOREIGN KEY (author_id) REFERENCES profiles(id) ON DELETE SET NULL;

ALTER TABLE calendar_events ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE calendar_events DROP CONSTRAINT IF EXISTS calendar_events_created_by_fkey;
ALTER TABLE calendar_events
  ADD CONSTRAINT calendar_events_created_by_fkey
  FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL;

ALTER TABLE reminders ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE reminders DROP CONSTRAINT IF EXISTS reminders_created_by_fkey;
ALTER TABLE reminders
  ADD CONSTRAINT reminders_created_by_fkey
  FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL;

ALTER TABLE activity_logs ALTER COLUMN actor_id DROP NOT NULL;
ALTER TABLE activity_logs DROP CONSTRAINT IF EXISTS activity_logs_actor_id_fkey;
ALTER TABLE activity_logs
  ADD CONSTRAINT activity_logs_actor_id_fkey
  FOREIGN KEY (actor_id) REFERENCES profiles(id) ON DELETE SET NULL;

-- CRITICAL FIX for Migration 002 trigger: allow author_id -> NULL during
-- ON DELETE SET NULL cascade (UPDATE only, never on INSERT or non-null change),
-- while keeping strict workspace + task consistency checks intact.
CREATE OR REPLACE FUNCTION enforce_task_comment_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_task_ws UUID;
BEGIN
  SELECT workspace_id INTO v_task_ws
  FROM tasks
  WHERE id = NEW.task_id;

  IF v_task_ws IS NULL THEN
    RAISE EXCEPTION 'Referenced task does not exist'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF v_task_ws <> NEW.workspace_id THEN
    RAISE EXCEPTION 'Comment workspace_id must match task workspace_id'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Allow ON DELETE SET NULL to clear author_id when the user profile is deleted
  IF NEW.author_id IS NULL THEN
    IF TG_OP = 'UPDATE' AND OLD.author_id IS NOT NULL AND NEW.task_id = OLD.task_id AND NEW.workspace_id = OLD.workspace_id THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Comment author_id cannot be null on insert'
      USING ERRCODE = 'not_null_violation';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM workspace_members wm
    WHERE wm.workspace_id = NEW.workspace_id AND wm.user_id = NEW.author_id
  ) THEN
    RAISE EXCEPTION 'Comment author must be a member of the task workspace'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  RETURN NEW;
END;
$$;

-- Indexes on nullable FK columns so account deletion SET NULL does not seq-scan
CREATE INDEX IF NOT EXISTS idx_workspaces_created_by ON workspaces(created_by);
CREATE INDEX IF NOT EXISTS idx_invite_codes_created_by ON invite_codes(created_by);
CREATE INDEX IF NOT EXISTS idx_tasks_created_by ON tasks(created_by);
CREATE INDEX IF NOT EXISTS idx_task_comments_author ON task_comments(author_id);
CREATE INDEX IF NOT EXISTS idx_calendar_events_created_by ON calendar_events(created_by);
CREATE INDEX IF NOT EXISTS idx_reminders_created_by ON reminders(created_by);
CREATE INDEX IF NOT EXISTS idx_activity_logs_actor ON activity_logs(actor_id);

-- ============================================================================
-- 3. DIRECT & GROUP CONVERSATIONS
-- Separate from 2-member workspaces so workspace capacity remains intact.
-- ============================================================================

DO $$ BEGIN
  CREATE TYPE conversation_type AS ENUM ('direct', 'group');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE conversation_role AS ENUM ('admin', 'member');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE media_kind AS ENUM ('image', 'video', 'document');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type conversation_type NOT NULL,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  name TEXT CHECK (name IS NULL OR char_length(trim(name)) BETWEEN 1 AND 80),
  image_path TEXT,
  created_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_group_has_name CHECK (type <> 'group' OR (name IS NOT NULL AND char_length(trim(name)) >= 1))
);

CREATE TABLE IF NOT EXISTS conversation_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role conversation_role NOT NULL DEFAULT 'member',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_conversation_member UNIQUE (conversation_id, user_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  reply_to_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  body TEXT CHECK (body IS NULL OR char_length(body) <= 4000),
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_deleted_message_redacted CHECK (deleted_at IS NULL OR body IS NULL)
);

CREATE TABLE IF NOT EXISTS message_read_states (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  last_read_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_message_read_state UNIQUE (conversation_id, user_id)
);

-- ============================================================================
-- 4. PRIVATE MEDIA, UPLOAD INTENTS & SHARED MEMORIES
-- ============================================================================

CREATE TABLE IF NOT EXISTS media_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID REFERENCES workspaces(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE,
  task_id UUID REFERENCES tasks(id) ON DELETE CASCADE,
  uploaded_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  storage_bucket TEXT NOT NULL DEFAULT 'togetherly-media' CHECK (storage_bucket = 'togetherly-media'),
  storage_path TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL CHECK (char_length(trim(file_name)) BETWEEN 1 AND 255),
  mime_type TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 26214400),
  kind media_kind NOT NULL,
  caption TEXT CHECK (caption IS NULL OR char_length(caption) <= 500),
  memory_date DATE NOT NULL DEFAULT CURRENT_DATE,
  is_memory BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_media_scope CHECK (workspace_id IS NOT NULL OR conversation_id IS NOT NULL),
  CONSTRAINT chk_task_media_requires_ws CHECK (task_id IS NULL OR workspace_id IS NOT NULL)
);

-- Tracks signed upload intents so failed/abandoned Storage uploads can be
-- swept opportunistically on API requests without paid background workers.
CREATE TABLE IF NOT EXISTS media_upload_intents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE,
  task_id UUID REFERENCES tasks(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL UNIQUE,
  expected_mime_type TEXT NOT NULL,
  max_size_bytes BIGINT NOT NULL CHECK (max_size_bytes > 0 AND max_size_bytes <= 26214400),
  expires_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_upload_intent_xor_scope CHECK ((workspace_id IS NOT NULL) <> (conversation_id IS NOT NULL)),
  CONSTRAINT chk_intent_task_requires_ws CHECK (task_id IS NULL OR workspace_id IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS message_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  media_id UUID NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_message_attachment UNIQUE (message_id, media_id)
);

CREATE TABLE IF NOT EXISTS memories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
  description TEXT CHECK (description IS NULL OR char_length(description) <= 2000),
  memory_date DATE NOT NULL DEFAULT CURRENT_DATE,
  cover_media_id UUID REFERENCES media_items(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS memory_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  memory_id UUID NOT NULL REFERENCES memories(id) ON DELETE CASCADE,
  media_id UUID NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT uq_memory_media UNIQUE (memory_id, media_id)
);

-- ============================================================================
-- 5. WEB PUSH SUBSCRIPTIONS (Standard VAPID, Zero Paid Services)
-- ============================================================================

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Durable server-only queue for worker-free Storage deletion recovery
CREATE TABLE IF NOT EXISTS storage_cleanup_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_bucket TEXT NOT NULL DEFAULT 'togetherly-media' CHECK (storage_bucket = 'togetherly-media'),
  storage_path TEXT NOT NULL UNIQUE CHECK (char_length(trim(storage_path)) > 0),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  claimed_until TIMESTAMPTZ,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 6. INDEXES & TRIGGERS
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_conversations_last_msg ON conversations(last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_ws ON conversations(workspace_id) WHERE workspace_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_conversation_members_user ON conversation_members(user_id);
CREATE INDEX IF NOT EXISTS idx_messages_conv_created ON messages(conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(sender_id);
CREATE INDEX IF NOT EXISTS idx_messages_reply_to ON messages(reply_to_id) WHERE reply_to_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_message_read_states_msg ON message_read_states(last_read_message_id) WHERE last_read_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_media_items_ws_date ON media_items(workspace_id, memory_date DESC, created_at DESC) WHERE workspace_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_media_items_conv_created ON media_items(conversation_id, created_at DESC) WHERE conversation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_media_items_task ON media_items(task_id) WHERE task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_media_items_uploader ON media_items(uploaded_by);
CREATE INDEX IF NOT EXISTS idx_upload_intents_user ON media_upload_intents(user_id);
CREATE INDEX IF NOT EXISTS idx_upload_intents_task ON media_upload_intents(task_id) WHERE task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_upload_intents_stale ON media_upload_intents(expires_at) WHERE completed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_message_attachments_media ON message_attachments(media_id);
CREATE INDEX IF NOT EXISTS idx_memories_ws_date ON memories(workspace_id, memory_date DESC);
CREATE INDEX IF NOT EXISTS idx_memories_cover_media ON memories(cover_media_id) WHERE cover_media_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_memory_media_media ON memory_media(media_id);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_storage_cleanup_due ON storage_cleanup_queue(next_retry_at ASC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_storage_cleanup_created ON storage_cleanup_queue(created_at ASC);

DROP TRIGGER IF EXISTS trg_conversations_updated_at ON conversations;
CREATE TRIGGER trg_conversations_updated_at
BEFORE UPDATE ON conversations
FOR EACH ROW
WHEN (
  OLD.name IS DISTINCT FROM NEW.name
  OR OLD.image_path IS DISTINCT FROM NEW.image_path
  OR OLD.last_message_at IS DISTINCT FROM NEW.last_message_at
)
EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_messages_updated_at ON messages;
CREATE TRIGGER trg_messages_updated_at
BEFORE UPDATE ON messages
FOR EACH ROW
WHEN (OLD.body IS DISTINCT FROM NEW.body OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at)
EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_memories_updated_at ON memories;
CREATE TRIGGER trg_memories_updated_at
BEFORE UPDATE ON memories
FOR EACH ROW
WHEN (
  OLD.title IS DISTINCT FROM NEW.title
  OR OLD.description IS DISTINCT FROM NEW.description
  OR OLD.memory_date IS DISTINCT FROM NEW.memory_date
  OR OLD.cover_media_id IS DISTINCT FROM NEW.cover_media_id
)
EXECUTE FUNCTION set_updated_at();

-- Prevent tampering with immutable or server-controlled conversation columns
CREATE OR REPLACE FUNCTION enforce_conversation_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.type <> OLD.type OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'Conversation identity, type, and created_at are immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id AND NEW.workspace_id IS NOT NULL THEN
    RAISE EXCEPTION 'Conversation workspace_id is immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.created_by IS DISTINCT FROM OLD.created_by AND NEW.created_by IS NOT NULL THEN
    RAISE EXCEPTION 'Conversation created_by is immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  IF current_user NOT IN ('postgres', 'service_role', 'supabase_admin') AND NEW.last_message_at IS DISTINCT FROM OLD.last_message_at THEN
    RAISE EXCEPTION 'Conversation last_message_at can only be updated by server processes'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_conversation_immutability ON conversations;
CREATE TRIGGER trg_enforce_conversation_immutability
BEFORE UPDATE ON conversations
FOR EACH ROW
EXECUTE FUNCTION enforce_conversation_immutability();

-- Enforce reply consistency + immutable message routing/sender columns
CREATE OR REPLACE FUNCTION enforce_message_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_reply_conv UUID;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id <> OLD.id OR NEW.conversation_id <> OLD.conversation_id OR NEW.created_at <> OLD.created_at THEN
      RAISE EXCEPTION 'Message id, conversation_id, and created_at are immutable'
        USING ERRCODE = 'check_violation';
    END IF;
    -- Allow sender_id -> NULL only via profile deletion cascade
    IF NEW.sender_id IS DISTINCT FROM OLD.sender_id AND NEW.sender_id IS NOT NULL THEN
      RAISE EXCEPTION 'Message sender_id is immutable'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.reply_to_id IS NOT NULL THEN
    SELECT conversation_id INTO v_reply_conv FROM messages WHERE id = NEW.reply_to_id;
    IF v_reply_conv IS NULL OR v_reply_conv <> NEW.conversation_id THEN
      RAISE EXCEPTION 'Reply target must belong to the same conversation'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.deleted_at IS NOT NULL THEN
    NEW.body := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_message_reply_consistency ON messages;
DROP TRIGGER IF EXISTS trg_enforce_message_consistency ON messages;
CREATE TRIGGER trg_enforce_message_consistency
BEFORE INSERT OR UPDATE ON messages
FOR EACH ROW
EXECUTE FUNCTION enforce_message_consistency();

-- Ensure message_read_states.last_read_message_id belongs to the same conversation_id
-- and the user is a member of that conversation
CREATE OR REPLACE FUNCTION enforce_read_state_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_msg_conv UUID;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM conversation_members cm
    WHERE cm.conversation_id = NEW.conversation_id AND cm.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Read state user must be a member of the conversation'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF NEW.last_read_message_id IS NOT NULL THEN
    SELECT conversation_id INTO v_msg_conv FROM messages WHERE id = NEW.last_read_message_id;
    IF v_msg_conv IS NULL OR v_msg_conv <> NEW.conversation_id THEN
      RAISE EXCEPTION 'last_read_message_id must belong to the same conversation'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_read_state_consistency ON message_read_states;
CREATE TRIGGER trg_enforce_read_state_consistency
BEFORE INSERT OR UPDATE ON message_read_states
FOR EACH ROW
EXECUTE FUNCTION enforce_read_state_consistency();

-- Enforce media_items task_id, dual-scope conversation/workspace alignment,
-- and uploader membership consistency across scopes
-- (allows uploaded_by -> NULL during account deletion cascade)
CREATE OR REPLACE FUNCTION enforce_media_item_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_task_ws UUID;
  v_conv_ws UUID;
BEGIN
  IF NEW.workspace_id IS NOT NULL AND NEW.conversation_id IS NOT NULL THEN
    SELECT workspace_id INTO v_conv_ws FROM conversations WHERE id = NEW.conversation_id;
    IF NOT FOUND OR v_conv_ws IS NULL OR v_conv_ws <> NEW.workspace_id THEN
      RAISE EXCEPTION 'Media conversation_id must belong to the same workspace_id'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.task_id IS NOT NULL THEN
    SELECT workspace_id INTO v_task_ws FROM tasks WHERE id = NEW.task_id;
    IF v_task_ws IS NULL OR v_task_ws IS DISTINCT FROM NEW.workspace_id THEN
      RAISE EXCEPTION 'Media task_id must belong to the same workspace as media_items.workspace_id'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.uploaded_by IS NOT NULL THEN
    IF NEW.workspace_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM workspace_members wm
      WHERE wm.workspace_id = NEW.workspace_id AND wm.user_id = NEW.uploaded_by
    ) THEN
      RAISE EXCEPTION 'Media uploader must be a member of the specified workspace'
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF NEW.conversation_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM conversation_members cm
      WHERE cm.conversation_id = NEW.conversation_id AND cm.user_id = NEW.uploaded_by
    ) THEN
      RAISE EXCEPTION 'Media uploader must be a member of the specified conversation'
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_media_item_consistency ON media_items;
CREATE TRIGGER trg_enforce_media_item_consistency
BEFORE INSERT OR UPDATE ON media_items
FOR EACH ROW
EXECUTE FUNCTION enforce_media_item_consistency();

-- Enforce media_upload_intents requester membership and task/workspace consistency
CREATE OR REPLACE FUNCTION enforce_media_upload_intent_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_task_ws UUID;
BEGIN
  IF NEW.workspace_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM workspace_members wm
      WHERE wm.workspace_id = NEW.workspace_id AND wm.user_id = NEW.user_id
    ) THEN
      RAISE EXCEPTION 'Upload intent user must belong to the specified workspace'
        USING ERRCODE = 'foreign_key_violation';
    END IF;

    IF NEW.task_id IS NOT NULL THEN
      SELECT workspace_id INTO v_task_ws FROM tasks WHERE id = NEW.task_id;
      IF v_task_ws IS NULL OR v_task_ws <> NEW.workspace_id THEN
        RAISE EXCEPTION 'Upload intent task_id must belong to the specified workspace'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF NEW.conversation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM conversation_members cm
    WHERE cm.conversation_id = NEW.conversation_id AND cm.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Upload intent user must belong to the specified conversation'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_media_upload_intent_consistency ON media_upload_intents;
CREATE TRIGGER trg_enforce_media_upload_intent_consistency
BEFORE INSERT OR UPDATE ON media_upload_intents
FOR EACH ROW
EXECUTE FUNCTION enforce_media_upload_intent_consistency();

-- Enforce message_attachments media scope matches the message's conversation and workspace
CREATE OR REPLACE FUNCTION enforce_message_attachment_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_msg_conv UUID;
  v_msg_ws UUID;
  v_media_conv UUID;
  v_media_ws UUID;
BEGIN
  SELECT m.conversation_id, c.workspace_id
  INTO v_msg_conv, v_msg_ws
  FROM messages m
  JOIN conversations c ON c.id = m.conversation_id
  WHERE m.id = NEW.message_id;

  SELECT mi.conversation_id, mi.workspace_id
  INTO v_media_conv, v_media_ws
  FROM media_items mi
  WHERE mi.id = NEW.media_id;

  IF v_msg_conv IS NULL OR (v_media_conv IS NULL AND v_media_ws IS NULL) THEN
    RAISE EXCEPTION 'Invalid message or media reference'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF NOT (
    (
      v_media_conv IS NOT NULL
      AND v_media_conv = v_msg_conv
      AND (v_media_ws IS NULL OR v_msg_ws IS NULL OR v_media_ws = v_msg_ws)
    )
    OR (
      v_media_conv IS NULL
      AND v_msg_ws IS NOT NULL
      AND v_media_ws = v_msg_ws
    )
  ) THEN
    RAISE EXCEPTION 'Attachment media scope does not match message conversation'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_message_attachment_consistency ON message_attachments;
CREATE TRIGGER trg_enforce_message_attachment_consistency
BEFORE INSERT OR UPDATE ON message_attachments
FOR EACH ROW
EXECUTE FUNCTION enforce_message_attachment_consistency();

-- Enforce memories.cover_media_id and memory_media.media_id match memory.workspace_id
CREATE OR REPLACE FUNCTION enforce_memory_cover_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_media_ws UUID;
BEGIN
  IF NEW.cover_media_id IS NOT NULL THEN
    SELECT workspace_id INTO v_media_ws FROM media_items WHERE id = NEW.cover_media_id;
    IF v_media_ws IS NULL OR v_media_ws <> NEW.workspace_id THEN
      RAISE EXCEPTION 'Memory cover_media_id must belong to the same workspace'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_memory_cover_consistency ON memories;
CREATE TRIGGER trg_enforce_memory_cover_consistency
BEFORE INSERT OR UPDATE ON memories
FOR EACH ROW
EXECUTE FUNCTION enforce_memory_cover_consistency();

CREATE OR REPLACE FUNCTION enforce_memory_media_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_mem_ws UUID;
  v_media_ws UUID;
BEGIN
  SELECT workspace_id INTO v_mem_ws FROM memories WHERE id = NEW.memory_id;
  SELECT workspace_id INTO v_media_ws FROM media_items WHERE id = NEW.media_id;
  IF v_mem_ws IS NULL OR v_media_ws IS NULL OR v_mem_ws <> v_media_ws THEN
    RAISE EXCEPTION 'Memory media item must belong to the same workspace as memory'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_memory_media_consistency ON memory_media;
CREATE TRIGGER trg_enforce_memory_media_consistency
BEFORE INSERT OR UPDATE ON memory_media
FOR EACH ROW
EXECUTE FUNCTION enforce_memory_media_consistency();

CREATE OR REPLACE FUNCTION enforce_memory_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.workspace_id <> OLD.workspace_id THEN
    RAISE EXCEPTION 'Memory id and workspace_id are immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.created_by IS DISTINCT FROM OLD.created_by AND NEW.created_by IS NOT NULL THEN
    RAISE EXCEPTION 'Memory created_by is immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_memory_immutability ON memories;
CREATE TRIGGER trg_enforce_memory_immutability
BEFORE UPDATE ON memories
FOR EACH ROW
EXECUTE FUNCTION enforce_memory_immutability();

-- ============================================================================
-- 7. SERVER-ONLY ATOMIC DELETION HELPER RPC & CONVERSATION MEMBERSHIP HELPER
-- ============================================================================

CREATE OR REPLACE FUNCTION is_conversation_member(p_conversation_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM conversation_members cm
    WHERE cm.conversation_id = p_conversation_id AND cm.user_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION is_conversation_member(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION is_conversation_member(UUID) TO authenticated, service_role;

-- Canonical 64-bit advisory lock keyspace shared across ALL workspace mutations:
-- pg_advisory_xact_lock(hashtextextended('ws:' || workspace_id::text, 0))
-- Aligns enforce_max_two_workspace_members(), redeem_invite_code(), and
-- prepare_account_deletion() onto the exact same lock order:
-- advisory ws lock -> workspaces row -> workspace_members (ordered by user_id ASC) -> invite_codes.
CREATE OR REPLACE FUNCTION enforce_max_two_workspace_members()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  member_count INTEGER;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ws:' || NEW.workspace_id::text, 0));
  SELECT COUNT(*) INTO member_count
  FROM workspace_members
  WHERE workspace_id = NEW.workspace_id;

  IF member_count >= 2 THEN
    RAISE EXCEPTION 'Workspace capacity reached: maximum of 2 members allowed'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION redeem_invite_code(p_code_hash TEXT, p_user_id UUID)
RETURNS workspaces
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ws_id UUID;
  v_invite invite_codes;
  v_ws workspaces;
  v_member_count INTEGER;
  v_owner_id UUID;
  v_joiner_name TEXT;
BEGIN
  -- Lookup target workspace without row locks first to preserve global lock hierarchy
  SELECT workspace_id INTO v_ws_id
  FROM invite_codes
  WHERE code_hash = p_code_hash;

  IF v_ws_id IS NULL THEN
    RAISE EXCEPTION 'Invalid invitation code'
      USING ERRCODE = 'no_data_found';
  END IF;

  -- Lock 1: workspace-level transaction advisory lock
  PERFORM pg_advisory_xact_lock(hashtextextended('ws:' || v_ws_id::text, 0));

  -- Lock 2: parent workspace row
  SELECT * INTO v_ws
  FROM workspaces
  WHERE id = v_ws_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid invitation code'
      USING ERRCODE = 'no_data_found';
  END IF;

  -- Lock 3: deterministic child workspace_members rows, then re-read state
  PERFORM user_id
  FROM workspace_members
  WHERE workspace_id = v_ws.id
  ORDER BY user_id ASC
  FOR UPDATE;

  IF EXISTS (SELECT 1 FROM workspace_members WHERE user_id = p_user_id) THEN
    RAISE EXCEPTION 'You already belong to a workspace'
      USING ERRCODE = 'unique_violation';
  END IF;

  -- Lock 4: invite_codes row after workspace + membership locks
  SELECT * INTO v_invite
  FROM invite_codes
  WHERE code_hash = p_code_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid invitation code'
      USING ERRCODE = 'no_data_found';
  END IF;

  IF v_invite.used_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation code has already been used'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_invite.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation code has expired'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT COUNT(*) INTO v_member_count
  FROM workspace_members
  WHERE workspace_id = v_ws.id;

  IF v_member_count >= 2 THEN
    RAISE EXCEPTION 'Workspace already has 2 members'
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE invite_codes
  SET used_at = NOW(), used_by = p_user_id
  WHERE id = v_invite.id;

  INSERT INTO workspace_members (workspace_id, user_id, role)
  VALUES (v_ws.id, p_user_id, 'partner');

  SELECT display_name INTO v_joiner_name FROM profiles WHERE id = p_user_id;

  INSERT INTO activity_logs (workspace_id, actor_id, action, entity_type, entity_id, summary)
  VALUES (
    v_ws.id,
    p_user_id,
    'member_joined',
    'workspace',
    v_ws.id,
    COALESCE(v_joiner_name, 'Partner') || ' joined the workspace'
  );

  SELECT user_id INTO v_owner_id
  FROM workspace_members
  WHERE workspace_id = v_ws.id AND user_id <> p_user_id
  ORDER BY joined_at ASC, user_id ASC
  LIMIT 1;

  IF v_owner_id IS NOT NULL THEN
    INSERT INTO notifications (workspace_id, user_id, title, body, link)
    VALUES (
      v_ws.id,
      v_owner_id,
      'Your partner joined Togetherly',
      COALESCE(v_joiner_name, 'Your partner') || ' joined "' || v_ws.name || '".',
      '/together'
    );
  END IF;

  RETURN v_ws;
END;
$$;

REVOKE ALL ON FUNCTION redeem_invite_code(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION redeem_invite_code(TEXT, UUID) TO service_role;

-- Atomically transfers workspace ownership & group admins, deletes genuinely empty scopes,
-- and enqueues ONLY unreferenced/solo Storage object paths into storage_cleanup_queue
-- inside the same transaction as account deletion.
CREATE OR REPLACE FUNCTION prepare_account_deletion(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ws_ids UUID[];
  v_ws_id UUID;
  v_ws workspaces;
  v_self_role workspace_role;
  v_partner_id UUID;
  v_deleted_workspaces UUID[] := ARRAY[]::UUID[];
  v_transferred_workspaces JSONB := '[]'::jsonb;
  v_conv_ids UUID[];
  v_conv_id UUID;
  v_conv conversations;
  v_conv_role conversation_role;
  v_next_admin UUID;
  v_deleted_convs UUID[] := ARRAY[]::UUID[];
  v_avatar_url TEXT;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'p_user_id cannot be null'
      USING ERRCODE = 'null_value_not_allowed';
  END IF;

  -- 0. Enqueue strictly user-owned personal Storage objects (never external URLs, never partner media)
  SELECT avatar_url INTO v_avatar_url
  FROM profiles
  WHERE id = p_user_id;

  IF v_avatar_url IS NOT NULL AND v_avatar_url LIKE ('avatars/' || p_user_id::text || '/%') THEN
    INSERT INTO storage_cleanup_queue (storage_path)
    VALUES (v_avatar_url)
    ON CONFLICT (storage_path) DO NOTHING;
  END IF;

  INSERT INTO storage_cleanup_queue (storage_path)
  SELECT mui.storage_path
  FROM media_upload_intents mui
  WHERE mui.user_id = p_user_id
    AND mui.completed_at IS NULL
  ON CONFLICT (storage_path) DO NOTHING;

  -- 1. Workspace continuity (ordered canonically by 64-bit advisory lock key, then UUID; NO pre-locks)
  SELECT COALESCE(array_agg(s.workspace_id ORDER BY s.lock_key ASC, s.workspace_id ASC), ARRAY[]::UUID[])
  INTO v_ws_ids
  FROM (
    SELECT DISTINCT wm.workspace_id, hashtextextended('ws:' || wm.workspace_id::text, 0) AS lock_key
    FROM workspace_members wm
    WHERE wm.user_id = p_user_id
  ) s;

  FOREACH v_ws_id IN ARRAY v_ws_ids
  LOOP
    -- Lock 1: workspace advisory lock
    PERFORM pg_advisory_xact_lock(hashtextextended('ws:' || v_ws_id::text, 0));

    -- Lock 2: parent workspaces row
    SELECT * INTO v_ws
    FROM workspaces
    WHERE id = v_ws_id
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    -- Lock 3: all child workspace_members deterministically, then re-read current state
    PERFORM user_id
    FROM workspace_members
    WHERE workspace_id = v_ws_id
    ORDER BY user_id ASC
    FOR UPDATE;

    SELECT role INTO v_self_role
    FROM workspace_members
    WHERE workspace_id = v_ws_id AND user_id = p_user_id;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    SELECT user_id INTO v_partner_id
    FROM workspace_members
    WHERE workspace_id = v_ws_id AND user_id <> p_user_id
    ORDER BY (role = 'owner') DESC, joined_at ASC, user_id ASC
    LIMIT 1;

    IF v_partner_id IS NOT NULL THEN
      IF v_self_role = 'owner' THEN
        UPDATE workspace_members
        SET role = 'owner'
        WHERE workspace_id = v_ws_id AND user_id = v_partner_id;
      END IF;
      UPDATE workspaces
      SET created_by = CASE WHEN created_by = p_user_id THEN v_partner_id ELSE created_by END
      WHERE id = v_ws_id;

      v_transferred_workspaces := v_transferred_workspaces || jsonb_build_array(
        jsonb_build_object('workspace_id', v_ws_id, 'partner_id', v_partner_id)
      );
    ELSE
      -- Solo workspace is genuinely empty; enqueue cover + media before deleting parent row
      IF v_ws.image_path IS NOT NULL AND char_length(trim(v_ws.image_path)) > 0 THEN
        INSERT INTO storage_cleanup_queue (storage_path)
        VALUES (v_ws.image_path)
        ON CONFLICT (storage_path) DO NOTHING;
      END IF;

      INSERT INTO storage_cleanup_queue (storage_path)
      SELECT mi.storage_path
      FROM media_items mi
      WHERE mi.workspace_id = v_ws_id
      ON CONFLICT (storage_path) DO NOTHING;

      DELETE FROM workspaces WHERE id = v_ws_id;
      v_deleted_workspaces := array_append(v_deleted_workspaces, v_ws_id);
    END IF;
  END LOOP;

  -- 2. Conversation continuity (strictly after workspaces; ordered canonically by 64-bit lock key, then UUID)
  SELECT COALESCE(array_agg(s.conversation_id ORDER BY s.lock_key ASC, s.conversation_id ASC), ARRAY[]::UUID[])
  INTO v_conv_ids
  FROM (
    SELECT DISTINCT cm.conversation_id, hashtextextended('conv:' || cm.conversation_id::text, 0) AS lock_key
    FROM conversation_members cm
    WHERE cm.user_id = p_user_id
  ) s;

  FOREACH v_conv_id IN ARRAY v_conv_ids
  LOOP
    -- Lock 1: conversation advisory lock
    PERFORM pg_advisory_xact_lock(hashtextextended('conv:' || v_conv_id::text, 0));

    -- Lock 2: parent conversations row
    SELECT * INTO v_conv
    FROM conversations
    WHERE id = v_conv_id
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    -- Lock 3: all child conversation_members deterministically, then re-read current state
    PERFORM user_id
    FROM conversation_members
    WHERE conversation_id = v_conv_id
    ORDER BY user_id ASC
    FOR UPDATE;

    SELECT role INTO v_conv_role
    FROM conversation_members
    WHERE conversation_id = v_conv_id AND user_id = p_user_id;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    SELECT user_id INTO v_next_admin
    FROM conversation_members
    WHERE conversation_id = v_conv_id AND user_id <> p_user_id
    ORDER BY (role = 'admin') DESC, joined_at ASC, user_id ASC
    LIMIT 1;

    IF v_next_admin IS NULL THEN
      -- Last member; conversation is genuinely empty; enqueue cover + media before delete
      IF v_conv.image_path IS NOT NULL AND char_length(trim(v_conv.image_path)) > 0 THEN
        INSERT INTO storage_cleanup_queue (storage_path)
        VALUES (v_conv.image_path)
        ON CONFLICT (storage_path) DO NOTHING;
      END IF;

      INSERT INTO storage_cleanup_queue (storage_path)
      SELECT mi.storage_path
      FROM media_items mi
      WHERE mi.conversation_id = v_conv_id
      ON CONFLICT (storage_path) DO NOTHING;

      DELETE FROM conversations WHERE id = v_conv_id;
      v_deleted_convs := array_append(v_deleted_convs, v_conv_id);
    ELSIF v_conv_role = 'admin' THEN
      UPDATE conversation_members
      SET role = 'admin'
      WHERE conversation_id = v_conv_id AND user_id = v_next_admin;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'deleted_workspace_ids', to_jsonb(v_deleted_workspaces),
    'transferred_workspaces', v_transferred_workspaces,
    'deleted_conversation_ids', to_jsonb(v_deleted_convs)
  );
END;
$$;

REVOKE ALL ON FUNCTION prepare_account_deletion(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION prepare_account_deletion(UUID) TO service_role;

-- Worker-free durable Storage cleanup claim & completion RPCs (service_role only)
CREATE OR REPLACE FUNCTION claim_storage_cleanup_batch(
  p_limit INTEGER DEFAULT 20,
  p_lease_seconds INTEGER DEFAULT 120
)
RETURNS TABLE (
  id UUID,
  storage_bucket TEXT,
  storage_path TEXT,
  attempts INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_batch_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
  v_lease_secs INTEGER := LEAST(GREATEST(COALESCE(p_lease_seconds, 120), 30), 600);
  v_row storage_cleanup_queue;
  v_still_referenced BOOLEAN;
BEGIN
  FOR v_row IN
    SELECT q.*
    FROM storage_cleanup_queue q
    WHERE q.next_retry_at <= NOW()
      AND (q.claimed_until IS NULL OR q.claimed_until < NOW())
    ORDER BY q.next_retry_at ASC, q.created_at ASC
    LIMIT v_batch_limit
    FOR UPDATE SKIP LOCKED
  LOOP
    SELECT (
      EXISTS (SELECT 1 FROM media_items mi WHERE mi.storage_path = v_row.storage_path)
      OR EXISTS (SELECT 1 FROM workspaces w WHERE w.image_path = v_row.storage_path)
      OR EXISTS (SELECT 1 FROM conversations c WHERE c.image_path = v_row.storage_path)
      OR EXISTS (SELECT 1 FROM profiles p WHERE p.avatar_url = v_row.storage_path)
    ) INTO v_still_referenced;

    IF v_still_referenced THEN
      -- Safety guard: path is still referenced in DB; drop queue item without deleting object
      DELETE FROM storage_cleanup_queue q WHERE q.id = v_row.id;
      CONTINUE;
    END IF;

    UPDATE storage_cleanup_queue q
    SET claimed_until = NOW() + make_interval(secs => v_lease_secs)
    WHERE q.id = v_row.id;

    id := v_row.id;
    storage_bucket := v_row.storage_bucket;
    storage_path := v_row.storage_path;
    attempts := v_row.attempts;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION claim_storage_cleanup_batch(INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION claim_storage_cleanup_batch(INTEGER, INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION complete_storage_cleanup_item(
  p_id UUID,
  p_deleted BOOLEAN,
  p_error TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_next_attempts INTEGER;
  v_backoff_minutes INTEGER;
BEGIN
  IF p_deleted THEN
    DELETE FROM storage_cleanup_queue WHERE id = p_id;
  ELSE
    SELECT attempts + 1 INTO v_next_attempts
    FROM storage_cleanup_queue
    WHERE id = p_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN;
    END IF;

    -- Bounded exponential backoff: 2, 4, 8, 16, 32, 60 minutes
    v_backoff_minutes := LEAST(60, (1 << LEAST(v_next_attempts, 6)));

    UPDATE storage_cleanup_queue
    SET attempts = v_next_attempts,
        last_error = left(COALESCE(p_error, 'Storage removal failed'), 500),
        claimed_until = NULL,
        next_retry_at = NOW() + make_interval(mins => v_backoff_minutes)
    WHERE id = p_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION complete_storage_cleanup_item(UUID, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION complete_storage_cleanup_item(UUID, BOOLEAN, TEXT) TO service_role;

-- Atomic BEFORE DELETE trigger on profiles so Supabase Auth admin.deleteUser()
-- executes account deletion, ownership transfer, and empty workspace/conversation
-- cleanup inside a single PostgreSQL transaction (prevents partial transfer on deleteUser failure).
CREATE OR REPLACE FUNCTION handle_profile_before_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM prepare_account_deletion(OLD.id);
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION handle_profile_before_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_profiles_before_delete ON profiles;
CREATE TRIGGER trg_profiles_before_delete
BEFORE DELETE ON profiles
FOR EACH ROW
EXECUTE FUNCTION handle_profile_before_delete();

-- ============================================================================
-- 8. ROW LEVEL SECURITY & GRANTS
-- ============================================================================

ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversation_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_read_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE media_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE media_upload_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE memory_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage_cleanup_queue ENABLE ROW LEVEL SECURITY;

-- Conversations & members (creation & membership changes are server-only via service_role)
DROP POLICY IF EXISTS "conversations_select_member" ON conversations;
CREATE POLICY "conversations_select_member" ON conversations
  FOR SELECT USING (is_conversation_member(id));

DROP POLICY IF EXISTS "conversations_update_admin" ON conversations;
CREATE POLICY "conversations_update_admin" ON conversations
  FOR UPDATE USING (
    conversations.type = 'group'
    AND EXISTS (
      SELECT 1 FROM conversation_members cm
      WHERE cm.conversation_id = conversations.id
        AND cm.user_id = auth.uid()
        AND cm.role = 'admin'
    )
  )
  WITH CHECK (
    conversations.type = 'group'
    AND EXISTS (
      SELECT 1 FROM conversation_members cm
      WHERE cm.conversation_id = conversations.id
        AND cm.user_id = auth.uid()
        AND cm.role = 'admin'
    )
  );

DROP POLICY IF EXISTS "conversation_members_select_member" ON conversation_members;
CREATE POLICY "conversation_members_select_member" ON conversation_members
  FOR SELECT USING (is_conversation_member(conversation_id));

-- Messages & attachments (immutability trigger prevents conversation/sender tampering)
DROP POLICY IF EXISTS "messages_select_member" ON messages;
CREATE POLICY "messages_select_member" ON messages
  FOR SELECT USING (is_conversation_member(conversation_id));

DROP POLICY IF EXISTS "messages_insert_member" ON messages;
CREATE POLICY "messages_insert_member" ON messages
  FOR INSERT WITH CHECK (is_conversation_member(conversation_id) AND sender_id = auth.uid());

DROP POLICY IF EXISTS "messages_update_sender" ON messages;
CREATE POLICY "messages_update_sender" ON messages
  FOR UPDATE USING (is_conversation_member(conversation_id) AND sender_id = auth.uid())
  WITH CHECK (is_conversation_member(conversation_id) AND sender_id = auth.uid());

DROP POLICY IF EXISTS "message_attachments_select_member" ON message_attachments;
CREATE POLICY "message_attachments_select_member" ON message_attachments
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM messages m
      WHERE m.id = message_attachments.message_id AND is_conversation_member(m.conversation_id)
    )
  );

DROP POLICY IF EXISTS "message_read_states_self" ON message_read_states;
CREATE POLICY "message_read_states_self" ON message_read_states
  FOR ALL USING (is_conversation_member(conversation_id) AND user_id = auth.uid())
  WITH CHECK (is_conversation_member(conversation_id) AND user_id = auth.uid());

-- Media items: inserts happen strictly through server API after storage object verification;
-- SELECT requires membership in EVERY non-null scope to prevent dual-scope OR bypass.
DROP POLICY IF EXISTS "media_items_select_authorized" ON media_items;
CREATE POLICY "media_items_select_authorized" ON media_items
  FOR SELECT USING (
    (workspace_id IS NOT NULL OR conversation_id IS NOT NULL)
    AND (workspace_id IS NULL OR is_workspace_member(workspace_id))
    AND (conversation_id IS NULL OR is_conversation_member(conversation_id))
  );

DROP POLICY IF EXISTS "media_items_insert_authorized" ON media_items;
-- Intentionally NO permissive INSERT policy for authenticated role:
-- media_items rows are committed exclusively by the API after confirming the signed Storage upload.

DROP POLICY IF EXISTS "media_items_delete_owner" ON media_items;
DROP POLICY IF EXISTS "media_items_delete_authorized" ON media_items;
CREATE POLICY "media_items_delete_authorized" ON media_items
  FOR DELETE USING (
    (workspace_id IS NULL OR is_workspace_member(workspace_id))
    AND (conversation_id IS NULL OR is_conversation_member(conversation_id))
    AND (
      uploaded_by = auth.uid()
      OR (
        workspace_id IS NOT NULL
        AND conversation_id IS NULL
        AND (
          uploaded_by IS NULL
          OR EXISTS (
            SELECT 1 FROM workspace_members wm
            WHERE wm.workspace_id = media_items.workspace_id
              AND wm.user_id = auth.uid()
              AND wm.role = 'owner'
          )
        )
      )
    )
  );

-- Upload intents: self-read within active workspace/conversation only; creation/completion handled via API
DROP POLICY IF EXISTS "media_upload_intents_select_self" ON media_upload_intents;
CREATE POLICY "media_upload_intents_select_self" ON media_upload_intents
  FOR SELECT USING (
    user_id = auth.uid()
    AND (
      (workspace_id IS NOT NULL AND is_workspace_member(workspace_id))
      OR (conversation_id IS NOT NULL AND is_conversation_member(conversation_id))
    )
  );

-- Memories (split policies prevent created_by spoofing on INSERT)
DROP POLICY IF EXISTS "memories_all_workspace_member" ON memories;
DROP POLICY IF EXISTS "memories_select_workspace_member" ON memories;
CREATE POLICY "memories_select_workspace_member" ON memories
  FOR SELECT USING (is_workspace_member(workspace_id));

DROP POLICY IF EXISTS "memories_insert_workspace_member" ON memories;
CREATE POLICY "memories_insert_workspace_member" ON memories
  FOR INSERT WITH CHECK (is_workspace_member(workspace_id) AND created_by = auth.uid());

DROP POLICY IF EXISTS "memories_update_workspace_member" ON memories;
CREATE POLICY "memories_update_workspace_member" ON memories
  FOR UPDATE USING (is_workspace_member(workspace_id))
  WITH CHECK (is_workspace_member(workspace_id));

DROP POLICY IF EXISTS "memories_delete_workspace_member" ON memories;
CREATE POLICY "memories_delete_workspace_member" ON memories
  FOR DELETE USING (is_workspace_member(workspace_id));

DROP POLICY IF EXISTS "memory_media_all_workspace_member" ON memory_media;
CREATE POLICY "memory_media_all_workspace_member" ON memory_media
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM memories m WHERE m.id = memory_media.memory_id AND is_workspace_member(m.workspace_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM memories m WHERE m.id = memory_media.memory_id AND is_workspace_member(m.workspace_id)
    )
  );

-- Web push subscriptions: strictly own rows only
DROP POLICY IF EXISTS "push_subscriptions_self" ON push_subscriptions;
CREATE POLICY "push_subscriptions_self" ON push_subscriptions
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- Table Grants (Strictly scoped to the 10 new Migration 003 tables;
-- leaves all Migration 001/002 tables, sequences, and functions untouched,
-- uses explicit DML privileges for service_role instead of GRANT ALL,
-- restricts client UPDATE on conversations strictly to (name, image_path),
-- and neutralizes any permissive schema default privileges on new tables.)
REVOKE ALL ON TABLE conversations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE conversations TO service_role;
GRANT SELECT ON TABLE conversations TO authenticated;
GRANT UPDATE (name, image_path) ON TABLE conversations TO authenticated;

REVOKE ALL ON TABLE conversation_members FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE conversation_members TO service_role;
GRANT SELECT ON TABLE conversation_members TO authenticated;

REVOKE ALL ON TABLE messages FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE messages TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE messages TO authenticated;

REVOKE ALL ON TABLE message_read_states FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE message_read_states TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE message_read_states TO authenticated;

REVOKE ALL ON TABLE media_items FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE media_items TO service_role;
GRANT SELECT, DELETE ON TABLE media_items TO authenticated;

REVOKE ALL ON TABLE media_upload_intents FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE media_upload_intents TO service_role;
GRANT SELECT ON TABLE media_upload_intents TO authenticated;

REVOKE ALL ON TABLE message_attachments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE message_attachments TO service_role;
GRANT SELECT ON TABLE message_attachments TO authenticated;

REVOKE ALL ON TABLE memories FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE memories TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE memories TO authenticated;

REVOKE ALL ON TABLE memory_media FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE memory_media TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE memory_media TO authenticated;

REVOKE ALL ON TABLE push_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE push_subscriptions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE push_subscriptions TO authenticated;

-- Server-only queue: zero authenticated, anon, or PUBLIC access
REVOKE ALL ON TABLE storage_cleanup_queue FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE storage_cleanup_queue TO service_role;
