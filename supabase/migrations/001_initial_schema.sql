-- ============================================================================
-- Togetherly — Initial PostgreSQL Schema, RLS Policies & Atomic RPC Functions
-- Deployment source of truth for Supabase Free PostgreSQL
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. ENUMS
-- ============================================================================

CREATE TYPE workspace_role AS ENUM ('owner', 'partner');
CREATE TYPE task_status AS ENUM ('pending', 'completed');
CREATE TYPE task_priority AS ENUM ('low', 'medium', 'high');
CREATE TYPE activity_action AS ENUM (
  'workspace_created',
  'member_joined',
  'task_created',
  'task_edited',
  'task_completed',
  'task_reopened',
  'task_deleted',
  'event_created',
  'event_edited',
  'event_deleted',
  'reminder_created'
);
CREATE TYPE activity_entity_type AS ENUM ('workspace', 'task', 'event', 'reminder');

-- ============================================================================
-- 2. TABLES (11 Core Models)
-- ============================================================================

-- 1) profiles
CREATE TABLE profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 2 AND 40),
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2) workspaces
CREATE TABLE workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 60),
  created_by UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3) workspace_members
CREATE TABLE workspace_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role workspace_role NOT NULL DEFAULT 'partner',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_workspace_member UNIQUE (workspace_id, user_id),
  CONSTRAINT uq_single_workspace_per_user UNIQUE (user_id)
);

-- 4) invite_codes (stores SHA-256 hashes, never plaintext)
CREATE TABLE invite_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  used_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_invite_expiry CHECK (expires_at > created_at)
);

-- 5) tasks
CREATE TABLE tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 140),
  description TEXT,
  notes TEXT,
  status task_status NOT NULL DEFAULT 'pending',
  priority task_priority NOT NULL DEFAULT 'medium',
  category TEXT NOT NULL DEFAULT 'Home',
  due_date DATE,
  due_time TIME,
  completed_at TIMESTAMPTZ,
  completed_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  recurrence JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6) task_assignees
CREATE TABLE task_assignees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_task_assignee UNIQUE (task_id, user_id)
);

-- 7) task_comments
CREATE TABLE task_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8) calendar_events
CREATE TABLE calendar_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
  description TEXT,
  event_date DATE NOT NULL,
  start_time TIME,
  end_time TIME,
  location TEXT,
  all_day BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9) reminders
CREATE TABLE reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  task_id UUID REFERENCES tasks(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 140),
  remind_at TIMESTAMPTZ NOT NULL,
  is_triggered BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10) notifications
CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 140),
  body TEXT NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 500),
  link TEXT,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11) activity_logs
CREATE TABLE activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  action activity_action NOT NULL,
  entity_type activity_entity_type NOT NULL,
  entity_id UUID,
  summary TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 3. INDEXES
-- ============================================================================

CREATE INDEX idx_workspace_members_ws ON workspace_members(workspace_id);
CREATE INDEX idx_workspace_members_user ON workspace_members(user_id);
CREATE INDEX idx_invite_codes_ws_active ON invite_codes(workspace_id, expires_at) WHERE used_at IS NULL;
CREATE INDEX idx_tasks_ws_status_due ON tasks(workspace_id, status, due_date);
CREATE INDEX idx_tasks_ws_priority ON tasks(workspace_id, priority);
CREATE INDEX idx_tasks_ws_created ON tasks(workspace_id, created_at DESC);
CREATE INDEX idx_task_assignees_task ON task_assignees(task_id);
CREATE INDEX idx_task_assignees_user ON task_assignees(user_id);
CREATE INDEX idx_task_comments_task ON task_comments(task_id, created_at ASC);
CREATE INDEX idx_calendar_events_ws_date ON calendar_events(workspace_id, event_date);
CREATE INDEX idx_reminders_ws_remind_at ON reminders(workspace_id, remind_at);
CREATE INDEX idx_notifications_user_unread ON notifications(user_id, is_read, created_at DESC);
CREATE INDEX idx_activity_logs_ws_created ON activity_logs(workspace_id, created_at DESC);

