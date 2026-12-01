-- ============================================================================
-- Togetherly — Incremental Migration 002
-- 1. Explicit schema/table/sequence grants for service_role & authenticated
--    (Required on newer Supabase projects; RLS still gates authenticated!)
-- 2. Task-comment & reminder workspace consistency triggers
-- 3. Read-only schema audit helper restricted strictly to service_role
-- Safe & non-destructive: does NOT drop, truncate, or reset any data.
-- ============================================================================

-- 1. Explicit Schema & Table Privileges
GRANT USAGE ON SCHEMA public TO authenticated, service_role;

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- Ensure anonymous role has zero direct access to application tables
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;

-- 2. Enforce task_comments.workspace_id matches tasks.workspace_id & author membership
CREATE OR REPLACE FUNCTION enforce_task_comment_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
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

DROP TRIGGER IF EXISTS trg_enforce_task_comment_consistency ON task_comments;
CREATE TRIGGER trg_enforce_task_comment_consistency
BEFORE INSERT OR UPDATE ON task_comments
FOR EACH ROW
EXECUTE FUNCTION enforce_task_comment_consistency();

-- 3. Enforce reminders.workspace_id matches tasks.workspace_id when task_id is set
CREATE OR REPLACE FUNCTION enforce_reminder_task_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_task_ws UUID;
BEGIN
  IF NEW.task_id IS NOT NULL THEN
    SELECT workspace_id INTO v_task_ws
    FROM tasks
    WHERE id = NEW.task_id;

    IF v_task_ws IS NULL OR v_task_ws <> NEW.workspace_id THEN
      RAISE EXCEPTION 'Reminder workspace_id must match referenced task workspace_id'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_reminder_task_consistency ON reminders;
CREATE TRIGGER trg_enforce_reminder_task_consistency
BEFORE INSERT OR UPDATE ON reminders
FOR EACH ROW
EXECUTE FUNCTION enforce_reminder_task_consistency();

-- Tighten task_comments RLS policy to also check task belongs to workspace
DROP POLICY IF EXISTS "task_comments_insert_author" ON task_comments;
CREATE POLICY "task_comments_insert_author" ON task_comments
  FOR INSERT WITH CHECK (
    is_workspace_member(workspace_id)
    AND author_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM tasks t
      WHERE t.id = task_comments.task_id AND t.workspace_id = task_comments.workspace_id
    )
  );

-- Re-assert strict RPC execute permissions
REVOKE ALL ON FUNCTION create_workspace_with_owner(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION create_workspace_with_owner(TEXT, UUID) TO service_role;

REVOKE ALL ON FUNCTION redeem_invite_code(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION redeem_invite_code(TEXT, UUID) TO service_role;

REVOKE ALL ON FUNCTION is_workspace_member(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION is_workspace_member(UUID) TO authenticated, service_role;

-- 4. Read-only live schema verification RPC (service_role only)
CREATE OR REPLACE FUNCTION audit_schema_metadata()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tables JSONB;
  v_policies JSONB;
  v_triggers JSONB;
  v_indexes JSONB;
  v_rpc_privs JSONB;
BEGIN
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'table_name', c.relname,
    'rls_enabled', c.relrowsecurity
  ) ORDER BY c.relname), '[]'::jsonb)
  INTO v_tables
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r';

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'tablename', tablename,
    'policyname', policyname,
    'cmd', cmd
  ) ORDER BY tablename, policyname), '[]'::jsonb)
  INTO v_policies
  FROM pg_policies
  WHERE schemaname = 'public';

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'table_name', event_object_table,
    'trigger_name', trigger_name,
    'event', event_manipulation
  ) ORDER BY event_object_table, trigger_name), '[]'::jsonb)
  INTO v_triggers
  FROM information_schema.triggers
  WHERE trigger_schema = 'public';

  SELECT COALESCE(jsonb_agg(indexname ORDER BY indexname), '[]'::jsonb)
  INTO v_indexes
  FROM pg_indexes
  WHERE schemaname = 'public';

  v_rpc_privs := jsonb_build_object(
    'create_workspace_anon', has_function_privilege('anon', 'public.create_workspace_with_owner(text, uuid)', 'EXECUTE'),
    'create_workspace_authenticated', has_function_privilege('authenticated', 'public.create_workspace_with_owner(text, uuid)', 'EXECUTE'),
    'create_workspace_service_role', has_function_privilege('service_role', 'public.create_workspace_with_owner(text, uuid)', 'EXECUTE'),
    'redeem_invite_anon', has_function_privilege('anon', 'public.redeem_invite_code(text, uuid)', 'EXECUTE'),
    'redeem_invite_authenticated', has_function_privilege('authenticated', 'public.redeem_invite_code(text, uuid)', 'EXECUTE'),
    'redeem_invite_service_role', has_function_privilege('service_role', 'public.redeem_invite_code(text, uuid)', 'EXECUTE'),
    'is_workspace_member_anon', has_function_privilege('anon', 'public.is_workspace_member(uuid)', 'EXECUTE'),
    'is_workspace_member_authenticated', has_function_privilege('authenticated', 'public.is_workspace_member(uuid)', 'EXECUTE')
  );

  RETURN jsonb_build_object(
    'tables', v_tables,
    'policies', v_policies,
    'triggers', v_triggers,
    'indexes', v_indexes,
    'rpc_privileges', v_rpc_privs
  );
END;
$$;

REVOKE ALL ON FUNCTION audit_schema_metadata() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION audit_schema_metadata() TO service_role;
