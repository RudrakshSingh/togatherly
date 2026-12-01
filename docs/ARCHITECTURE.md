# Togetherly — System Architecture

## Zero-Cost Stack
- **Frontend:** React 18, Vite 6, TypeScript, Tailwind CSS, React Router, TanStack Query, Zustand, Framer Motion, Lucide React, Recharts, Zod, React Hook Form.
- **Backend:** Modular TypeScript REST API (`apps/api/src/`) deployed as a **single** Vercel Hobby serverless catch-all function (`api/index.ts` + `vercel.json` rewrite `/api/v1/(.*) -> /api/index?route=$1`), staying well within Vercel Hobby's 12-function deployment quota.
- **Database & Auth:** Supabase Free PostgreSQL + Supabase Auth + optional Supabase Realtime.

## Database Connectivity Decision (Prisma vs. Supabase JS)
- `supabase/migrations/001_initial_schema.sql` is the deployment source of truth.
- `prisma/schema.prisma` mirrors all 11 tables, enums, indexes, and relations.
- At runtime, Vercel serverless functions use `@supabase/supabase-js` over HTTPS + atomic PostgreSQL RPC functions (`create_workspace_with_owner`, `redeem_invite_code`) rather than maintaining persistent TCP Prisma pools, eliminating serverless connection-pool exhaustion on Supabase Free Tier.

## Security Boundaries
1. **Authentication:** Every protected `/api/v1/*` endpoint extracts the `Bearer` JWT and validates it server-side with `supabase.auth.getUser(token)`. Client-supplied user IDs are never trusted.
2. **Authorization & IDOR Prevention:** Every data query verifies membership in `workspace_members` and scopes queries by `workspace_id`. Row Level Security (RLS) is enabled across all 11 PostgreSQL tables.
3. **Invite Code Hardening:** 6-digit codes (`crypto.randomInt`) are HMAC-SHA-256 hashed (`INVITE_CODE_PEPPER`), single-use, expire in 24 hours, rate-limited per user + IP, and redeemed inside a row-locked SQL transaction.
4. **CORS:** Restricted via `ALLOWED_ORIGIN` environment variable.
