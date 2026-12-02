# Migration 006 PostgreSQL Validation Kit

Reproducible validation runner for `supabase/migrations/001`–`006` against a **disposable local PostgreSQL instance**.

## Prerequisites

Either:
- **Docker** (`postgres:16-alpine` will be pulled/started automatically on `127.0.0.1:55432`), **or**
- A **local disposable PostgreSQL 15/16** instance (`psql` installed) with a fresh empty database named `togetherly_test` or `test_*`.

## Safety Guarantees

- Never loads `.env`, `DATABASE_URL`, or `SUPABASE_DB_URL`.
- Rejects any `TEST_PG_URL` whose host is not `localhost`, `127.0.0.1`, or `[::1]`.
- Rejects any database name that does not start with `togetherly_test` or `test_`.
- Aborts if `public.workspaces` or `public.profiles` already exists in the target database.
- Applies the **unmodified** migration files `supabase/migrations/001` through `006` in order.

## Execution

Using disposable Docker PostgreSQL:
```bash
./scripts/validate-migration-006-pg.sh
```

Using an existing empty local disposable PostgreSQL database:
```bash
createdb togetherly_test
TEST_PG_URL="postgresql://postgres:postgres@127.0.0.1:5432/togetherly_test" ./scripts/validate-migration-006-pg.sh
```

## Expected Output

- PostgreSQL `SELECT version();`
- Clean application of `scripts/pg-supabase-shim.sql` and `001`–`006`
- `ALL MIGRATION 006 POSTGRESQL INTEGRATION ASSERTIONS PASSED`
- Concurrency tests `5a`–`5e` passing with zero deadlocks (`deadlock detected` checked across all session logs)
- Preserved logs path printed on exit (`$TMPDIR/togetherly-m06-validation-<pid>`)

## Cleanup & Troubleshooting

- **Docker mode:** The ephemeral container `togetherly-m06-test-<pid>` is automatically removed on exit (`trap cleanup EXIT`).
- **Local `TEST_PG_URL` mode:** Drop and recreate your local test database (`dropdb togetherly_test && createdb togetherly_test`) between runs.
- **Logs:** Always preserved in `$TMPDIR/togetherly-m06-validation-<pid>` for inspection if any step exits non-zero.
