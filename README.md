# Togetherly

> *A little space to organize life together.*

Togetherly is a mobile-first, zero-cost (₹0) shared productivity PWA built specifically for **two partners**. Manage shared tasks, due dates, calendars, reminders, notifications, activity history, and weekly analytics in one calm, private space.

## Zero-Cost Tech Stack
- **Frontend:** React 18, Vite, TypeScript, Tailwind CSS, React Router, TanStack Query, Zustand, Framer Motion, Lucide React, Recharts, Zod, React Hook Form
- **Backend:** Modular TypeScript REST API (`apps/api`) deployed as a single Vercel Hobby serverless function (`api/index.ts`)
- **Database & Auth:** Supabase Free PostgreSQL + Supabase Auth + RLS + atomic SQL RPCs (`supabase/migrations/001_initial_schema.sql`)

## Local Development

```bash
# 1. Install dependencies
npm install

# 2. Copy environment template (optional for memory preview mode)
cp .env.example .env

# 3. Run API (port 3001) + Web (port 5173)
npm run dev
```

*Note:* When `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are omitted locally, `apps/api/src/dev-server.ts` explicitly runs in `memory-dev-preview` mode so you can inspect and test flows locally. Production deployment (`api/index.ts`) strictly requires Supabase environment variables.

## Quality Checks

```bash
npm run typecheck
npm run lint
npm run test
npm run build
```

## Documentation
- [Product Requirements](docs/PRD.md)
- [Architecture](docs/ARCHITECTURE.md)
- [API Contracts](docs/API.md)
- [Database Schema](docs/DATABASE.md)
- [Supabase & Vercel Deployment Guide](docs/DEPLOYMENT.md)
