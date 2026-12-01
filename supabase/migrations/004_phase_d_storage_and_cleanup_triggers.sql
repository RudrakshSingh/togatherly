-- ============================================================================
-- Togetherly Migration 004 (Final Pre-Approval Draft):
-- Phase D Private Storage Bucket, Deletion Hardening, Collision Preflight,
-- Global Path Non-Reuse, Two-Phase Signed URL Lifecycle & Cleanup RPCs
--
-- Additive migration on top of Migrations 001, 002, and 003.
-- Migrations 001, 002, and 003 remain untouched.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 0. HISTORICAL STORAGE-PATH COLLISION PREFLIGHT (FAIL-CLOSED)
-- ============================================================================
-- Abort immediately before modifying any schema or installing triggers if
-- storage_cleanup_queue already contains a path overlapping an active
-- media_upload_intents row or a referenced media/avatar/cover path, or if
-- any unsupported storage_bucket exists.

DO $$
DECLARE
  v_conflict_count INTEGER := 0;
BEGIN
  SELECT COUNT(*) INTO v_conflict_count
  FROM public.storage_cleanup_queue q
  WHERE EXISTS (
    SELECT 1
    FROM public.media_upload_intents mui
    WHERE mui.storage_path = q.storage_path
      AND mui.completed_at IS NULL
  )
  OR EXISTS (
    SELECT 1 FROM public.media_items mi WHERE mi.storage_path = q.storage_path
  )
  OR EXISTS (
    SELECT 1 FROM public.workspaces w WHERE w.image_path = q.storage_path
  )
  OR EXISTS (
    SELECT 1 FROM public.conversations c WHERE c.image_path = q.storage_path
  )
  OR EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.avatar_url = q.storage_path
  );

  IF v_conflict_count > 0 THEN
    RAISE EXCEPTION 'Migration 004 preflight failed: % active/referenced storage_path collision(s) found in storage_cleanup_queue', v_conflict_count
      USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.media_items WHERE storage_bucket IS DISTINCT FROM 'togetherly-media'
  ) THEN
    RAISE EXCEPTION 'Migration 004 preflight failed: unsupported storage_bucket found in media_items'
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

-- ============================================================================
-- 1. PRIVATE STORAGE BUCKET PROVISIONING (IDEMPOTENT + SELF-HEALING)
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'togetherly-media',
  'togetherly-media',
  FALSE,
  26214400,
  ARRAY[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/heic',
    'image/heif',
    'video/mp4',
    'video/quicktime',
    'video/webm',
    'application/pdf'
  ]::TEXT[]
)
ON CONFLICT (id) DO UPDATE
SET
  name = EXCLUDED.name,
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- ============================================================================
-- 2. RESTRICT DIRECT CLIENT DELETION ON media_items, memories & memory_media
-- ============================================================================

DROP POLICY IF EXISTS "media_items_delete_authorized" ON public.media_items;
REVOKE DELETE ON TABLE public.media_items FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "memories_delete_workspace_member" ON public.memories;
REVOKE DELETE ON TABLE public.memories FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "memory_media_all_workspace_member" ON public.memory_media;
DROP POLICY IF EXISTS "memory_media_select_workspace_member" ON public.memory_media;
CREATE POLICY "memory_media_select_workspace_member" ON public.memory_media
  FOR SELECT USING (
    EXISTS (
      SELECT 1
      FROM public.memories m
      WHERE m.id = memory_media.memory_id
        AND public.is_workspace_member(m.workspace_id)
    )
  );

DROP POLICY IF EXISTS "memory_media_insert_workspace_member" ON public.memory_media;
CREATE POLICY "memory_media_insert_workspace_member" ON public.memory_media
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.memories m
      WHERE m.id = memory_media.memory_id
        AND public.is_workspace_member(m.workspace_id)
    )
  );

