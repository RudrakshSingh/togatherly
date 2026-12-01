-- ============================================================================
-- Togetherly — Separate Rollback Script for Migration 003
-- Drops ONLY Phase C–F tables, helper RPCs, triggers, indexes, and columns
-- introduced by 003_expansion_chat_media_memories_settings.sql.
-- Preserves all Migration 001 & 002 tables and existing user data.
--
-- IRREVERSIBLE LIMITATIONS (does NOT claim exact bit-for-bit 001+002 restore):
-- 1. Enum values added via `ALTER TYPE ... ADD VALUE` (`activity_action`,
--    `activity_entity_type`) cannot be dropped in PostgreSQL without recreating
--    those enums; unused enum values remain inert unless referenced.
-- 2. If any account deletion occurred while Migration 003 was active, surviving
--    shared records (`created_by`, `author_id`, `actor_id`) contain `NULL`
--    former-member attribution; Section 7 skips `SET NOT NULL` / `CASCADE`
--    on any table with `NULL` rows to preserve surviving partner data, and
--    previously deleted solo workspaces/profiles cannot be reconstructed.
-- 3. Any pending items in `storage_cleanup_queue` are dropped with the queue
--    table (their DB metadata was already cascaded; objects remain private).
-- ============================================================================

BEGIN;

-- 1. Drop Migration 003 tables & their indexes/policies (reverse dependency order)
DROP INDEX IF EXISTS idx_storage_cleanup_created;
DROP INDEX IF EXISTS idx_storage_cleanup_due;
DROP TABLE IF EXISTS storage_cleanup_queue CASCADE;
DROP TABLE IF EXISTS push_subscriptions CASCADE;
DROP TABLE IF EXISTS memory_media CASCADE;
DROP TABLE IF EXISTS memories CASCADE;
DROP TABLE IF EXISTS message_attachments CASCADE;
DROP TABLE IF EXISTS media_upload_intents CASCADE;
DROP TABLE IF EXISTS media_items CASCADE;
DROP TABLE IF EXISTS message_read_states CASCADE;
DROP TABLE IF EXISTS messages CASCADE;
DROP TABLE IF EXISTS conversation_members CASCADE;
DROP TABLE IF EXISTS conversations CASCADE;

-- 2. Drop Migration 003 types
DROP TYPE IF EXISTS media_kind;
DROP TYPE IF EXISTS conversation_role;
DROP TYPE IF EXISTS conversation_type;

-- 3. Drop ONLY Migration 003 functions & triggers (preserving all 001/002 functions & triggers)
DROP TRIGGER IF EXISTS trg_profiles_before_delete ON profiles;
DROP FUNCTION IF EXISTS handle_profile_before_delete();
DROP FUNCTION IF EXISTS complete_storage_cleanup_item(UUID, BOOLEAN, TEXT);
DROP FUNCTION IF EXISTS claim_storage_cleanup_batch(INTEGER, INTEGER);
DROP FUNCTION IF EXISTS prepare_account_deletion(UUID);
DROP FUNCTION IF EXISTS is_conversation_member(UUID);
DROP FUNCTION IF EXISTS enforce_memory_immutability();
DROP FUNCTION IF EXISTS enforce_memory_media_consistency();
DROP FUNCTION IF EXISTS enforce_memory_cover_consistency();
DROP FUNCTION IF EXISTS enforce_message_attachment_consistency();
DROP FUNCTION IF EXISTS enforce_media_upload_intent_consistency();
DROP FUNCTION IF EXISTS enforce_media_item_consistency();
DROP FUNCTION IF EXISTS enforce_read_state_consistency();
DROP FUNCTION IF EXISTS enforce_message_consistency();
DROP FUNCTION IF EXISTS enforce_conversation_immutability();

-- 4. Drop Migration 003 columns added to 001 tables
ALTER TABLE workspaces
  DROP COLUMN IF EXISTS preferences,
  DROP COLUMN IF EXISTS image_path;

ALTER TABLE profiles
  DROP COLUMN IF EXISTS last_active_at,
  DROP COLUMN IF EXISTS privacy_prefs,
  DROP COLUMN IF EXISTS notification_prefs;