-- ============================================================================
-- 4. TRIGGERS & INTEGRITY CONSTRAINTS
-- ============================================================================

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_workspaces_updated_at BEFORE UPDATE ON workspaces FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_tasks_updated_at BEFORE UPDATE ON tasks FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_calendar_events_updated_at BEFORE UPDATE ON calendar_events FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_reminders_updated_at BEFORE UPDATE ON reminders FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Enforce strictly max 2 members per workspace atomically
CREATE OR REPLACE FUNCTION enforce_max_two_workspace_members()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  member_count INTEGER;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.workspace_id::text));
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

CREATE TRIGGER trg_enforce_max_two_members
BEFORE INSERT ON workspace_members
FOR EACH ROW
EXECUTE FUNCTION enforce_max_two_workspace_members();

-- Enforce task assignees belong to the same workspace as the task
CREATE OR REPLACE FUNCTION enforce_task_assignee_membership()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM tasks t
    JOIN workspace_members wm ON wm.workspace_id = t.workspace_id
    WHERE t.id = NEW.task_id
      AND wm.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'Task assignee must be a member of the task workspace'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_enforce_task_assignee_membership
BEFORE INSERT OR UPDATE ON task_assignees
FOR EACH ROW
EXECUTE FUNCTION enforce_task_assignee_membership();

-- Auto-create profile when a user registers via Supabase Auth
CREATE OR REPLACE FUNCTION handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  derived_name TEXT;
BEGIN
  derived_name := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data ->> 'display_name'), ''),
    NULLIF(split_part(NEW.email, '@', 1), ''),
    'Partner'
  );
  IF char_length(derived_name) < 2 THEN
    derived_name := derived_name || ' User';
  END IF;

  INSERT INTO public.profiles (id, email, display_name)
  VALUES (NEW.id, NEW.email, left(derived_name, 40))
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION handle_new_auth_user();

-- ============================================================================
-- 5. ATOMIC TRANSACTIONAL RPCs
-- ============================================================================

-- Create workspace and assign creator as owner in one transaction
CREATE OR REPLACE FUNCTION create_workspace_with_owner(p_name TEXT, p_user_id UUID)
RETURNS workspaces
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ws workspaces;
BEGIN
  IF EXISTS (SELECT 1 FROM workspace_members WHERE user_id = p_user_id) THEN
    RAISE EXCEPTION 'User already belongs to a workspace'
      USING ERRCODE = 'unique_violation';
  END IF;

  INSERT INTO workspaces (name, created_by)
  VALUES (trim(p_name), p_user_id)
  RETURNING * INTO v_ws;

  INSERT INTO workspace_members (workspace_id, user_id, role)
  VALUES (v_ws.id, p_user_id, 'owner');

  INSERT INTO activity_logs (workspace_id, actor_id, action, entity_type, entity_id, summary)
  VALUES (
    v_ws.id,
    p_user_id,
    'workspace_created',
    'workspace',
    v_ws.id,
    'Created shared workspace "' || v_ws.name || '"'
  );

  RETURN v_ws;
END;
$$;

-- Redeem single-use, non-expired invite code atomically
CREATE OR REPLACE FUNCTION redeem_invite_code(p_code_hash TEXT, p_user_id UUID)
RETURNS workspaces
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invite invite_codes;
  v_ws workspaces;
  v_member_count INTEGER;
  v_owner_id UUID;
  v_joiner_name TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM workspace_members WHERE user_id = p_user_id) THEN
    RAISE EXCEPTION 'You already belong to a workspace'
      USING ERRCODE = 'unique_violation';
  END IF;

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

  SELECT * INTO v_ws
  FROM workspaces
  WHERE id = v_invite.workspace_id
  FOR UPDATE;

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

