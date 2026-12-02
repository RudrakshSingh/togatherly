-- Togetherly Migration 006 — Multi-Space Architecture (PREPARED ONLY — DO NOT AUTO-EXECUTE)
--
-- Final Production-Hardened Revision:
--   0. Non-destructive preflight assertions: aborts if any workspace has >8 members or if
--      conversation_members has cross-workspace inconsistencies (never silently deletes/repairs data).
--   1. Idempotent column & constraint enforcement on public.workspaces (description, avatar_url, theme, status).
--   2. Exact composite uniqueness verification for (workspace_id, user_id) regardless of column order,
--      removing only single-column unique constraints and standalone unique indexes on workspace_members.user_id.
--   3. Explicit rejection of workspace_id moves on workspace_members (eliminates opposite-direction move deadlocks),
--      plus 8-member cap enforcement on INSERT and UPDATE OF workspace_id with canonical advisory lock.
--   4. Safe min-2-member lifecycle ('pending_setup' <-> 'active') with trigger enforcement.
--   5. SECURITY DEFINER safety: explicit service_role-only EXECUTE grants + caller check using
--      auth.uid() / session_user / request.jwt.claim.role (never relying on current_user inside SECURITY DEFINER).
--   6. Strict chat isolation & conversation workspace_id immutability.
--   7. Full prepare_account_deletion(UUID) compatibility with Migration 003 + lifecycle transition.

BEGIN;

-- 0. Preflight data integrity assertions (abort without modifying data if violations exist)
DO $$
DECLARE
  v_bad_ws_id UUID;
  v_bad_count BIGINT;
  v_bad_conv_id UUID;
  v_bad_user_id UUID;
BEGIN
  SELECT wm.workspace_id, COUNT(*)
  INTO v_bad_ws_id, v_bad_count
  FROM public.workspace_members wm
  GROUP BY wm.workspace_id
  HAVING COUNT(*) > 8
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'Migration 006 aborted: workspace % has % members (maximum allowed is 8). Resolve excess memberships before running this migration.',
      v_bad_ws_id, v_bad_count
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT cm.conversation_id, cm.user_id, c.workspace_id
  INTO v_bad_conv_id, v_bad_user_id, v_bad_ws_id
  FROM public.conversation_members cm
  JOIN public.conversations c ON c.id = cm.conversation_id
  WHERE c.workspace_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.workspace_members wm
      WHERE wm.workspace_id = c.workspace_id
        AND wm.user_id = cm.user_id
    )
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'Migration 006 aborted: conversation_members contains cross-workspace inconsistency (conversation_id=%, user_id=%, workspace_id=%). Reconcile before running this migration.',
      v_bad_conv_id, v_bad_user_id, v_bad_ws_id
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

-- 1. Idempotently extend public.workspaces and enforce DEFAULT, NOT NULL, and CHECK constraints
ALTER TABLE public.workspaces
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS avatar_url TEXT,
  ADD COLUMN IF NOT EXISTS theme TEXT DEFAULT 'blush',
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'pending_setup';

-- Ensure defaults even if columns pre-existed without them
ALTER TABLE public.workspaces
  ALTER COLUMN theme SET DEFAULT 'blush',
  ALTER COLUMN status SET DEFAULT 'pending_setup';

-- Backfill status safely from actual membership count before enforcing NOT NULL
UPDATE public.workspaces w
SET status = CASE
  WHEN (
    SELECT COUNT(*)
    FROM public.workspace_members wm
    WHERE wm.workspace_id = w.id
  ) >= 2 THEN 'active'
  ELSE 'pending_setup'
END;