-- 5. Drop Migration 003 nullable-FK indexes on 001 tables
DROP INDEX IF EXISTS idx_workspaces_created_by;
DROP INDEX IF EXISTS idx_invite_codes_created_by;
DROP INDEX IF EXISTS idx_tasks_created_by;
DROP INDEX IF EXISTS idx_task_comments_author;
DROP INDEX IF EXISTS idx_calendar_events_created_by;
DROP INDEX IF EXISTS idx_reminders_created_by;
DROP INDEX IF EXISTS idx_activity_logs_actor;

-- 6. Restore Migration 001 & 002 functions modified in-place by Migration 003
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

REVOKE ALL ON FUNCTION redeem_invite_code(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION redeem_invite_code(TEXT, UUID) TO service_role;

CREATE OR REPLACE FUNCTION enforce_task_comment_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_task_ws UUID;
BEGIN
  SELECT workspace_id INTO v_task_ws FROM tasks WHERE id = NEW.task_id;
  IF v_task_ws IS NULL THEN
    RAISE EXCEPTION 'Referenced task does not exist' USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF v_task_ws <> NEW.workspace_id THEN
    RAISE EXCEPTION 'Comment workspace_id must match task workspace_id' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM workspace_members wm
    WHERE wm.workspace_id = NEW.workspace_id AND wm.user_id = NEW.author_id
  ) THEN
    RAISE EXCEPTION 'Comment author must be a member of the task workspace' USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- 7. Restore FK CASCADE behavior ONLY if zero NULL rows exist from former-member deletions
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM workspaces WHERE created_by IS NULL) THEN
    ALTER TABLE workspaces DROP CONSTRAINT IF EXISTS workspaces_created_by_fkey;
    ALTER TABLE workspaces ADD CONSTRAINT workspaces_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE CASCADE;
    ALTER TABLE workspaces ALTER COLUMN created_by SET NOT NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM invite_codes WHERE created_by IS NULL) THEN
    ALTER TABLE invite_codes DROP CONSTRAINT IF EXISTS invite_codes_created_by_fkey;
    ALTER TABLE invite_codes ADD CONSTRAINT invite_codes_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE CASCADE;
    ALTER TABLE invite_codes ALTER COLUMN created_by SET NOT NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tasks WHERE created_by IS NULL) THEN
    ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_created_by_fkey;
    ALTER TABLE tasks ADD CONSTRAINT tasks_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE CASCADE;
    ALTER TABLE tasks ALTER COLUMN created_by SET NOT NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM task_comments WHERE author_id IS NULL) THEN
    ALTER TABLE task_comments DROP CONSTRAINT IF EXISTS task_comments_author_id_fkey;
    ALTER TABLE task_comments ADD CONSTRAINT task_comments_author_id_fkey FOREIGN KEY (author_id) REFERENCES profiles(id) ON DELETE CASCADE;
    ALTER TABLE task_comments ALTER COLUMN author_id SET NOT NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM calendar_events WHERE created_by IS NULL) THEN
    ALTER TABLE calendar_events DROP CONSTRAINT IF EXISTS calendar_events_created_by_fkey;
    ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE CASCADE;
    ALTER TABLE calendar_events ALTER COLUMN created_by SET NOT NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM reminders WHERE created_by IS NULL) THEN
    ALTER TABLE reminders DROP CONSTRAINT IF EXISTS reminders_created_by_fkey;
    ALTER TABLE reminders ADD CONSTRAINT reminders_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE CASCADE;
    ALTER TABLE reminders ALTER COLUMN created_by SET NOT NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM activity_logs WHERE actor_id IS NULL) THEN
    ALTER TABLE activity_logs DROP CONSTRAINT IF EXISTS activity_logs_actor_id_fkey;
    ALTER TABLE activity_logs ADD CONSTRAINT activity_logs_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES profiles(id) ON DELETE CASCADE;
    ALTER TABLE activity_logs ALTER COLUMN actor_id SET NOT NULL;
  END IF;
END $$;

COMMIT;
