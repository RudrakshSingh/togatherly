# Togetherly — API Reference (`/api/v1`)

All endpoints return JSON. Protected endpoints require `Authorization: Bearer <access_token>`. Error responses follow:
```json
{
  "error": {
    "code": "ERROR_CODE",
    "message": "Human readable message"
  }
}
```

## Authentication & Profile
- `POST /api/v1/auth/register` — `{ email, password, displayName }` -> `201` session (or `202` if email confirmation is enabled in Supabase).
- `POST /api/v1/auth/login` — `{ email, password }` -> `200` `{ user, accessToken, refreshToken, expiresAt }`.
- `POST /api/v1/auth/logout` — `200` `{ ok: true }`.
- `GET /api/v1/auth/me` — `200` `{ user, workspace, members }`.
- `PATCH /api/v1/auth/profile` — `{ displayName?, avatarUrl? }` -> `200` `{ user }`.

## Workspaces & Invitations
- `POST /api/v1/workspaces` — `{ name }` -> `201` `{ workspace, members }`.
- `GET /api/v1/workspaces/current` — `200` `{ workspace, members }`.
- `POST /api/v1/workspaces/invite-codes` — `201` `{ code, expiresAt }` (fails `409` if workspace already has 2 members).
- `POST /api/v1/workspaces/join` — `{ code }` -> `200` `{ workspace, members }` (rate-limited `429`, expired `410`, used/full `409`).
- `GET /api/v1/workspaces/:id/members` — `200` `{ members }` (`403` for non-members).

## Tasks & Comments
- `GET /api/v1/tasks` — Query params: `status`, `assigneeId`, `priority`, `category`, `dueFilter` (`today|upcoming|overdue|all`), `search`, `sortBy` (`due_date|priority|created_at`), `sortOrder` (`asc|desc`), `page`, `limit`.
- `POST /api/v1/tasks` — Create task + assignees (`400` if any assignee is not in workspace).
- `GET /api/v1/tasks/:id` — Returns `{ task, comments }`.
- `PATCH /api/v1/tasks/:id` — Update task fields or assignees.
- `DELETE /api/v1/tasks/:id` — Delete task.
- `POST /api/v1/tasks/:id/complete` — `{ completed: boolean }` -> `200` `{ task }`.
- `POST /api/v1/tasks/:id/comments` — `{ body }` -> `201` `{ comment }`.

## Calendar
- `GET /api/v1/calendar` — Optional `from`, `to` (`YYYY-MM-DD`); returns `{ events, tasks }`.
- `POST /api/v1/calendar/events` — Create shared event.
- `PATCH /api/v1/calendar/events/:id` — Edit shared event.
- `DELETE /api/v1/calendar/events/:id` — Delete shared event.

## Reminders, Notifications, Activity & Analytics
- `GET /api/v1/reminders`, `POST /api/v1/reminders`, `PATCH /api/v1/reminders/:id`, `DELETE /api/v1/reminders/:id`
- `GET /api/v1/notifications?page=1&limit=25`
- `PATCH /api/v1/notifications/:id/read` — `{ isRead }`
- `POST /api/v1/notifications/read-all` — Marks all notifications read for authenticated user.
- `GET /api/v1/activity?page=1&limit=20`
- `GET /api/v1/analytics/weekly` — Returns `summary`, `weeklyCompletions` (6 weeks), and `priorityDistribution`.