ALTER TABLE public.workspaces
  ALTER COLUMN status SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.workspaces'::regclass
      AND conname = 'chk_workspaces_description_len'
  ) THEN
    ALTER TABLE public.workspaces
      ADD CONSTRAINT chk_workspaces_description_len
      CHECK (description IS NULL OR char_length(description) <= 500);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.workspaces'::regclass
      AND conname = 'chk_workspaces_avatar_url_len'
  ) THEN
    ALTER TABLE public.workspaces
      ADD CONSTRAINT chk_workspaces_avatar_url_len
      CHECK (avatar_url IS NULL OR char_length(avatar_url) <= 500);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.workspaces'::regclass
      AND conname = 'chk_workspaces_status_valid'
  ) THEN
    ALTER TABLE public.workspaces
      ADD CONSTRAINT chk_workspaces_status_valid
      CHECK (status IN ('pending_setup', 'active'));
  END IF;
END;
$$;

-- 2. Remove ONLY single-column unique constraints AND standalone unique indexes on workspace_members.user_id
--    while verifying and preserving exact composite uniqueness on (workspace_id, user_id).
DO $$
DECLARE
  v_con_name TEXT;
  v_idx_name TEXT;
  v_has_exact_pair_uq BOOLEAN;
BEGIN
  -- 2a. Drop single-column UNIQUE constraints on workspace_members(user_id)
  FOR v_con_name IN
    SELECT c.conname
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'workspace_members'
      AND c.contype = 'u'
      AND array_length(c.conkey, 1) = 1
      AND EXISTS (
        SELECT 1
        FROM pg_catalog.pg_attribute a
        WHERE a.attrelid = t.oid
          AND a.attnum = c.conkey[1]
          AND a.attname = 'user_id'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.workspace_members DROP CONSTRAINT IF EXISTS %I', v_con_name);
  END LOOP;

  -- 2b. Drop standalone single-column UNIQUE indexes on workspace_members(user_id)
  FOR v_idx_name IN
    SELECT idx.relname
    FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_class tbl ON tbl.oid = i.indrelid
    JOIN pg_catalog.pg_namespace ns ON ns.oid = tbl.relnamespace
    JOIN pg_catalog.pg_class idx ON idx.oid = i.indexrelid
    JOIN pg_catalog.pg_attribute a ON a.attrelid = tbl.oid AND a.attnum = i.indkey[0]
    WHERE ns.nspname = 'public'
      AND tbl.relname = 'workspace_members'
      AND i.indisunique = true
      AND i.indisprimary = false
      AND i.indnkeyatts = 1
      AND i.indexprs IS NULL
      AND a.attname = 'user_id'
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_constraint c
        WHERE c.conindid = i.indexrelid
      )
  LOOP
    EXECUTE format('DROP INDEX IF EXISTS public.%I', v_idx_name);
  END LOOP;

  -- 2c. Verify exact composite uniqueness on {workspace_id, user_id} regardless of column order
  --     (checks BOTH UNIQUE constraints and valid non-partial, non-expression UNIQUE key indexes).
  SELECT (
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_constraint c
      JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = 'workspace_members'
        AND c.contype = 'u'
        AND array_length(c.conkey, 1) = 2
        AND (
          SELECT array_agg(a.attname::text ORDER BY a.attname::text)
          FROM pg_catalog.pg_attribute a
          WHERE a.attrelid = t.oid
            AND a.attnum = ANY(c.conkey)
        ) = ARRAY['user_id', 'workspace_id']::text[]
    )
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class tbl ON tbl.oid = i.indrelid
      JOIN pg_catalog.pg_namespace ns ON ns.oid = tbl.relnamespace
      WHERE ns.nspname = 'public'
        AND tbl.relname = 'workspace_members'
        AND i.indisunique = true
        AND i.indisvalid = true
        AND i.indnkeyatts = 2
        AND i.indpred IS NULL
        AND i.indexprs IS NULL
        AND (
          SELECT array_agg(a.attname::text ORDER BY a.attname::text)
          FROM pg_catalog.pg_attribute a
          WHERE a.attrelid = tbl.oid
            AND a.attnum IN (i.indkey[0], i.indkey[1])
        ) = ARRAY['user_id', 'workspace_id']::text[]
    )
  ) INTO v_has_exact_pair_uq;

  IF NOT v_has_exact_pair_uq THEN
    ALTER TABLE public.workspace_members
      ADD CONSTRAINT uq_workspace_member UNIQUE (workspace_id, user_id);
  END IF;
