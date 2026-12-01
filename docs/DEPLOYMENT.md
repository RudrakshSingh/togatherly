# Togetherly — Zero-Cost Deployment Guide (₹0)

## 1. Supabase Free Setup
1. Create a free project at https://supabase.com (no credit card required).
2. Open **SQL Editor** and run the contents of `supabase/migrations/001_initial_schema.sql`.
3. (Optional Realtime) Run `supabase/seed.sql` in **SQL Editor** to add `tasks`, `calendar_events`, `notifications`, and `activity_logs` to `supabase_realtime`.
4. Under **Authentication → Providers → Email**, keep Email enabled. For instant onboarding without email verification delays during personal couple setup, you can optionally toggle off **Confirm email** (or keep it on; the app handles both).
5. Copy from **Project Settings → API**:
   - `Project URL` (`SUPABASE_URL` & `VITE_SUPABASE_URL`)
   - `anon public` key (`SUPABASE_ANON_KEY` & `VITE_SUPABASE_ANON_KEY`)
   - `service_role` key (`SUPABASE_SERVICE_ROLE_KEY` — **server-only, never `VITE_`**)

## 2. Vercel Hobby Deployment
1. Push this repository to GitHub.
2. Import the repository into **Vercel** (Hobby plan, ₹0).
3. Keep Root Directory as `.` (repo root uses `vercel.json`).
4. Add Environment Variables in Vercel:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `INVITE_CODE_PEPPER` (random 32+ character secret)
   - `ALLOWED_ORIGIN` (e.g. `https://your-app.vercel.app`)
5. Deploy. `vercel.json` builds `apps/web` (`apps/web/dist`) and routes all `/api/v1/*` requests through the single `/api/index` serverless function.

## 3. Free-Tier Limitations (Honest Notes)
- **Scheduled Background Push:** Browser notifications work while the app tab is open. Without a paid web-push/cron worker, closed-browser scheduled reminders are not guaranteed.
- **Recurring Tasks:** Recurrence frequency/interval configuration is persisted on each task, but automatic background generation of future recurring instances is not scheduled by a cron job in the ₹0 architecture.
- **Supabase Free Pause:** Free Supabase projects pause after 7 days of zero activity and wake on access.
