-- Migration 006 PostgreSQL Integration Verification Suite
-- Run ONLY against a disposable local PostgreSQL database after applying migrations 001-006.

\set ON_ERROR_STOP on

DO $$
DECLARE
  v_u1 UUID := '11111111-1111-4111-8111-111111111101';
  v_u2 UUID := '11111111-1111-4111-8111-111111111102';
  v_u3 UUID := '11111111-1111-4111-8111-111111111103';
  v_u4 UUID := '11111111-1111-4111-8111-111111111104';
  v_u5 UUID := '11111111-1111-4111-8111-111111111105';
  v_u6 UUID := '11111111-1111-4111-8111-111111111106';
  v_u7 UUID := '11111111-1111-4111-8111-111111111107';
  v_u8 UUID := '11111111-1111-4111-8111-111111111108';
  v_u9 UUID := '11111111-1111-4111-8111-111111111109';
  v_ws1 public.workspaces;
  v_ws2 public.workspaces;
  v_ws_solo public.workspaces;
  v_conv1 UUID;
  v_conv_solo UUID;
  v_media_shared UUID;
  v_media_unref UUID;
  v_mem1 UUID;
  v_claimed_count INTEGER;
  v_err_caught BOOLEAN;
BEGIN
  -- Seed 9 test users in auth.users (triggers handle_new_auth_user -> profiles)
  INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    (v_u1, 'u1@test.local', '{"display_name":"User 1"}'),
    (v_u2, 'u2@test.local', '{"display_name":"User 2"}'),
    (v_u3, 'u3@test.local', '{"display_name":"User 3"}'),
    (v_u4, 'u4@test.local', '{"display_name":"User 4"}'),
    (v_u5, 'u5@test.local', '{"display_name":"User 5"}'),
    (v_u6, 'u6@test.local', '{"display_name":"User 6"}'),
    (v_u7, 'u7@test.local', '{"display_name":"User 7"}'),
    (v_u8, 'u8@test.local', '{"display_name":"User 8"}'),
    (v_u9, 'u9@test.local', '{"display_name":"User 9"}');

  -- 1. Create workspace -> starts as pending_setup with 1 owner
  SELECT * INTO v_ws1 FROM public.create_workspace_with_owner('Space One', v_u1);
  ASSERT v_ws1.status = 'pending_setup', 'New workspace must start in pending_setup';

  -- 2. Second member joins -> transitions pending_setup -> active
  INSERT INTO public.invite_codes (workspace_id, created_by, code_hash, expires_at)
  VALUES (v_ws1.id, v_u1, 'hash_u2', NOW() + INTERVAL '1 day');
  SELECT * INTO v_ws1 FROM public.redeem_invite_code('hash_u2', v_u2);
  ASSERT v_ws1.status = 'active', 'Workspace must become active when 2nd member joins';

  -- 3. Multi-space: u1 creates a second workspace while belonging to Space One
  SELECT * INTO v_ws2 FROM public.create_workspace_with_owner('Space Two', v_u1);
  ASSERT v_ws2.id <> v_ws1.id, 'User must be able to create multiple workspaces';

  -- 4. 8-member cap: fill Space One up to 8 members, verify 9th fails
  INSERT INTO public.invite_codes (workspace_id, created_by, code_hash, expires_at) VALUES
    (v_ws1.id, v_u1, 'hash_u3', NOW() + INTERVAL '1 day'),
    (v_ws1.id, v_u1, 'hash_u4', NOW() + INTERVAL '1 day'),
    (v_ws1.id, v_u1, 'hash_u5', NOW() + INTERVAL '1 day'),
    (v_ws1.id, v_u1, 'hash_u6', NOW() + INTERVAL '1 day'),
    (v_ws1.id, v_u1, 'hash_u7', NOW() + INTERVAL '1 day'),
    (v_ws1.id, v_u1, 'hash_u8', NOW() + INTERVAL '1 day'),
    (v_ws1.id, v_u1, 'hash_u9', NOW() + INTERVAL '1 day');

  PERFORM public.redeem_invite_code('hash_u3', v_u3);
  PERFORM public.redeem_invite_code('hash_u4', v_u4);
  PERFORM public.redeem_invite_code('hash_u5', v_u5);
  PERFORM public.redeem_invite_code('hash_u6', v_u6);
  PERFORM public.redeem_invite_code('hash_u7', v_u7);
  PERFORM public.redeem_invite_code('hash_u8', v_u8);

  v_err_caught := FALSE;
  BEGIN
    PERFORM public.redeem_invite_code('hash_u9', v_u9);
  EXCEPTION WHEN check_violation THEN
    v_err_caught := TRUE;
  END;
  ASSERT v_err_caught, '9th member must be rejected';

  -- 5. Removing a member from a 2-member active space transitions it to pending_setup
  INSERT INTO public.invite_codes (workspace_id, created_by, code_hash, expires_at)
  VALUES (v_ws2.id, v_u1, 'hash_ws2_u9', NOW() + INTERVAL '1 day');
  SELECT * INTO v_ws2 FROM public.redeem_invite_code('hash_ws2_u9', v_u9);
  ASSERT v_ws2.status = 'active', 'Space Two must be active with 2 members';

  DELETE FROM public.workspace_members WHERE workspace_id = v_ws2.id AND user_id = v_u9;
  SELECT status INTO v_ws2.status FROM public.workspaces WHERE id = v_ws2.id;
  ASSERT v_ws2.status = 'pending_setup', 'Space Two must return to pending_setup when dropping to 1 member';

  -- 6. Cross-workspace conversation membership rejected & conversation workspace_id immutable
  INSERT INTO public.conversations (type, workspace_id, created_by)
  VALUES ('direct', v_ws1.id, v_u1)
  RETURNING id INTO v_conv1;

  v_err_caught := FALSE;
  BEGIN
    INSERT INTO public.conversation_members (conversation_id, user_id, role)
    VALUES (v_conv1, v_u9, 'member');
  EXCEPTION WHEN check_violation THEN
    v_err_caught := TRUE;
  END;
  ASSERT v_err_caught, 'Non-member of ws1 must be rejected from conversation_members';

  v_err_caught := FALSE;
  BEGIN
    UPDATE public.conversations SET workspace_id = v_ws2.id WHERE id = v_conv1;
  EXCEPTION WHEN check_violation THEN
    v_err_caught := TRUE;
  END;
  ASSERT v_err_caught, 'conversations.workspace_id must be immutable';

  -- 7. Deleting a solo workspace deletes its conversations cleanly without FK/trigger conflict
  SELECT * INTO v_ws_solo FROM public.create_workspace_with_owner('Solo Delete', v_u9);
  INSERT INTO public.conversations (type, workspace_id, created_by)
  VALUES ('group', v_ws_solo.id, v_u9)
  RETURNING id INTO v_conv_solo;
  INSERT INTO public.conversation_members (conversation_id, user_id, role)
  VALUES (v_conv_solo, v_u9, 'admin');

  DELETE FROM public.workspaces WHERE id = v_ws_solo.id;
  ASSERT NOT EXISTS (SELECT 1 FROM public.conversations WHERE id = v_conv_solo),
    'Conversations in deleted workspace must be removed by BEFORE DELETE trigger';

  -- 8. Shared media preserved & referenced objects never claimed for Storage deletion
  INSERT INTO public.media_items (workspace_id, uploaded_by, storage_path, file_name, mime_type, file_size_bytes, kind, is_memory)
  VALUES
    (v_ws1.id, v_u1, 'ws1/shared.jpg', 'shared.jpg', 'image/jpeg', 1024, 'image', TRUE),
    (v_ws1.id, v_u1, 'ws1/unref.jpg', 'unref.jpg', 'image/jpeg', 1024, 'image', FALSE)
  RETURNING id INTO v_media_shared;

  SELECT id INTO v_media_shared FROM public.media_items WHERE storage_path = 'ws1/shared.jpg';
  SELECT id INTO v_media_unref FROM public.media_items WHERE storage_path = 'ws1/unref.jpg';

  INSERT INTO public.memories (workspace_id, created_by, title, memory_date, cover_media_id)
  VALUES (v_ws1.id, v_u1, 'Shared Memory', CURRENT_DATE, v_media_shared)
  RETURNING id INTO v_mem1;

  ASSERT public.delete_media_if_unreferenced(v_media_shared) = FALSE,
    'Referenced media_items row must not be deleted';

  -- Even if manually queued, claim_storage_cleanup_batch skips referenced storage_path
  INSERT INTO public.storage_cleanup_queue (storage_path) VALUES ('ws1/shared.jpg') ON CONFLICT DO NOTHING;
  SELECT COUNT(*) INTO v_claimed_count FROM public.claim_storage_cleanup_batch(10, 60);
  ASSERT v_claimed_count = 0, 'Referenced storage path must never be leased for deletion';

  -- Unreferenced media deletes & queues for cleanup
  ASSERT public.delete_media_if_unreferenced(v_media_unref) = TRUE,
    'Unreferenced media_items row must delete cleanly';
  SELECT COUNT(*) INTO v_claimed_count FROM public.claim_storage_cleanup_batch(10, 60);
  ASSERT v_claimed_count = 1, 'Unreferenced storage path must be leased for deletion';

  -- 9. Account deletion transfers ownership of ws1 (or keeps active with remaining 7) and deletes solo ws2
  DELETE FROM auth.users WHERE id = v_u1;
  ASSERT EXISTS (SELECT 1 FROM public.workspaces WHERE id = v_ws1.id AND status = 'active'),
    'ws1 must remain active with 7 members after u1 account deletion';
  ASSERT NOT EXISTS (SELECT 1 FROM public.workspaces WHERE id = v_ws2.id),
    'Solo ws2 must be deleted when u1 deletes account';

  RAISE NOTICE 'ALL MIGRATION 006 POSTGRESQL INTEGRATION ASSERTIONS PASSED';
END;
$$;