END;
$$;

-- 3. Reject unsupported workspace_id moves on workspace_members & enforce 8-member cap
CREATE OR REPLACE FUNCTION public.enforce_workspace_member_ws_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id THEN
    RAISE EXCEPTION 'Moving a workspace_members row between spaces is not supported; leave and rejoin instead'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_a_enforce_workspace_member_ws_immutable ON public.workspace_members;
CREATE TRIGGER trg_a_enforce_workspace_member_ws_immutable
BEFORE UPDATE OF workspace_id ON public.workspace_members
FOR EACH ROW
EXECUTE FUNCTION public.enforce_workspace_member_ws_immutable();

CREATE OR REPLACE FUNCTION public.enforce_max_two_workspace_members()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  member_count INTEGER;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.workspace_id = OLD.workspace_id THEN
    RETURN NEW;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('ws:' || NEW.workspace_id::text, 0)
  );

  SELECT COUNT(*) INTO member_count
  FROM public.workspace_members
  WHERE workspace_id = NEW.workspace_id;

  IF member_count >= 8 THEN
    RAISE EXCEPTION 'Workspace capacity reached: maximum of 8 members allowed'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_max_two_members ON public.workspace_members;
CREATE TRIGGER trg_enforce_max_two_members
BEFORE INSERT OR UPDATE OF workspace_id ON public.workspace_members
FOR EACH ROW
EXECUTE FUNCTION public.enforce_max_two_workspace_members();

-- 4. Minimum-two-member lifecycle enforcement ('pending_setup' <-> 'active')
--    Guarantees status = 'active' cannot be introduced on INSERT, and prevents AB-BA deadlocks
--    between row locks and advisory locks via pg_try_advisory_xact_lock when row locks are already held.
CREATE OR REPLACE FUNCTION public.enforce_workspace_insert_pending_setup()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM 'pending_setup' THEN
    RAISE EXCEPTION 'New spaces must start in pending_setup status'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_workspace_insert_pending_setup ON public.workspaces;
CREATE TRIGGER trg_enforce_workspace_insert_pending_setup
BEFORE INSERT ON public.workspaces
FOR EACH ROW
EXECUTE FUNCTION public.enforce_workspace_insert_pending_setup();

CREATE OR REPLACE FUNCTION public.enforce_workspace_active_min_members()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_member_count INTEGER;
BEGIN
  IF NEW.status = 'active' AND OLD.status IS DISTINCT FROM 'active' THEN
    -- Row lock on workspaces(NEW.id) is already held by the UPDATE statement.
    -- Use pg_try_advisory_xact_lock (re-entrant when caller already holds ws:NEW.id)
    -- to avoid AB-BA deadlocks with operations that lock ws:id before workspaces.
    IF NOT pg_catalog.pg_try_advisory_xact_lock(
      pg_catalog.hashtextextended('ws:' || NEW.id::text, 0)
    ) THEN
      RAISE EXCEPTION 'Concurrent workspace membership operation in progress; retry status update'
        USING ERRCODE = 'lock_not_available';
    END IF;

    SELECT COUNT(*) INTO v_member_count
    FROM public.workspace_members
    WHERE workspace_id = NEW.id;

    IF v_member_count < 2 THEN
      RAISE EXCEPTION 'Active space must have at least 2 members'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_workspace_active_min_members ON public.workspaces;
CREATE TRIGGER trg_enforce_workspace_active_min_members
BEFORE UPDATE OF status ON public.workspaces
FOR EACH ROW
EXECUTE FUNCTION public.enforce_workspace_active_min_members();