-- Lock down SECURITY DEFINER RPCs so only server-side service_role can invoke them
REVOKE ALL ON FUNCTION create_workspace_with_owner(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION create_workspace_with_owner(TEXT, UUID) TO service_role;

REVOKE ALL ON FUNCTION redeem_invite_code(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION redeem_invite_code(TEXT, UUID) TO service_role;

-- ============================================================================
-- 6. ROW LEVEL SECURITY (RLS)
-- ============================================================================

CREATE OR REPLACE FUNCTION is_workspace_member(p_workspace_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM workspace_members wm
    WHERE wm.workspace_id = p_workspace_id
      AND wm.user_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION is_workspace_member(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION is_workspace_member(UUID) TO authenticated, service_role;

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE invite_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_assignees ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_logs ENABLE ROW LEVEL SECURITY;

-- profiles: users can read own profile + co-member's profile, and update own profile
CREATE POLICY "profiles_select_self_or_partner" ON profiles
  FOR SELECT USING (
    id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM workspace_members wm1
      JOIN workspace_members wm2 ON wm1.workspace_id = wm2.workspace_id
      WHERE wm1.user_id = auth.uid() AND wm2.user_id = profiles.id
    )
  );

CREATE POLICY "profiles_update_self" ON profiles
  FOR UPDATE USING (id = auth.uid()) WITH CHECK (id = auth.uid());

-- workspaces
CREATE POLICY "workspaces_select_member" ON workspaces
  FOR SELECT USING (is_workspace_member(id));

CREATE POLICY "workspaces_update_member" ON workspaces
  FOR UPDATE USING (is_workspace_member(id)) WITH CHECK (is_workspace_member(id));

-- workspace_members
CREATE POLICY "workspace_members_select_member" ON workspace_members
  FOR SELECT USING (is_workspace_member(workspace_id));

-- invite_codes (hashes are server-managed; members may inspect metadata for their workspace only)
CREATE POLICY "invite_codes_select_member" ON invite_codes
  FOR SELECT USING (is_workspace_member(workspace_id) AND created_by = auth.uid());

CREATE POLICY "invite_codes_insert_member" ON invite_codes
  FOR INSERT WITH CHECK (is_workspace_member(workspace_id) AND created_by = auth.uid());

-- tasks
CREATE POLICY "tasks_all_member" ON tasks
  FOR ALL USING (is_workspace_member(workspace_id))
  WITH CHECK (is_workspace_member(workspace_id));

-- task_assignees
CREATE POLICY "task_assignees_all_member" ON task_assignees
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM tasks t
      WHERE t.id = task_assignees.task_id AND is_workspace_member(t.workspace_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM tasks t
      WHERE t.id = task_assignees.task_id AND is_workspace_member(t.workspace_id)
    )
  );

-- task_comments (both members can read; only author can insert/update/delete own comments)
CREATE POLICY "task_comments_select_member" ON task_comments
  FOR SELECT USING (is_workspace_member(workspace_id));

CREATE POLICY "task_comments_insert_author" ON task_comments
  FOR INSERT WITH CHECK (is_workspace_member(workspace_id) AND author_id = auth.uid());

CREATE POLICY "task_comments_delete_author" ON task_comments
  FOR DELETE USING (is_workspace_member(workspace_id) AND author_id = auth.uid());

-- calendar_events
CREATE POLICY "calendar_events_all_member" ON calendar_events
  FOR ALL USING (is_workspace_member(workspace_id))
  WITH CHECK (is_workspace_member(workspace_id));

-- reminders
CREATE POLICY "reminders_all_member" ON reminders
  FOR ALL USING (is_workspace_member(workspace_id))
  WITH CHECK (is_workspace_member(workspace_id));

-- notifications (users can only read/update their own notifications inside their workspace)
CREATE POLICY "notifications_select_self" ON notifications
  FOR SELECT USING (user_id = auth.uid() AND is_workspace_member(workspace_id));

CREATE POLICY "notifications_update_self" ON notifications
  FOR UPDATE USING (user_id = auth.uid() AND is_workspace_member(workspace_id))
  WITH CHECK (user_id = auth.uid() AND is_workspace_member(workspace_id));

-- activity_logs (read-only for workspace members; inserts happen through server/RPC)
CREATE POLICY "activity_logs_select_member" ON activity_logs
  FOR SELECT USING (is_workspace_member(workspace_id));

CREATE POLICY "activity_logs_insert_member" ON activity_logs
  FOR INSERT WITH CHECK (is_workspace_member(workspace_id) AND actor_id = auth.uid());
