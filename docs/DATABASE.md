# Togetherly — Database Schema (`001_initial_schema.sql`)

Deployment source of truth: [supabase/migrations/001_initial_schema.sql](file:///Users/rudraksh/Desktop/yash/supabase/migrations/001_initial_schema.sql)  
Mirrored Prisma schema: [prisma/schema.prisma](file:///Users/rudraksh/Desktop/yash/prisma/schema.prisma)

## Tables (11 Models)
1. `profiles` — Linked `1:1` with `auth.users` via `on_auth_user_created` trigger.
2. `workspaces` — Shared couple space metadata.
3. `workspace_members` — Unique `(workspace_id, user_id)` and unique `(user_id)`; protected by `trg_enforce_max_two_members` using a transaction advisory lock (`pg_advisory_xact_lock`) so >2 members is impossible even under concurrent requests.
4. `invite_codes` — Stores unique HMAC-SHA-256 `code_hash`, `expires_at`, `used_at`, `used_by`.
5. `tasks` — Shared tasks with `status`, `priority`, `category`, `due_date`, `due_time`, and `recurrence` (`JSONB`).
6. `task_assignees` — Trigger `trg_enforce_task_assignee_membership` guarantees assignees are members of the task's workspace.
7. `task_comments` — Shared discussion thread on tasks.
8. `calendar_events` — Shared date/time/location events.
9. `reminders` — Scheduled reminder timestamps linked optionally to a task.
10. `notifications` — User-scoped in-app notifications (`is_read`).
11. `activity_logs` — Audit trail of workspace, task, event, and reminder actions.

## Atomic RPC Functions
- `create_workspace_with_owner(p_name, p_user_id)` — Creates workspace, owner membership, and initial activity log atomically.
- `redeem_invite_code(p_code_hash, p_user_id)` — Locks `invite_codes` and `workspaces` (`FOR UPDATE`), verifies unused + unexpired + `< 2` members, marks code used, inserts partner membership, logs activity, and notifies the workspace owner.