CREATE OR REPLACE FUNCTION public.reconcile_workspace_lifecycle_on_member_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_ws_status TEXT;
  v_count INTEGER;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Lock 1 already acquired in BEFORE INSERT (trg_enforce_max_two_members); re-entrant here
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('ws:' || NEW.workspace_id::text, 0)
    );

    -- Lock 2: parent workspace row
    SELECT status INTO v_ws_status
    FROM public.workspaces
    WHERE id = NEW.workspace_id
    FOR UPDATE;

    IF FOUND AND v_ws_status = 'pending_setup' THEN
      SELECT COUNT(*) INTO v_count
      FROM public.workspace_members
      WHERE workspace_id = NEW.workspace_id;

      IF v_count >= 2 THEN
        UPDATE public.workspaces
        SET status = 'active'
        WHERE id = NEW.workspace_id;
      END IF;
    END IF;

    RETURN NULL;
  END IF;

  -- TG_OP = 'DELETE': the DELETE statement already holds a row lock on the deleted
  -- workspace_members tuple (or parent workspaces row in ON DELETE CASCADE).
  -- Use pg_try_advisory_xact_lock (re-entrant when prepare_account_deletion already holds ws:id)
  -- to eliminate AB-BA deadlocks with redeem_invite_code / member INSERT.
  IF NOT pg_catalog.pg_try_advisory_xact_lock(
    pg_catalog.hashtextextended('ws:' || OLD.workspace_id::text, 0)
  ) THEN
    RAISE EXCEPTION 'Concurrent workspace membership operation in progress; retry member removal'
      USING ERRCODE = 'lock_not_available';
  END IF;

  -- Clean up conversation memberships in OLD.workspace_id
  DELETE FROM public.conversation_members cm
  USING public.conversations c
  WHERE cm.conversation_id = c.id
    AND c.workspace_id = OLD.workspace_id
    AND cm.user_id = OLD.user_id;

  SELECT status INTO v_ws_status
  FROM public.workspaces
  WHERE id = OLD.workspace_id
  FOR UPDATE;

  IF NOT FOUND THEN
    -- Parent workspace was deleted via ON DELETE CASCADE
    RETURN NULL;
  END IF;

  SELECT COUNT(*) INTO v_count
  FROM public.workspace_members
  WHERE workspace_id = OLD.workspace_id;

  -- Prevent an active space from remaining 'active' with fewer than 2 members
  IF v_ws_status = 'active' AND v_count < 2 THEN
    UPDATE public.workspaces
    SET status = 'pending_setup'
    WHERE id = OLD.workspace_id;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_reconcile_workspace_lifecycle ON public.workspace_members;
CREATE TRIGGER trg_reconcile_workspace_lifecycle
AFTER INSERT OR DELETE ON public.workspace_members
FOR EACH ROW
EXECUTE FUNCTION public.reconcile_workspace_lifecycle_on_member_change();

-- 5. Harden SECURITY DEFINER RPC: create_workspace_with_owner (service_role only)
CREATE OR REPLACE FUNCTION public.create_workspace_with_owner(
  p_name TEXT,
  p_user_id UUID
)
RETURNS public.workspaces
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_caller_uid UUID;
  v_jwt_role TEXT;
  v_trimmed_name TEXT;
  v_ws public.workspaces;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'p_user_id cannot be null'
      USING ERRCODE = 'null_value_not_allowed';
  END IF;

  v_caller_uid := auth.uid();
  v_jwt_role := coalesce(nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''), '');

  IF v_caller_uid IS NOT NULL THEN
    IF v_caller_uid <> p_user_id THEN
      RAISE EXCEPTION 'Forbidden: caller does not match p_user_id'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF session_user NOT IN ('service_role', 'postgres', 'supabase_admin')
    AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Forbidden: unauthorized RPC caller'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_trimmed_name := trim(coalesce(p_name, ''));
  IF char_length(v_trimmed_name) < 1 OR char_length(v_trimmed_name) > 80 THEN
    RAISE EXCEPTION 'Space name must be between 1 and 80 characters'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'User profile not found'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  INSERT INTO public.workspaces (name, created_by, status)
  VALUES (v_trimmed_name, p_user_id, 'pending_setup')
  RETURNING * INTO v_ws;

  INSERT INTO public.workspace_members (workspace_id, user_id, role)
  VALUES (v_ws.id, p_user_id, 'owner');

  INSERT INTO public.activity_logs (workspace_id, actor_id, action, entity_type, entity_id, summary)
  VALUES (
    v_ws.id,
    p_user_id,
    'workspace_created',
    'workspace',
    v_ws.id,
    'Created space "' || v_trimmed_name || '"'
  );

  RETURN v_ws;
