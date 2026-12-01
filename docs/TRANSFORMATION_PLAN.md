# Togetherly — Product Transformation Architecture & Migration Plan

## 1. Architecture Assessment
- **Existing Foundation:** React 18 + Vite 6 + TypeScript + Tailwind CSS frontend (`apps/web`), single Vercel Hobby catch-all serverless entrypoint (`api/index.ts` -> `apps/api/src/router.ts`), shared Zod/TS packages (`packages/types`, `packages/config`), and Supabase Free PostgreSQL + Auth + RLS (`001_initial_schema.sql`, `002_grants_and_consistency.sql`).
- **Key Constraints & Design Solutions:**
  1. **Vercel Hobby 4.5 MB Payload Limit:** Uploading photos/videos through `/api/v1/*` fails above 4.5 MB. Therefore, media uploads use server-validated **signed upload URLs** (`supabase.storage.from('togetherly-media').createSignedUploadUrl(path)`) straight from the browser to Supabase Storage, followed by server-side metadata registration (`POST /api/v1/media/complete`).
  2. **Vercel Hobby 12-Function Limit:** All new Chat, Media, Memories, Workspace Management, Account Deletion, and Push routes live inside modular route handlers (`apps/api/src/routes/*.ts`) dispatched by the single `api/index.ts` catch-all function.
  3. **Preserving the Two-Member Workspace Rule:** `workspace_members` stays strictly capped at 2 members (`trg_enforce_max_two_members`). Group conversations are modeled separately (`conversations` with `type = 'group'`, `conversation_members`) so multi-person group chats never weaken workspace isolation.
  4. **Safe Account & Workspace Deletion Policy:** In `001_initial_schema.sql`, `workspaces.created_by`, `tasks.created_by`, `calendar_events.created_by`, `reminders.created_by`, `task_comments.author_id`, and `activity_logs.actor_id` had `ON DELETE CASCADE`. Deleting User 1's account would have cascade-deleted Partner 2's shared workspace and tasks. `003_expansion_chat_media_memories_settings.sql` updates these to `ON DELETE SET NULL` and our deletion service transfers workspace ownership to the surviving partner (or deletes the workspace + storage objects if the deleting user is the sole remaining member).

## 2. Storage Bucket & RLS Plan (`togetherly-media`)
- **Bucket:** `togetherly-media` (**Private**, `public = false`, max object size `25 MB` for images/videos/documents; avatar/cover limit `5 MB`).
- **Deterministic Storage Paths:**
  - `workspaces/{workspace_id}/{uploader_id}/{uuid}-{safe_name}`
  - `conversations/{conversation_id}/{uploader_id}/{uuid}-{safe_name}`
  - `avatars/{user_id}/{uuid}-{safe_name}`
  - `workspace-covers/{workspace_id}/{uuid}-{safe_name}`
- **Access Control:**
  - Zero public URLs. All reads issue short-lived signed URLs (`createSignedUrl(..., 300)`) after verifying workspace/conversation membership server-side.
  - Bucket `storage.objects` RLS enforces path-prefix ownership matching `is_workspace_member`, `is_conversation_member`, or `auth.uid()::text`.

## 3. Staged Implementation Plan
- **Phase A — Existing UI Redesign (Compatible with current `001`+`002` DB):**
  - Update Tailwind palette (`#FAF8F5`, `#FFFFFF`, `#D98FA8`, `#A99BCB`, `#B7CDBD`, `#302831`, `#918792`), typography, glass surfaces, Framer Motion page transitions, staggered cards, animated SVG progress ring, confetti celebration on completion milestones, `prefers-reduced-motion` support, Task Detail slide-over drawer, and upgraded Dashboard/Tasks/Calendar/Together layouts.
- **Phase B — iPhone-First Experience:**
  - Audit and polish `320px`, `375px`, `390px`, `393px`, `402px`, `430px` widths, safe-area insets (`env(safe-area-inset-top/bottom)`), iOS bottom sheets, `visualViewport` keyboard-aware chat/modal spacing, camera/photo-library file inputs, and PWA icons + iOS splash/meta tags.
- **Phase C — Real-Time Chat (Requires Migration 003):**
  - Direct & Group conversations API + UI (`Chat` tab / drawer), Supabase Realtime message & read-receipt subscriptions, typing presence via Realtime Broadcast, emoji picker, replies, deletion, and private file attachments.
- **Phase D — Media Gallery & Shared Memories (Requires Migration 003 + Storage Bucket):**
  - Signed-URL upload pipeline with progress bar, Pinterest-inspired masonry + chronological grid gallery, full-screen lightbox viewer, download/delete controls, and monthly Shared Memories timeline with captions & search.
- **Phase E — Workspace & Tinder-Style Account Deletion (Requires Migration 003):**
  - Dedicated Workspace Settings (cover image, edit name, invite code management, Leave Workspace, multi-step Delete Workspace with typed confirmation & full storage cleanup).
  - Profile → Settings → Account → Delete Account 6-step Tinder-style deletion flow with fresh password/session re-authentication, typed `DELETE`, surviving-partner ownership transfer, storage cleanup, and `admin.auth.admin.deleteUser`.
- **Phase F — Expanded Notifications & Web Push:**
  - Notification preferences, Realtime triggers across tasks/comments/messages/events/media, optional standard VAPID Web Push when env keys are configured, and honest free-tier disclosures.

## 4. Free-Tier Feasibility & Limitations (₹0)
- **Supabase Free:** 500 MB database, 1 GB Storage, 2 GB Storage egress/month, 200 concurrent Realtime connections, pauses after 7 days of inactivity. Sufficient for two partners' daily productivity and curated photos; large 4K video uploads are capped at 25 MB and storage usage is displayed in settings.
- **Vercel Hobby:** 12-function limit (satisfied by single `api/index.ts`), 4.5 MB serverless body limit (solved via signed Storage upload URLs), no built-in always-on cron/Redis worker.
- **iOS PWA Push:** iOS 16.4+ supports Web Push **only when installed to the Home Screen** and configured with VAPID keys; regular Safari tabs only receive alerts while open.
