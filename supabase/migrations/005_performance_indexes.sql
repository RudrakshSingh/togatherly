-- Togetherly Migration 005 — Performance Indexes (PREPARED ONLY — DO NOT AUTO-EXECUTE)
--
-- Note: CREATE INDEX CONCURRENTLY cannot run inside a BEGIN/COMMIT transaction block.
-- Run each statement individually in the Supabase SQL Editor or via psql.

-- 1. Keyset pagination & latest-message lookup for chat threads (created_at DESC, id DESC)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_conv_created_id_desc
  ON public.messages (conversation_id, created_at DESC, id DESC);

-- 2. Partial index for unread message counts (non-deleted messages only)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_conv_unread_active
  ON public.messages (conversation_id, created_at)
  WHERE deleted_at IS NULL;

-- 3. Shared memories listing ordered by (memory_date DESC, created_at DESC)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_memories_ws_date_created_desc
  ON public.memories (workspace_id, memory_date DESC, created_at DESC);

-- 4. Workspace-scoped notification listing ordered by created_at DESC
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_notifications_ws_user_created_desc
  ON public.notifications (workspace_id, user_id, created_at DESC);