END;
$$;

REVOKE ALL ON FUNCTION public.create_workspace_with_owner(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_workspace_with_owner(TEXT, UUID) TO service_role;

-- 6. Harden SECURITY DEFINER RPC: redeem_invite_code (service_role only)
CREATE OR REPLACE FUNCTION public.redeem_invite_code(p_code_hash TEXT, p_user_id UUID)
RETURNS public.workspaces
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_caller_uid UUID;
  v_jwt_role TEXT;
  v_ws_id UUID;
  v_invite public.invite_codes;
  v_ws public.workspaces;
  v_member_count INTEGER;
  v_joiner_name TEXT;
  v_existing_member_id UUID;
  v_owner_id UUID;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'p_user_id cannot be null'
      USING ERRCODE = 'null_value_not_allowed';
  END IF;

  v_caller_uid := auth.uid();
  v_jwt_role := coalesce(nullif(pg_catalog.current_setting('request.jwt.claim.role', true), ''), '');

  IF v_caller_uid IS NOT NULL THEN
    IF v_caller_uid <> p_user_id THEN
      RAISE EXCEPTION 'Forbidden: caller does not match p_user_id'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF session_user NOT IN ('service_role', 'postgres', 'supabase_admin')
    AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Forbidden: unauthorized RPC caller'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_code_hash IS NULL OR char_length(trim(p_code_hash)) = 0 THEN
    RAISE EXCEPTION 'Invalid invitation code'
      USING ERRCODE = 'no_data_found';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'User profile not found'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  -- Lookup target workspace without row locks first to preserve canonical lock hierarchy
  SELECT workspace_id INTO v_ws_id
  FROM public.invite_codes
  WHERE code_hash = p_code_hash;

  IF v_ws_id IS NULL THEN
    RAISE EXCEPTION 'Invalid invitation code'
      USING ERRCODE = 'no_data_found';
  END IF;

  -- Lock 1: workspace-level transaction advisory lock
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('ws:' || v_ws_id::text, 0)
  );

  -- Lock 2: parent workspace row
  SELECT * INTO v_ws
  FROM public.workspaces
  WHERE id = v_ws_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Space not found'
      USING ERRCODE = 'no_data_found';
  END IF;

  -- Lock 3: deterministic child workspace_members rows
  PERFORM user_id
  FROM public.workspace_members
  WHERE workspace_id = v_ws_id
  ORDER BY user_id ASC
  FOR UPDATE;

  -- Lock 4: invite_codes row
  SELECT * INTO v_invite
  FROM public.invite_codes
  WHERE code_hash = p_code_hash
    AND workspace_id = v_ws_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid invitation code'
      USING ERRCODE = 'no_data_found';
  END IF;

  IF v_invite.used_at IS NOT NULL OR v_invite.used_by IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation code has already been used'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_invite.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'Invitation code has expired'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT id INTO v_existing_member_id
  FROM public.workspace_members
  WHERE workspace_id = v_ws_id AND user_id = p_user_id;

  IF v_existing_member_id IS NOT NULL THEN
    RAISE EXCEPTION 'You are already a member of this space'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT COUNT(*) INTO v_member_count
  FROM public.workspace_members
  WHERE workspace_id = v_ws_id;

  IF v_member_count >= 8 THEN
    RAISE EXCEPTION 'Space is full (maximum 8 members)'
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE public.invite_codes
  SET used_at = pg_catalog.now(),
      used_by = p_user_id
  WHERE id = v_invite.id;

  INSERT INTO public.workspace_members (workspace_id, user_id, role)
  VALUES (v_ws_id, p_user_id, 'partner');

  -- Transition pending_setup -> active once >= 2 members belong to the space
  IF v_ws.status = 'pending_setup' AND (v_member_count + 1) >= 2 THEN
    UPDATE public.workspaces
    SET status = 'active'
    WHERE id = v_ws_id
    RETURNING * INTO v_ws;
  END IF;

  SELECT display_name INTO v_joiner_name
  FROM public.profiles
  WHERE id = p_user_id;

  INSERT INTO public.activity_logs (workspace_id, actor_id, action, entity_type, entity_id, summary)
  VALUES (
    v_ws_id,
    p_user_id,
    'member_joined',
    'workspace',
    v_ws_id,
    COALESCE(v_joiner_name, 'A member') || ' joined the space'
  );

  SELECT user_id INTO v_owner_id
  FROM public.workspace_members
  WHERE workspace_id = v_ws_id
    AND user_id <> p_user_id
  ORDER BY (role = 'owner') DESC, joined_at ASC, user_id ASC
  LIMIT 1;

  IF v_owner_id IS NOT NULL THEN
    INSERT INTO public.notifications (workspace_id, user_id, title, body, link)
    VALUES (
      v_ws_id,
      v_owner_id,
      'A new member joined your space',
      COALESCE(v_joiner_name, 'A member') || ' joined "' || v_ws.name || '".',
      '/together'
    );
  END IF;

  RETURN v_ws;
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_invite_code(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_invite_code(TEXT, UUID) TO service_role;

-- 7. Strict Chat Isolation: reject missing conversations, cross-space members, and workspace_id mutations
CREATE OR REPLACE FUNCTION public.enforce_conversation_member_same_workspace()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_ws_id UUID;
BEGIN
  SELECT c.workspace_id INTO v_ws_id
  FROM public.conversations c
  WHERE c.id = NEW.conversation_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conversation does not exist'
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF v_ws_id IS NOT NULL THEN
    -- Lock workspace_members(v_ws_id, NEW.user_id) FOR KEY SHARE so a concurrent
    -- DELETE FROM workspace_members serializes here and cannot commit after B's check.
    -- Preserves lock order (workspace_members -> conversations) with prepare_account_deletion.
    PERFORM 1
    FROM public.workspace_members wm
    WHERE wm.workspace_id = v_ws_id
      AND wm.user_id = NEW.user_id
    FOR KEY SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Conversation member must belong to the same space'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_conv_member_same_ws ON public.conversation_members;
CREATE TRIGGER trg_enforce_conv_member_same_ws
BEFORE INSERT OR UPDATE OF conversation_id, user_id ON public.conversation_members
FOR EACH ROW
EXECUTE FUNCTION public.enforce_conversation_member_same_workspace();

CREATE OR REPLACE FUNCTION public.enforce_conversation_workspace_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.workspace_id IS DISTINCT FROM OLD.workspace_id THEN
    RAISE EXCEPTION 'Conversation workspace_id is immutable'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_conversation_workspace_immutability ON public.conversations;
CREATE TRIGGER trg_enforce_conversation_workspace_immutability
BEFORE UPDATE OF workspace_id ON public.conversations
FOR EACH ROW
EXECUTE FUNCTION public.enforce_conversation_workspace_immutability();

-- Clean up workspace-scoped conversations and workspace/conversation cover images BEFORE
-- deleting the workspace row, so all workspace conversations are removed before ON DELETE SET NULL
-- runs and media_items cascades cleanly through 004's trg_media_items_enqueue_cleanup.
CREATE OR REPLACE FUNCTION public.cleanup_workspace_conversations_before_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  -- Lock workspace_members BEFORE deleting conversations so lock order
  -- (workspace_members -> conversations) matches INSERT INTO conversation_members.
  PERFORM 1
  FROM public.workspace_members wm
  WHERE wm.workspace_id = OLD.id
  ORDER BY wm.user_id ASC
  FOR UPDATE;

  IF OLD.image_path IS NOT NULL AND char_length(trim(OLD.image_path)) > 0 THEN
    INSERT INTO public.storage_cleanup_queue (storage_path)
    VALUES (OLD.image_path)
    ON CONFLICT (storage_path) DO NOTHING;
  END IF;

  INSERT INTO public.storage_cleanup_queue (storage_path)
  SELECT c.image_path
  FROM public.conversations c
  WHERE c.workspace_id = OLD.id
    AND c.image_path IS NOT NULL
    AND char_length(trim(c.image_path)) > 0
  ON CONFLICT (storage_path) DO NOTHING;

  DELETE FROM public.conversations
  WHERE workspace_id = OLD.id;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_cleanup_workspace_conversations ON public.workspaces;
CREATE TRIGGER trg_cleanup_workspace_conversations
BEFORE DELETE ON public.workspaces
FOR EACH ROW
EXECUTE FUNCTION public.cleanup_workspace_conversations_before_delete();

-- 8. Align prepare_account_deletion(UUID) with Migration 003 guarantees + multi-space lifecycle
CREATE OR REPLACE FUNCTION public.prepare_account_deletion(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_ws_ids UUID[];
  v_ws_id UUID;
  v_ws public.workspaces;
  v_self_role public.workspace_role;
  v_partner_id UUID;
  v_remaining_count INTEGER;
  v_deleted_workspaces UUID[] := ARRAY[]::UUID[];
  v_transferred_workspaces JSONB := '[]'::jsonb;
  v_conv_ids UUID[];
  v_conv_id UUID;
  v_conv public.conversations;
  v_conv_role public.conversation_role;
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
  FROM public.profiles
  WHERE id = p_user_id;

  IF v_avatar_url IS NOT NULL AND v_avatar_url LIKE ('avatars/' || p_user_id::text || '/%') THEN
    INSERT INTO public.storage_cleanup_queue (storage_path)
    VALUES (v_avatar_url)
    ON CONFLICT (storage_path) DO NOTHING;
  END IF;

  INSERT INTO public.storage_cleanup_queue (storage_path)
  SELECT mui.storage_path
  FROM public.media_upload_intents mui
  WHERE mui.user_id = p_user_id
    AND mui.completed_at IS NULL
  ON CONFLICT (storage_path) DO NOTHING;

  -- 1. Workspace continuity (ordered canonically by 64-bit advisory lock key, then UUID)
  SELECT COALESCE(array_agg(s.workspace_id ORDER BY s.lock_key ASC, s.workspace_id ASC), ARRAY[]::UUID[])
  INTO v_ws_ids
  FROM (
    SELECT DISTINCT wm.workspace_id, pg_catalog.hashtextextended('ws:' || wm.workspace_id::text, 0) AS lock_key
    FROM public.workspace_members wm
    WHERE wm.user_id = p_user_id
  ) s;

  FOREACH v_ws_id IN ARRAY v_ws_ids
  LOOP
    -- Lock 1: workspace advisory lock
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('ws:' || v_ws_id::text, 0)
    );

    -- Lock 2: parent workspaces row
    SELECT * INTO v_ws
    FROM public.workspaces
    WHERE id = v_ws_id
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    -- Lock 3: all child workspace_members deterministically
    PERFORM user_id
    FROM public.workspace_members
    WHERE workspace_id = v_ws_id
    ORDER BY user_id ASC
    FOR UPDATE;

    SELECT role INTO v_self_role
    FROM public.workspace_members
    WHERE workspace_id = v_ws_id AND user_id = p_user_id;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    SELECT user_id INTO v_partner_id
    FROM public.workspace_members
    WHERE workspace_id = v_ws_id AND user_id <> p_user_id
    ORDER BY (role = 'owner') DESC, joined_at ASC, user_id ASC
    LIMIT 1;

    IF v_partner_id IS NOT NULL THEN
      SELECT COUNT(*) INTO v_remaining_count
      FROM public.workspace_members
      WHERE workspace_id = v_ws_id AND user_id <> p_user_id;

      IF v_self_role = 'owner' THEN
        UPDATE public.workspace_members
        SET role = 'owner'
        WHERE workspace_id = v_ws_id AND user_id = v_partner_id;
      END IF;

      -- Transition active space to pending_setup if remaining members drop below 2
      UPDATE public.workspaces
      SET created_by = CASE WHEN created_by = p_user_id THEN v_partner_id ELSE created_by END,
          status = CASE WHEN v_remaining_count < 2 THEN 'pending_setup' ELSE status END
      WHERE id = v_ws_id;

      v_transferred_workspaces := v_transferred_workspaces || jsonb_build_array(
        jsonb_build_object('workspace_id', v_ws_id, 'partner_id', v_partner_id)
      );
    ELSE
      -- Solo workspace is genuinely empty; enqueue cover + media before deleting parent row
      IF v_ws.image_path IS NOT NULL AND char_length(trim(v_ws.image_path)) > 0 THEN
        INSERT INTO public.storage_cleanup_queue (storage_path)
        VALUES (v_ws.image_path)
        ON CONFLICT (storage_path) DO NOTHING;
      END IF;

      INSERT INTO public.storage_cleanup_queue (storage_path)
      SELECT mi.storage_path
      FROM public.media_items mi
      WHERE mi.workspace_id = v_ws_id
      ON CONFLICT (storage_path) DO NOTHING;

      DELETE FROM public.workspaces WHERE id = v_ws_id;
      v_deleted_workspaces := array_append(v_deleted_workspaces, v_ws_id);
    END IF;
  END LOOP;

  -- 2. Conversation continuity (strictly after workspaces; ordered canonically by 64-bit lock key, then UUID)
  SELECT COALESCE(array_agg(s.conversation_id ORDER BY s.lock_key ASC, s.conversation_id ASC), ARRAY[]::UUID[])
  INTO v_conv_ids
  FROM (
    SELECT DISTINCT cm.conversation_id, pg_catalog.hashtextextended('conv:' || cm.conversation_id::text, 0) AS lock_key
    FROM public.conversation_members cm
    WHERE cm.user_id = p_user_id
  ) s;

  FOREACH v_conv_id IN ARRAY v_conv_ids
  LOOP
    -- Lock 1: conversation advisory lock
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('conv:' || v_conv_id::text, 0)
    );

    -- Lock 2: parent conversations row
    SELECT * INTO v_conv
    FROM public.conversations
    WHERE id = v_conv_id
    FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    -- Lock 3: all child conversation_members deterministically
    PERFORM user_id
    FROM public.conversation_members
    WHERE conversation_id = v_conv_id
    ORDER BY user_id ASC
    FOR UPDATE;

    SELECT role INTO v_conv_role
    FROM public.conversation_members
    WHERE conversation_id = v_conv_id AND user_id = p_user_id;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    SELECT user_id INTO v_next_admin
    FROM public.conversation_members
    WHERE conversation_id = v_conv_id AND user_id <> p_user_id
    ORDER BY (role = 'admin') DESC, joined_at ASC, user_id ASC
    LIMIT 1;

    IF v_next_admin IS NULL THEN
      IF v_conv.image_path IS NOT NULL AND char_length(trim(v_conv.image_path)) > 0 THEN
        INSERT INTO public.storage_cleanup_queue (storage_path)
        VALUES (v_conv.image_path)
        ON CONFLICT (storage_path) DO NOTHING;
      END IF;

      INSERT INTO public.storage_cleanup_queue (storage_path)
      SELECT mi.storage_path
      FROM public.media_items mi
      WHERE mi.conversation_id = v_conv_id
      ON CONFLICT (storage_path) DO NOTHING;

      DELETE FROM public.conversations WHERE id = v_conv_id;
      v_deleted_convs := array_append(v_deleted_convs, v_conv_id);
    ELSIF v_conv_role = 'admin' THEN
      UPDATE public.conversation_members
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

REVOKE ALL ON FUNCTION public.prepare_account_deletion(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_account_deletion(UUID) TO service_role;

-- 9. Multi-space lookup indexes
CREATE INDEX IF NOT EXISTS idx_workspace_members_user_joined
  ON public.workspace_members (user_id, joined_at ASC);

CREATE INDEX IF NOT EXISTS idx_conversations_ws_type
  ON public.conversations (workspace_id, type)
  WHERE workspace_id IS NOT NULL;

COMMIT;
