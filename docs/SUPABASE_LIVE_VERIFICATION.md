# Togetherly — Live Supabase Verification Report

**Verification Date:** 2026-11-30  
**Supabase Target:** Configured project in `.env` (credentials omitted)  
**Overall Status:** **LIVE DATABASE & API VERIFIED — VERCEL DEPLOYMENT & 2-USER BROWSER E2E STILL PENDING**

---

## 1. Migration Execution Status
- **[001_initial_schema.sql](file:///Users/rudraksh/Desktop/yash/supabase/migrations/001_initial_schema.sql):** Executed via Supabase Dashboard SQL Editor. Created all 11 tables, enums, indexes, triggers, RLS policies, and transactional RPCs.
- **[002_grants_and_consistency.sql](file:///Users/rudraksh/Desktop/yash/supabase/migrations/002_grants_and_consistency.sql):** Additive, non-destructive migration executed via Supabase Dashboard SQL Editor (`Success. No rows returned`). Resolved PostgreSQL `42501 permission denied` for `service_role`/`authenticated` on newly created `public` tables, revoked all `public` table access from `anon`, added cross-workspace consistency triggers on `task_comments` and `reminders`, tightened `task_comments_insert_author` RLS, and added the read-only `audit_schema_metadata()` helper (`service_role` only).
- **[seed.sql](file:///Users/rudraksh/Desktop/yash/supabase/seed.sql):** Optional Realtime publication script (not required for core API verification; remains available for optional live Realtime sync).

---

## 2. Database Table Verification (Live PostgreSQL)
Verified directly via `audit_schema_metadata()` and `SELECT ... LIMIT 1` queries in [supabase-integration.test.ts](file:///Users/rudraksh/Desktop/yash/apps/api/src/__tests__/supabase-integration.test.ts):

- **Total `public` tables observed:** `11` (`allRlsEnabled: true`)
  1. `profiles` — RLS enabled
  2. `workspaces` — RLS enabled
  3. `workspace_members` — RLS enabled
  4. `invite_codes` — RLS enabled
  5. `tasks` — RLS enabled
  6. `task_assignees` — RLS enabled
  7. `task_comments` — RLS enabled
  8. `calendar_events` — RLS enabled
  9. `reminders` — RLS enabled
  10. `notifications` — RLS enabled
  11. `activity_logs` — RLS enabled
- **Indexes observed:** `29` indexes in `public` schema.
- **Triggers observed (`12` rows in `information_schema.triggers`):** Includes `trg_enforce_max_two_members`, `trg_enforce_task_assignee_membership`, `trg_enforce_task_comment_consistency`, `trg_enforce_reminder_task_consistency`, and `trg_*_updated_at`.

---

## 3. RLS Policies & RPC Privilege Verification

### RLS Policies Verified (`18` policies in `public`)
- `profiles`: `profiles_select_self_or_partner` (`SELECT`), `profiles_update_self` (`UPDATE`)
- `workspaces`: `workspaces_select_member` (`SELECT`), `workspaces_update_member` (`UPDATE`)
- `workspace_members`: `workspace_members_select_member` (`SELECT`)
- `invite_codes`: `invite_codes_select_member` (`SELECT`), `invite_codes_insert_member` (`INSERT`)
- `tasks`: `tasks_all_member` (`ALL`)
- `task_assignees`: `task_assignees_all_member` (`ALL`)
- `task_comments`: `task_comments_select_member` (`SELECT`), `task_comments_insert_author` (`INSERT`), `task_comments_delete_author` (`DELETE`)
- `calendar_events`: `calendar_events_all_member` (`ALL`)
- `reminders`: `reminders_all_member` (`ALL`)
- `notifications`: `notifications_select_self` (`SELECT`), `notifications_update_self` (`UPDATE`)
- `activity_logs`: `activity_logs_select_member` (`SELECT`), `activity_logs_insert_member` (`INSERT`)

### Live RPC Privilege Verification (`has_function_privilege`)
| Function | `anon` | `authenticated` | `service_role` |
| :--- | :---: | :---: | :---: |
| `public.create_workspace_with_owner(text, uuid)` | `false` | `false` | `true` |
| `public.redeem_invite_code(text, uuid)` | `false` | `false` | `true` |
| `public.is_workspace_member(uuid)` | `false` | `true` | `true` |

---

## 4. Test Execution Summary (Strictly Separated)

### A. Tests Executed Against Live Supabase PostgreSQL
- **Command:** `npx vitest run apps/api/src/__tests__/supabase-integration.test.ts`
- **Result:** **1 file passed, 1 test passed (`15.26s`)**
- **Verified Live Assertions:**
  - All 11 tables exist, are accessible to `service_role`, and have RLS enabled.
  - `anon` client blocked from `create_workspace_with_owner` RPC and `tasks` table.
  - `authenticated` JWT client blocked from invoking `create_workspace_with_owner` directly.
  - Temporary users created/confirmed via Supabase Auth Admin and logged in via `SupabaseStore.login`.
  - Workspace creation (`create_workspace_with_owner`), invite creation, `chk_invite_expiry` constraint enforcement, expired invite rejection, duplicate owner redemption rejection, partner join (`redeem_invite_code`), single-use enforcement, and 2-member max cap (both via RPC and direct `workspace_members` insert).
  - Outsider `403` rejection on `/api/v1/workspaces/:id/members` and `0` rows returned via direct `authenticated` RLS client on `tasks`.
  - Task CRUD, task completion, partner comment creation, outsider assignee rejection, and cross-workspace `task_comments` & `reminders` blocking (both RLS and database triggers).
  - Calendar event, reminder, notification read state, activity logs, weekly analytics, and `/auth/me` JWT verification.
  - Test users cleaned up via `admin.auth.admin.deleteUser` in `finally` (cascading all test workspace records).

### B. Unit & Route Tests Executed Against `MemoryStore`
- **Command:** `npm run test:unit` (`vitest run --exclude '**/supabase-integration.test.ts'`)
- **Result:** **4 files passed, 8 tests passed**
  - `phase1-auth-workspace.test.ts` (3 tests — registration/login/session/logout, invite lifecycle, brute-force `429` rate limiter)
  - `phase2-tasks-activity.test.ts` (3 tests — task CRUD, comments, filters, `400` on invalid query param, IDOR)
  - `phase3-calendar-reminders-notifications.test.ts` (1 test — calendar, reminders, user-scoped notifications)
  - `phase4-analytics.test.ts` (1 test — profile update, weekly analytics)
  - *Note:* `MemoryStore` tests verify API routing, Zod validation, and rate-limiter behavior in memory — **not** PostgreSQL behavior.

### C. Static Checks & Production Build
- `npm run typecheck`: **Passed** (`0` errors across `@togetherly/web`, `@togetherly/api`, `@togetherly/types`, `@togetherly/config`).
- `npm run lint`: **Passed** (`0` errors, `4` `react-refresh/only-export-components` warnings).
- `npm run build`: **Passed** (`vite build` + `tsc --noEmit`).
- **Frontend Bundle Secret Scan:** Verified `apps/web/dist` contains zero occurrences of server secrets (`SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `INVITE_CODE_PEPPER`).

### D. Tests Not Yet Executed
- Live deployed Vercel production smoke tests (`/api/v1/health`, `/api/v1/*` rewrites, CORS with production `ALLOWED_ORIGIN`).
- Live two-user interactive browser & iPhone PWA E2E walkthrough.

---

## 5. Security Findings & Fixes Applied
1. **Default Table Grants Missing on New Supabase Project (`42501`):** Resolved via `002_grants_and_consistency.sql` without weakening RLS (`anon` explicitly revoked from all tables).
2. **Cross-Workspace `task_comments` & `reminders` Reference Gap:** Added `trg_enforce_task_comment_consistency`, `trg_enforce_reminder_task_consistency`, and tightened `task_comments_insert_author` RLS policy; verified live against cross-workspace insert attempts.
3. **Invite Expiry Test Alignment:** Confirmed `chk_invite_expiry` (`expires_at > created_at`) rejects backdated expiry at insert time; updated the live test to create a short-lived invite (`700ms`) and verify expiry rejection after `950ms`.
4. **Secret Handling:** `.env` remains gitignored (`git status --short` excludes `.env`); no secret keys or `INVITE_CODE_PEPPER` appear in `apps/web/dist` or documentation.

---

## 6. Remaining Issues & Honest Limitations
- **Secret Rotation Recommended:** The `SUPABASE_SECRET_KEY` shared during setup should be rotated in **Supabase Dashboard → Settings → API Keys** before inviting real users, and the new key stored only in `.env` and Vercel Environment Variables.
- **Per-Instance Rate Limiter:** Under ₹0 constraints (no Redis), `SlidingWindowRateLimiter` protects individual serverless instances rather than sharing counters globally across cold-started Vercel instances.
- **Closed-Browser Notifications & Recurring Tasks:** Browser alerts require the app to be open; `tasks.recurrence` stores schedule preferences without a background cron generator.

---

## 7. Exact Next Steps for Vercel Deployment
1. Rotate `SUPABASE_SECRET_KEY` in Supabase Dashboard if desired, and update `.env` locally.
2. Commit and push the repository to GitHub (`.env` is gitignored and will not be committed).
3. Import the repository into **Vercel (Hobby plan, ₹0)** with Root Directory `.`.
4. Configure Vercel Environment Variables:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY` (or `VITE_SUPABASE_PUBLISHABLE_KEY`)
   - `SUPABASE_URL`
   - `SUPABASE_PUBLISHABLE_KEY` (and/or `SUPABASE_ANON_KEY`)
   - `SUPABASE_SECRET_KEY` (and/or `SUPABASE_SERVICE_ROLE_KEY`)
   - `INVITE_CODE_PEPPER` (random 32+ char string)
   - `ALLOWED_ORIGIN` (your production `https://<app>.vercel.app` URL)
5. Deploy, verify `GET https://<app>.vercel.app/api/v1/health`, and run a two-user browser smoke test (Register → Create Workspace → 6-Digit Invite → Join → Tasks/Calendar/Notifications/Analytics).
