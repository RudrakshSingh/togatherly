# Togetherly — Production-Readiness Audit Report

**Audit Date:** 2026-11-30  
**Status:** **NOT YET PRODUCTION-READY** *(Code & build hardening complete; live Supabase PostgreSQL integration tests and live Vercel deployment smoke tests remain pending until Supabase & Vercel credentials are configured.)*

---

## 1. Issues Found & Fixes Applied

| Severity | Area | Issue Found | Fix Applied |
| :--- | :--- | :--- | :--- |
| **CRITICAL** | Database RPC Security ([001_initial_schema.sql](file:///Users/rudraksh/Desktop/yash/supabase/migrations/001_initial_schema.sql)) | `SECURITY DEFINER` RPCs `create_workspace_with_owner(p_name, p_user_id)` and `redeem_invite_code(p_code_hash, p_user_id)` inherited PostgreSQL's default `EXECUTE` grant to `PUBLIC` (`anon`, `authenticated`), allowing direct client REST calls with arbitrary `p_user_id` values. | Revoked `EXECUTE` from `PUBLIC`, `anon`, and `authenticated` on both RPCs and granted `EXECUTE` strictly to `service_role`. |
| **HIGH** | Auth Registration Flow ([supabase-store.ts](file:///Users/rudraksh/Desktop/yash/apps/api/src/lib/supabase-store.ts), [auth.ts](file:///Users/rudraksh/Desktop/yash/apps/api/src/routes/auth.ts), [api.ts](file:///Users/rudraksh/Desktop/yash/apps/web/src/services/api.ts), [AuthPages.tsx](file:///Users/rudraksh/Desktop/yash/apps/web/src/features/auth/AuthPages.tsx)) | When Supabase email confirmation was enabled, `register()` threw `ApiError(202, ...)`. Because HTTP `202` has `res.ok === true`, the frontend `request()` helper parsed `{ error }` as an `AuthPayload` and crashed reading `auth.user.displayName`. | Replaced with a typed `RegisterResult` union (`{ confirmationRequired: true, message, user }` on HTTP `202`) and updated `api.register()` + `RegisterPage` to handle it cleanly. |
| **HIGH** | Zod Form Validation ([packages/types/src/index.ts](file:///Users/rudraksh/Desktop/yash/packages/types/src/index.ts)) | Empty HTML inputs (`""`) for optional `dueDate`, `dueTime`, `startTime`, `endTime`, and `avatarUrl` failed `.regex()` / `.url()` checks in `TaskFormModal`, `CalendarPage`, and `TogetherPage`. | Added `.or(z.literal("")).nullable().transform(emptyStringToNull).optional()` on optional date, time, URL, and text fields so `""` normalizes cleanly to `null`. |
| **HIGH** | Frontend Bundle Size ([App.tsx](file:///Users/rudraksh/Desktop/yash/apps/web/src/App.tsx), [TogetherPage.tsx](file:///Users/rudraksh/Desktop/yash/apps/web/src/features/workspace/TogetherPage.tsx), [vite.config.ts](file:///Users/rudraksh/Desktop/yash/apps/web/vite.config.ts)) | All routes and `recharts` were bundled into a single `966.07 kB` JS asset. | Implemented route-level `React.lazy()` + `<Suspense>`, lazy-loaded `AnalyticsCharts` inside `TogetherPage`, and configured `manualChunks` (`vendor-react`, `vendor-query`, `vendor-recharts`, `vendor-motion`, `vendor-forms`), cutting the entry JS chunk to `~30 kB` (`~9.8 kB` gzip) and deferring `recharts` to `/together`. |
| **MEDIUM** | API Query Validation ([tasks.ts](file:///Users/rudraksh/Desktop/yash/apps/api/src/routes/tasks.ts)) | `TaskStatusSchema.parse()` / `TaskPrioritySchema.parse()` threw raw `ZodError` (mapped to `500 INTERNAL_ERROR`) on invalid query strings. | Switched to `safeParse()` throwing `ApiError(400, "VALIDATION_ERROR", ...)`. |
| **MEDIUM** | CORS Allowlist ([http.ts](file:///Users/rudraksh/Desktop/yash/apps/api/src/lib/http.ts)) | `buildCorsHeaders()` fell back to emitting `Access-Control-Allow-Origin: http://localhost:5173` even when `origin` did not match or in production without `ALLOWED_ORIGIN`. | Updated `buildCorsHeaders()` to validate against `ALLOWED_ORIGIN`, `VERCEL_URL`, and `VERCEL_PROJECT_PRODUCTION_URL` and omit `Access-Control-Allow-Origin` when an unknown origin does not match. |
| **MEDIUM** | RLS & `SupabaseStore` Parity ([001_initial_schema.sql](file:///Users/rudraksh/Desktop/yash/supabase/migrations/001_initial_schema.sql), [supabase-store.ts](file:///Users/rudraksh/Desktop/yash/apps/api/src/lib/supabase-store.ts)) | `task_comments` `FOR ALL` policy allowed a non-author partner to delete the other's comments; `createTask` did not clean up an inserted task row if `task_assignees` insert failed; RPC unwrapping did not guard against array-wrapped composite results. | Split `task_comments` RLS into member `SELECT` + author-only `INSERT`/`DELETE`; restricted `invite_codes_select_member` to `created_by = auth.uid()`; added orphan task cleanup on assignee failure and `unwrapSingle()` on RPC responses. |
| **MEDIUM** | PWA Service Worker & Offline UX ([sw.js](file:///Users/rudraksh/Desktop/yash/apps/web/public/sw.js), [AppShell.tsx](file:///Users/rudraksh/Desktop/yash/apps/web/src/components/layout/AppShell.tsx), [DashboardPage.tsx](file:///Users/rudraksh/Desktop/yash/apps/web/src/features/dashboard/DashboardPage.tsx)) | `sw.js` only checked `/api/` path prefix rather than cross-origin origin equality, and returned `undefined` on offline uncached asset fetch; `AppShell` had no offline status indicator; `DashboardPage` lacked an explicit fetch-error retry card. | Updated `sw.js` (`togetherly-shell-v2`) to skip all cross-origin requests (`url.origin !== self.location.origin`), return `Response.error()` on uncached offline failures, added an offline status banner in `AppShell`, and added error+retry cards in `DashboardPage` and `TogetherPage`. |

---

## 2. Security Findings Summary
- **Authentication:** Protected API endpoints call `store.authenticate(bearerToken)` (`supabase.auth.getUser(token)`), never trusting client-supplied user IDs.
- **Service-Role Containment:** `SUPABASE_SERVICE_ROLE_KEY` is referenced only in `apps/api/src/lib/supabase-store.ts` (server-side) and `apps/api/src/__tests__/supabase-integration.test.ts` (test-only). Built `apps/web/dist` passed secret scanning with zero matches for `SUPABASE_SERVICE_ROLE_KEY` or `INVITE_CODE_PEPPER`.
- **Workspace Isolation & IDOR Prevention:** Every data method in `SupabaseStore` scopes queries by `workspace_id` derived from the authenticated user's `workspace_members` row (`requireWorkspace()`), and `/workspaces/:id/members` verifies membership explicitly (`403 FORBIDDEN` otherwise).
- **Invite Code Hardening:** Codes are generated with `crypto.randomInt(100000, 1000000)`, hashed via HMAC-SHA-256 (`INVITE_CODE_PEPPER`), invalidated on regeneration, expire after 24 hours, redeemed inside a row-locked PostgreSQL transaction (`FOR UPDATE`), bounded by `trg_enforce_max_two_members` (advisory lock), and rate-limited (`5` attempts / `15` min per user+IP) via `SlidingWindowRateLimiter`.
  - *Operational Note:* `SlidingWindowRateLimiter` is in-memory per serverless instance (acceptable under ₹0 zero-Redis constraint, though not globally shared across cold-started Vercel instances).

---

## 3. Tests Actually Executed vs. Pending

### Executed & Passed (After Final Code Hardening)
- `npm run typecheck`: Passed (`0` errors across `@togetherly/web`, `@togetherly/api`, `@togetherly/types`, `@togetherly/config`).
- `npm run lint`: Passed (`0` errors; `4` `react-refresh/only-export-components` warnings on helper exports).
- `npm run test` (`vitest run`):
  - **4 test files passed (8 tests) against `MemoryStore`:**
    - `phase1-auth-workspace.test.ts` (3 tests)
    - `phase2-tasks-activity.test.ts` (3 tests — including `400` on invalid task status query)
    - `phase3-calendar-reminders-notifications.test.ts` (1 test)
    - `phase4-analytics.test.ts` (1 test)
  - **1 test file skipped (1 test):** `supabase-integration.test.ts` was **skipped** because live `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` environment variables are not configured in this local environment.
- `npm run build`: Passed (`vite build` + `tsc --noEmit`); bundle secret scan (`SECRET_SCAN_CLEAN`) passed.

### Tests Still Pending (Required Before Claiming Production Readiness)
1. **Live Supabase Integration Test ([supabase-integration.test.ts](file:///Users/rudraksh/Desktop/yash/apps/api/src/__tests__/supabase-integration.test.ts)):** Must be executed against a real Supabase project after applying `001_initial_schema.sql` to verify PostgreSQL triggers, RLS policies, and `create_workspace_with_owner` / `redeem_invite_code` RPCs.
2. **Real Browser / Mobile E2E & Vercel Deployment Smoke Test:** Register two accounts, pair via 6-digit code, verify `/api/v1/*` rewrites on Vercel, verify PWA installability, and confirm cross-origin CORS behavior in production.

---

## 4. Supabase Setup Requirements
1. Create a free Supabase project at https://supabase.com.
2. Execute [supabase/migrations/001_initial_schema.sql](file:///Users/rudraksh/Desktop/yash/supabase/migrations/001_initial_schema.sql) in the Supabase **SQL Editor**.
3. Optionally execute [supabase/seed.sql](file:///Users/rudraksh/Desktop/yash/supabase/seed.sql) for Supabase Realtime.
4. Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` in `.env` and run `npm run test` to execute `supabase-integration.test.ts`.

---

## 5. Vercel Deployment Checklist
- [ ] Push code to GitHub and import repo into Vercel (Hobby, ₹0) with Root Directory `.`.
- [ ] Configure Vercel environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `INVITE_CODE_PEPPER` (32+ random chars), and `ALLOWED_ORIGIN` (production Vercel domain).
- [ ] Verify `/api/v1/health` returns `200 OK` after deployment.
- [ ] Verify `/sw.js` serves with `Cache-Control: no-cache, no-store, must-revalidate` (configured in [vercel.json](file:///Users/rudraksh/Desktop/yash/vercel.json)).
- [ ] Complete end-to-end two-user smoke test (Register → Create Workspace → 6-Digit Invite → Join → Task/Calendar/Reminder/Analytics).