DROP POLICY IF EXISTS "memory_media_update_workspace_member" ON public.memory_media;
CREATE POLICY "memory_media_update_workspace_member" ON public.memory_media
  FOR UPDATE USING (
    EXISTS (
      SELECT 1
      FROM public.memories m
      WHERE m.id = memory_media.memory_id
        AND public.is_workspace_member(m.workspace_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.memories m
      WHERE m.id = memory_media.memory_id
        AND public.is_workspace_member(m.workspace_id)
    )
  );

REVOKE DELETE ON TABLE public.memory_media FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 3. GLOBAL STORAGE PATH NON-REUSE REGISTRY (PREVENTS STALE CLEANUP RACES)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.used_storage_paths (
  storage_path TEXT PRIMARY KEY CHECK (char_length(btrim(storage_path)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

ALTER TABLE public.used_storage_paths ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.used_storage_paths FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.used_storage_paths TO service_role;

INSERT INTO public.used_storage_paths (storage_path)
SELECT mi.storage_path FROM public.media_items mi
ON CONFLICT (storage_path) DO NOTHING;

INSERT INTO public.used_storage_paths (storage_path)
SELECT mui.storage_path FROM public.media_upload_intents mui
ON CONFLICT (storage_path) DO NOTHING;

INSERT INTO public.used_storage_paths (storage_path)
SELECT q.storage_path FROM public.storage_cleanup_queue q
ON CONFLICT (storage_path) DO NOTHING;

CREATE OR REPLACE FUNCTION public.register_unique_storage_path()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_TABLE_NAME = 'media_items' THEN
    IF EXISTS (
      SELECT 1
      FROM public.media_upload_intents mui
      WHERE mui.storage_path = NEW.storage_path
        AND mui.status = 'completing'
        AND mui.completed_at IS NULL
    ) THEN
      RETURN NEW;
    END IF;
  END IF;

  INSERT INTO public.used_storage_paths (storage_path)
  VALUES (NEW.storage_path);

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.register_unique_storage_path() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_register_media_upload_intent_path ON public.media_upload_intents;
CREATE TRIGGER trg_register_media_upload_intent_path
BEFORE INSERT ON public.media_upload_intents
FOR EACH ROW
EXECUTE FUNCTION public.register_unique_storage_path();

DROP TRIGGER IF EXISTS trg_register_media_item_path ON public.media_items;
CREATE TRIGGER trg_register_media_item_path
BEFORE INSERT ON public.media_items
FOR EACH ROW
EXECUTE FUNCTION public.register_unique_storage_path();

-- ============================================================================
-- 4. ADDITIVE UPLOAD INTENT STATE, RESERVATION & 7200s URL TRACKING + BACKFILL
-- ============================================================================

ALTER TABLE public.media_upload_intents
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'issuing', 'uploading', 'completing', 'completed', 'cancelled')),
  ADD COLUMN IF NOT EXISTS issuing_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS signed_url_issued_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS signed_url_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS upload_lease_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS claimed_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS claim_token UUID;

-- Conservative backfill for any pre-Migration-004 intents:
-- Completed rows -> status = 'completed'.
-- Uncompleted rows -> treated conservatively as 'uploading' with 7200s window
-- from created_at so neither abort nor sweeper can prematurely delete them.
UPDATE public.media_upload_intents mui
SET status = 'completed'
WHERE mui.completed_at IS NOT NULL
  AND mui.status = 'pending';

UPDATE public.media_upload_intents mui
SET status = 'uploading',
    signed_url_issued_at = mui.created_at,
    signed_url_expires_at = GREATEST(mui.expires_at, mui.created_at + INTERVAL '7200 seconds'),
    upload_lease_until = GREATEST(mui.expires_at, mui.created_at + INTERVAL '7200 seconds'),
    expires_at = GREATEST(mui.expires_at, mui.created_at + INTERVAL '7200 seconds')
WHERE mui.completed_at IS NULL
  AND mui.status = 'pending'
  AND mui.issuing_started_at IS NULL
  AND mui.signed_url_issued_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_upload_intents_sweepable
  ON public.media_upload_intents (expires_at ASC, created_at ASC)
  WHERE completed_at IS NULL;

-- ============================================================================
-- 5. STORAGE CLEANUP TRIGGER & HARDENED claim_storage_cleanup_batch()
-- ============================================================================

CREATE OR REPLACE FUNCTION public.enqueue_media_item_storage_cleanup()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.storage_path IS NOT NULL AND char_length(btrim(OLD.storage_path)) > 0 THEN
    INSERT INTO public.storage_cleanup_queue (storage_bucket, storage_path)
    VALUES (
      COALESCE(NULLIF(btrim(OLD.storage_bucket), ''), 'togetherly-media'),
      OLD.storage_path
    )
    ON CONFLICT (storage_path) DO NOTHING;
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_media_item_storage_cleanup() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_media_items_enqueue_cleanup ON public.media_items;
CREATE TRIGGER trg_media_items_enqueue_cleanup
AFTER DELETE ON public.media_items
FOR EACH ROW
EXECUTE FUNCTION public.enqueue_media_item_storage_cleanup();

-- Additive replacement of Migration 003's claim_storage_cleanup_batch():
-- Preserves exact signature, return type, FOR UPDATE SKIP LOCKED, lease,
-- and service_role-only grants while adding active media_upload_intents check.
CREATE OR REPLACE FUNCTION public.claim_storage_cleanup_batch(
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
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_batch_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
  v_lease_secs INTEGER := LEAST(GREATEST(COALESCE(p_lease_seconds, 120), 30), 600);
  v_row public.storage_cleanup_queue;
  v_still_referenced BOOLEAN;
BEGIN
  FOR v_row IN
    SELECT q.*
    FROM public.storage_cleanup_queue q
    WHERE q.next_retry_at <= pg_catalog.now()
      AND (q.claimed_until IS NULL OR q.claimed_until < pg_catalog.now())
    ORDER BY q.next_retry_at ASC, q.created_at ASC
    LIMIT v_batch_limit
    FOR UPDATE SKIP LOCKED
  LOOP
    SELECT (
      EXISTS (SELECT 1 FROM public.media_items mi WHERE mi.storage_path = v_row.storage_path)
      OR EXISTS (
        SELECT 1
        FROM public.media_upload_intents mui
        WHERE mui.storage_path = v_row.storage_path
          AND mui.completed_at IS NULL
      )
      OR EXISTS (SELECT 1 FROM public.workspaces w WHERE w.image_path = v_row.storage_path)
      OR EXISTS (SELECT 1 FROM public.conversations c WHERE c.image_path = v_row.storage_path)
      OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.avatar_url = v_row.storage_path)
    ) INTO v_still_referenced;

    IF v_still_referenced THEN
      DELETE FROM public.storage_cleanup_queue q WHERE q.id = v_row.id;
      CONTINUE;
    END IF;

    UPDATE public.storage_cleanup_queue q
    SET claimed_until = pg_catalog.now() + pg_catalog.make_interval(secs => v_lease_secs)
    WHERE q.id = v_row.id;

    id := v_row.id;
    storage_bucket := v_row.storage_bucket;
    storage_path := v_row.storage_path;
    attempts := v_row.attempts;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_storage_cleanup_batch(INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_storage_cleanup_batch(INTEGER, INTEGER) TO service_role;

-- ============================================================================
-- 6. TWO-PHASE URL ISSUANCE & TOKEN-PROTECTED COMPLETION RPCs (service_role)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.reserve_upload_intent_for_url(
  p_intent_id UUID,
  p_user_id UUID
)
RETURNS SETOF public.media_upload_intents
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_row public.media_upload_intents;
BEGIN
  SELECT *
  INTO v_row
  FROM public.media_upload_intents mui
  WHERE mui.id = p_intent_id
    AND mui.user_id = p_user_id
    AND mui.completed_at IS NULL
    AND mui.status = 'pending'
    AND mui.expires_at > v_now
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE public.media_upload_intents mui
  SET status = 'issuing',
      issuing_started_at = v_now
  WHERE mui.id = v_row.id
  RETURNING * INTO v_row;

  RETURN NEXT v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_upload_intent_for_url(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_upload_intent_for_url(UUID, UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.confirm_upload_intent_url_issued(
  p_intent_id UUID,
  p_user_id UUID
)
RETURNS SETOF public.media_upload_intents
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_url_expires TIMESTAMPTZ := v_now + INTERVAL '7200 seconds';
  v_row public.media_upload_intents;
BEGIN
  SELECT *
  INTO v_row
  FROM public.media_upload_intents mui
  WHERE mui.id = p_intent_id
    AND mui.user_id = p_user_id
    AND mui.completed_at IS NULL
    AND mui.status = 'issuing'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE public.media_upload_intents mui
  SET status = 'uploading',
      signed_url_issued_at = v_now,
      signed_url_expires_at = v_url_expires,
      upload_lease_until = v_url_expires,
      expires_at = GREATEST(mui.expires_at, v_url_expires)
  WHERE mui.id = v_row.id
  RETURNING * INTO v_row;

  RETURN NEXT v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_upload_intent_url_issued(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_upload_intent_url_issued(UUID, UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.abort_pre_url_upload_intent(
  p_intent_id UUID,
  p_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_row public.media_upload_intents;
BEGIN
  SELECT *
  INTO v_row
  FROM public.media_upload_intents mui
  WHERE mui.id = p_intent_id
    AND mui.user_id = p_user_id
    AND mui.completed_at IS NULL
    AND mui.status = 'pending'
    AND mui.issuing_started_at IS NULL
    AND mui.signed_url_issued_at IS NULL
    AND mui.signed_url_expires_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  DELETE FROM public.media_upload_intents mui
  WHERE mui.id = v_row.id
    AND mui.completed_at IS NULL
    AND mui.status = 'pending';

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.abort_pre_url_upload_intent(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.abort_pre_url_upload_intent(UUID, UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.cancel_post_url_upload_intent(
  p_intent_id UUID,
  p_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.media_upload_intents mui
  SET status = 'cancelled',
      claimed_until = NULL,
      claim_token = NULL
  WHERE mui.id = p_intent_id
    AND mui.user_id = p_user_id
    AND mui.completed_at IS NULL
    AND mui.status = 'uploading';

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_post_url_upload_intent(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_post_url_upload_intent(UUID, UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_upload_intent_for_completion(
  p_intent_id UUID,
  p_user_id UUID,
  p_lease_seconds INTEGER DEFAULT 60,
  p_completion_grace_seconds INTEGER DEFAULT 300
)
RETURNS SETOF public.media_upload_intents
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_lease_secs INTEGER := LEAST(GREATEST(COALESCE(p_lease_seconds, 60), 15), 300);
  v_comp_grace_secs INTEGER := LEAST(GREATEST(COALESCE(p_completion_grace_seconds, 300), 0), 300);
  v_comp_grace INTERVAL := pg_catalog.make_interval(secs => v_comp_grace_secs);
  v_claim_token UUID := pg_catalog.gen_random_uuid();
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_row public.media_upload_intents;
BEGIN
  SELECT *
  INTO v_row
  FROM public.media_upload_intents mui
  WHERE mui.id = p_intent_id
    AND mui.user_id = p_user_id
    AND mui.completed_at IS NULL
    AND mui.upload_lease_until IS NOT NULL
    AND (
      (
        mui.status = 'uploading'
        AND mui.upload_lease_until + v_comp_grace > v_now
      )
      OR (
        mui.status = 'completing'
        AND mui.upload_lease_until + v_comp_grace > v_now
        AND (mui.claimed_until IS NULL OR mui.claimed_until < v_now)
      )
    )
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE public.media_upload_intents mui
  SET status = 'completing',
      claimed_until = v_now + pg_catalog.make_interval(secs => v_lease_secs),
      claim_token = v_claim_token
  WHERE mui.id = v_row.id
  RETURNING * INTO v_row;

  RETURN NEXT v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_upload_intent_for_completion(UUID, UUID, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_upload_intent_for_completion(UUID, UUID, INTEGER, INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.renew_upload_intent_lease(
  p_intent_id UUID,
  p_user_id UUID,
  p_claim_token UUID,
  p_lease_seconds INTEGER DEFAULT 60
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_lease_secs INTEGER := LEAST(GREATEST(COALESCE(p_lease_seconds, 60), 15), 300);
  v_now TIMESTAMPTZ := pg_catalog.now();
BEGIN
  IF p_claim_token IS NULL THEN
    RETURN FALSE;
  END IF;

  UPDATE public.media_upload_intents mui
  SET claimed_until = v_now + pg_catalog.make_interval(secs => v_lease_secs)
  WHERE mui.id = p_intent_id
    AND mui.user_id = p_user_id
    AND mui.completed_at IS NULL
    AND mui.status = 'completing'
    AND mui.claim_token = p_claim_token
    AND mui.claimed_until IS NOT NULL
    AND mui.claimed_until >= v_now;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.renew_upload_intent_lease(UUID, UUID, UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.renew_upload_intent_lease(UUID, UUID, UUID, INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_upload_intent_and_create_media(
  p_intent_id UUID,
  p_user_id UUID,
  p_claim_token UUID,
  p_file_name TEXT,
  p_mime_type TEXT,
  p_file_size_bytes BIGINT,
  p_kind public.media_kind,
  p_caption TEXT DEFAULT NULL,
  p_memory_date DATE DEFAULT CURRENT_DATE,
  p_is_memory BOOLEAN DEFAULT FALSE
)
RETURNS public.media_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_intent public.media_upload_intents;
  v_media public.media_items;
BEGIN
  IF p_claim_token IS NULL THEN
    RAISE EXCEPTION 'Upload intent claim_token is required'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT *
  INTO v_intent
  FROM public.media_upload_intents mui
  WHERE mui.id = p_intent_id
    AND mui.user_id = p_user_id
    AND mui.completed_at IS NULL
    AND mui.status = 'completing'
    AND mui.claim_token = p_claim_token
    AND mui.claimed_until IS NOT NULL
    AND mui.claimed_until >= v_now
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Upload intent claim is invalid or expired'
      USING ERRCODE = 'check_violation';
  END IF;

  IF p_file_size_bytes <= 0 OR p_file_size_bytes > v_intent.max_size_bytes THEN
    RAISE EXCEPTION 'Uploaded file size exceeds intent max_size_bytes'
      USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.media_items (
    workspace_id,
    conversation_id,
    task_id,
    uploaded_by,
    storage_bucket,
    storage_path,
    file_name,
    mime_type,
    file_size_bytes,
    kind,
    caption,
    memory_date,
    is_memory
  )
  VALUES (
    v_intent.workspace_id,
    v_intent.conversation_id,
    v_intent.task_id,
    p_user_id,
    'togetherly-media',
    v_intent.storage_path,
    p_file_name,
    p_mime_type,
    p_file_size_bytes,
    p_kind,
    p_caption,
    COALESCE(p_memory_date, CURRENT_DATE),
    COALESCE(p_is_memory, FALSE)
  )
  RETURNING * INTO v_media;

  UPDATE public.media_upload_intents mui
  SET status = 'completed',
      completed_at = v_now,
      claimed_until = NULL,
      claim_token = NULL
  WHERE mui.id = v_intent.id;

  RETURN v_media;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_upload_intent_and_create_media(UUID, UUID, UUID, TEXT, TEXT, BIGINT, public.media_kind, TEXT, DATE, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_upload_intent_and_create_media(UUID, UUID, UUID, TEXT, TEXT, BIGINT, public.media_kind, TEXT, DATE, BOOLEAN) TO service_role;

CREATE OR REPLACE FUNCTION public.enqueue_expired_upload_intents(
  p_limit INTEGER DEFAULT 50,
  p_grace_seconds INTEGER DEFAULT 600
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_batch_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
  v_grace_secs INTEGER := LEAST(GREATEST(COALESCE(p_grace_seconds, 600), 300), 1800);
  v_grace INTERVAL := pg_catalog.make_interval(secs => v_grace_secs);
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_intent public.media_upload_intents;
  v_swept_count INTEGER := 0;
BEGIN
  FOR v_intent IN
    SELECT mui.*
    FROM public.media_upload_intents mui
    WHERE mui.completed_at IS NULL
      AND (
        (
          mui.status = 'pending'
          AND mui.expires_at + v_grace < v_now
        )
        OR (
          mui.status = 'issuing'
          AND GREATEST(
                COALESCE(mui.issuing_started_at, mui.created_at) + INTERVAL '7200 seconds',
                mui.expires_at
              ) + v_grace < v_now
        )
        OR (
          mui.status IN ('uploading', 'cancelled')
          AND GREATEST(
                COALESCE(mui.signed_url_expires_at, mui.expires_at),
                COALESCE(mui.upload_lease_until, mui.expires_at),
                mui.expires_at
              ) + v_grace < v_now
        )
        OR (
          mui.status = 'completing'
          AND GREATEST(
                COALESCE(mui.signed_url_expires_at, mui.expires_at),
                COALESCE(mui.upload_lease_until, mui.expires_at),
                mui.expires_at
              ) + v_grace < v_now
          AND (mui.claimed_until IS NULL OR mui.claimed_until + v_grace < v_now)
        )
      )
    ORDER BY mui.expires_at ASC, mui.created_at ASC
    LIMIT v_batch_limit
    FOR UPDATE SKIP LOCKED
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.media_items mi WHERE mi.storage_path = v_intent.storage_path
    ) THEN
      INSERT INTO public.storage_cleanup_queue (storage_bucket, storage_path)
      VALUES ('togetherly-media', v_intent.storage_path)
      ON CONFLICT (storage_path) DO NOTHING;
    END IF;

    DELETE FROM public.media_upload_intents mui
    WHERE mui.id = v_intent.id
      AND mui.completed_at IS NULL;

    IF FOUND THEN
      v_swept_count := v_swept_count + 1;
    END IF;
  END LOOP;

  RETURN v_swept_count;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_expired_upload_intents(INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_expired_upload_intents(INTEGER, INTEGER) TO service_role;

-- ============================================================================
-- 7. ATOMIC MEMORY & MEDIA DELETION RPCs (service_role ONLY)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.delete_media_if_unreferenced(
  p_media_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_media_id UUID;
BEGIN
  SELECT mi.id INTO v_media_id
  FROM public.media_items mi
  WHERE mi.id = p_media_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF EXISTS (SELECT 1 FROM public.memory_media mm WHERE mm.media_id = v_media_id)
     OR EXISTS (SELECT 1 FROM public.message_attachments ma WHERE ma.media_id = v_media_id)
     OR EXISTS (SELECT 1 FROM public.memories m WHERE m.cover_media_id = v_media_id)
  THEN
    RETURN FALSE;
  END IF;

  DELETE FROM public.media_items mi WHERE mi.id = v_media_id;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_media_if_unreferenced(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_media_if_unreferenced(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.delete_memory_and_unreferenced_media(
  p_memory_id UUID,
  p_workspace_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_cover_id UUID;
  v_candidate_ids UUID[];
  v_media_id UUID;
  v_deleted_media_count INTEGER := 0;
BEGIN
  SELECT m.cover_media_id
  INTO v_cover_id
  FROM public.memories m
  WHERE m.id = p_memory_id
    AND m.workspace_id = p_workspace_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Memory not found in workspace'
      USING ERRCODE = 'no_data_found';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT s.media_id ORDER BY s.media_id ASC), ARRAY[]::UUID[])
  INTO v_candidate_ids
  FROM (
    SELECT mm.media_id FROM public.memory_media mm WHERE mm.memory_id = p_memory_id
    UNION ALL
    SELECT v_cover_id WHERE v_cover_id IS NOT NULL
  ) s;

  DELETE FROM public.memories m
  WHERE m.id = p_memory_id
    AND m.workspace_id = p_workspace_id;

  FOREACH v_media_id IN ARRAY v_candidate_ids
  LOOP
    IF public.delete_media_if_unreferenced(v_media_id) THEN
      v_deleted_media_count := v_deleted_media_count + 1;
    END IF;
  END LOOP;

  RETURN v_deleted_media_count;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_memory_and_unreferenced_media(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_memory_and_unreferenced_media(UUID, UUID) TO service_role;

COMMIT;
