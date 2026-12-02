#!/usr/bin/env bash
set -euo pipefail

# Reproducible Migration 006 PostgreSQL Validation Harness
# SAFETY:
#   - NEVER reads .env, DATABASE_URL, SUPABASE_DB_URL, or any production env vars.
#   - Requires either explicit local TEST_PG_URL (loopback + test_* / togetherly_test* DB name
#     with NO pre-existing Togetherly tables) or spins up a disposable Docker postgres:16-alpine.
#   - Preserves all execution logs in LOG_DIR and returns non-zero on any failure.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONTAINER_NAME="togetherly-m06-test-$$"
CREATED_CONTAINER=0
LOG_DIR="${TMPDIR:-/tmp}/togetherly-m06-validation-$$"
mkdir -p "$LOG_DIR"

cleanup() {
  local exit_code=$?
  if [[ "$CREATED_CONTAINER" -eq 1 ]] && command -v docker >/dev/null 2>&1; then
    docker rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true
  fi
  echo "Logs preserved in: $LOG_DIR"
  exit "$exit_code"
}
trap cleanup EXIT

if [[ -n "${TEST_PG_URL:-}" ]]; then
  # Strict loopback-only check (localhost, 127.0.0.1, [::1])
  if [[ ! "$TEST_PG_URL" =~ ^postgres(ql)?://([^@/]+@)?(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?/([A-Za-z0-9_]+)(\?.*)?$ ]]; then
    echo "REFUSING TO RUN: TEST_PG_URL must be a loopback PostgreSQL URL (localhost, 127.0.0.1, or [::1])." >&2
    exit 1
  fi
  DB_NAME="${BASH_REMATCH[5]}"
  if [[ ! "$DB_NAME" =~ ^(togetherly_test|test_) ]]; then
    echo "REFUSING TO RUN: Database name '$DB_NAME' must start with 'togetherly_test' or 'test_'." >&2
    exit 1
  fi
  PG_URL="$TEST_PG_URL"
elif command -v docker >/dev/null 2>&1; then
  echo "Starting disposable postgres:16-alpine container ($CONTAINER_NAME)..."
  docker run -d --name "$CONTAINER_NAME" \
    -e POSTGRES_PASSWORD=postgres \
    -e POSTGRES_DB=togetherly_test \
    -p 127.0.0.1:55432:5432 \
    postgres:16-alpine >/dev/null
  CREATED_CONTAINER=1

  for _ in $(seq 1 30); do
    if docker exec "$CONTAINER_NAME" pg_isready -U postgres -d togetherly_test >/dev/null 2>&1; then
      break
    fi
    sleep 1
  done
  PG_URL="postgresql://postgres:postgres@127.0.0.1:55432/togetherly_test"
else
  echo "ERROR: Neither docker nor TEST_PG_URL (with psql) is available on this machine." >&2
  exit 2
fi

run_psql() {
  if [[ "$CREATED_CONTAINER" -eq 1 ]] && ! command -v psql >/dev/null 2>&1; then
    docker exec -i "$CONTAINER_NAME" psql -U postgres -d togetherly_test -v ON_ERROR_STOP=1 "$@"
  else
    psql "$PG_URL" -v ON_ERROR_STOP=1 "$@"
  fi
}

echo "=== 0. Preflight Safety Check (Empty Test Database) ==="
EXISTING_TBL=$(run_psql -t -A -c "SELECT COALESCE(to_regclass('public.workspaces')::text, '') || COALESCE(to_regclass('public.profiles')::text, '');")
if [[ -n "$EXISTING_TBL" ]]; then
  echo "REFUSING TO RUN: Target database already contains Togetherly tables ($EXISTING_TBL). Use a fresh empty test database." >&2
  exit 1
fi

echo "=== 1. PostgreSQL Version & Isolation Level ===" | tee "$LOG_DIR/01-version.log"
run_psql -c "SELECT version(); SHOW transaction_isolation;" | tee -a "$LOG_DIR/01-version.log"

echo "=== 2. Applying Supabase Shim + Actual Migrations 001..006 ===" | tee "$LOG_DIR/02-migrations.log"
run_psql -f "$ROOT_DIR/scripts/pg-supabase-shim.sql" >> "$LOG_DIR/02-migrations.log" 2>&1
for f in "$ROOT_DIR"/supabase/migrations/00[1-6]_*.sql; do
  echo "Applying $(basename "$f")..." | tee -a "$LOG_DIR/02-migrations.log"
  run_psql -f "$f" >> "$LOG_DIR/02-migrations.log" 2>&1
done

echo "=== 3. Running Integration Test Suite ===" | tee "$LOG_DIR/03-integration.log"
run_psql -f "$ROOT_DIR/scripts/pg-validation-suite.sql" >> "$LOG_DIR/03-integration.log" 2>&1
echo "Integration suite passed." | tee -a "$LOG_DIR/03-integration.log"

echo "=== 4. Setting Up Synchronization Barrier for Concurrency Tests ==="
run_psql -c "
  CREATE SCHEMA IF NOT EXISTS test_helpers;
  CREATE TABLE IF NOT EXISTS test_helpers.barrier (
    name TEXT PRIMARY KEY,
    arrived INTEGER NOT NULL DEFAULT 0
  );
  CREATE OR REPLACE FUNCTION test_helpers.wait_barrier(p_name TEXT, p_expected INTEGER)
  RETURNS VOID
  LANGUAGE plpgsql
  AS \$\$
  DECLARE
    v_arrived INTEGER;
  BEGIN
    INSERT INTO test_helpers.barrier (name, arrived)
    VALUES (p_name, 1)
    ON CONFLICT (name) DO UPDATE SET arrived = test_helpers.barrier.arrived + 1
    RETURNING arrived INTO v_arrived;

    WHILE v_arrived < p_expected LOOP
      PERFORM pg_sleep(0.01);
      SELECT arrived INTO v_arrived FROM test_helpers.barrier WHERE name = p_name;
    END LOOP;
  END;
  \$\$;
" > "$LOG_DIR/04-barrier-setup.log" 2>&1

# Seed concurrency test users
run_psql -c "
  INSERT INTO auth.users (id, email) VALUES
    ('22222222-2222-4222-8222-222222222201', 'c1@test.local'),
    ('22222222-2222-4222-8222-222222222202', 'c2@test.local'),
    ('22222222-2222-4222-8222-222222222203', 'c3@test.local'),
    ('22222222-2222-4222-8222-222222222204', 'c4@test.local'),
    ('22222222-2222-4222-8222-222222222205', 'c5@test.local'),
    ('22222222-2222-4222-8222-222222222206', 'c6@test.local'),
    ('22222222-2222-4222-8222-222222222207', 'c7@test.local'),
    ('22222222-2222-4222-8222-222222222208', 'c8@test.local'),
    ('22222222-2222-4222-8222-222222222209', 'c9@test.local')
  ON CONFLICT DO NOTHING;
" >> "$LOG_DIR/04-barrier-setup.log" 2>&1

echo "=== 5a. Concurrency Test: Two Simultaneous Invites at 7/8 Capacity ==="
RACE_WS_ID=$(run_psql -t -A -c "SELECT id FROM public.create_workspace_with_owner('Race 8', '22222222-2222-4222-8222-222222222201');")
run_psql -c "
  INSERT INTO public.invite_codes (workspace_id, created_by, code_hash, expires_at) VALUES
    ('$RACE_WS_ID', '22222222-2222-4222-8222-222222222201', 'r_h2', NOW() + INTERVAL '1 day'),
    ('$RACE_WS_ID', '22222222-2222-4222-8222-222222222201', 'r_h3', NOW() + INTERVAL '1 day'),
    ('$RACE_WS_ID', '22222222-2222-4222-8222-222222222201', 'r_h4', NOW() + INTERVAL '1 day'),
    ('$RACE_WS_ID', '22222222-2222-4222-8222-222222222201', 'r_h5', NOW() + INTERVAL '1 day'),
    ('$RACE_WS_ID', '22222222-2222-4222-8222-222222222201', 'r_h6', NOW() + INTERVAL '1 day'),
    ('$RACE_WS_ID', '22222222-2222-4222-8222-222222222201', 'r_h7', NOW() + INTERVAL '1 day'),
    ('$RACE_WS_ID', '22222222-2222-4222-8222-222222222201', 'r_h8', NOW() + INTERVAL '1 day'),
    ('$RACE_WS_ID', '22222222-2222-4222-8222-222222222201', 'r_h9', NOW() + INTERVAL '1 day');
  SELECT public.redeem_invite_code('r_h2', '22222222-2222-4222-8222-222222222202');
  SELECT public.redeem_invite_code('r_h3', '22222222-2222-4222-8222-222222222203');
  SELECT public.redeem_invite_code('r_h4', '22222222-2222-4222-8222-222222222204');
  SELECT public.redeem_invite_code('r_h5', '22222222-2222-4222-8222-222222222205');
  SELECT public.redeem_invite_code('r_h6', '22222222-2222-4222-8222-222222222206');
  SELECT public.redeem_invite_code('r_h7', '22222222-2222-4222-8222-222222222207');
" > "$LOG_DIR/05a-race8-setup.log" 2>&1

(run_psql -c "SELECT test_helpers.wait_barrier('race_8', 2); SELECT public.redeem_invite_code('r_h8', '22222222-2222-4222-8222-222222222208');" > "$LOG_DIR/05a-s1.log" 2>&1 || true) &
(run_psql -c "SELECT test_helpers.wait_barrier('race_8', 2); SELECT public.redeem_invite_code('r_h9', '22222222-2222-4222-8222-222222222209');" > "$LOG_DIR/05a-s2.log" 2>&1 || true) &
wait

FINAL_COUNT=$(run_psql -t -A -c "SELECT COUNT(*) FROM public.workspace_members WHERE workspace_id = '$RACE_WS_ID';")
[[ "$FINAL_COUNT" == "8" ]] || { echo "FAIL 5a: expected 8 members, got $FINAL_COUNT" >&2; exit 1; }
! grep -qi "deadlock detected" "$LOG_DIR"/05a-s*.log || { echo "FAIL 5a: deadlock detected" >&2; exit 1; }

echo "=== 5b. Concurrency Test: Workspace Deletion vs Invite Redemption ==="
DEL_WS_ID=$(run_psql -t -A -c "SELECT id FROM public.create_workspace_with_owner('Del Race', '22222222-2222-4222-8222-222222222201');")
run_psql -c "INSERT INTO public.invite_codes (workspace_id, created_by, code_hash, expires_at) VALUES ('$DEL_WS_ID', '22222222-2222-4222-8222-222222222201', 'del_h', NOW() + INTERVAL '1 day');" >/dev/null

(run_psql -c "SELECT test_helpers.wait_barrier('del_vs_inv', 2); DELETE FROM public.workspaces WHERE id = '$DEL_WS_ID';" > "$LOG_DIR/05b-s1.log" 2>&1 || true) &
(run_psql -c "SELECT test_helpers.wait_barrier('del_vs_inv', 2); SELECT public.redeem_invite_code('del_h', '22222222-2222-4222-8222-222222222208');" > "$LOG_DIR/05b-s2.log" 2>&1 || true) &
wait
! grep -qi "deadlock detected" "$LOG_DIR"/05b-s*.log || { echo "FAIL 5b: deadlock detected" >&2; exit 1; }

echo "=== 5c. Concurrency Test: Account Deletion vs Concurrent Membership Change ==="
ACC_WS_ID=$(run_psql -t -A -c "SELECT id FROM public.create_workspace_with_owner('Acc Race', '22222222-2222-4222-8222-222222222208');")
run_psql -c "
  INSERT INTO public.invite_codes (workspace_id, created_by, code_hash, expires_at) VALUES
    ('$ACC_WS_ID', '22222222-2222-4222-8222-222222222208', 'acc_h1', NOW() + INTERVAL '1 day'),
    ('$ACC_WS_ID', '22222222-2222-4222-8222-222222222208', 'acc_h2', NOW() + INTERVAL '1 day');
  SELECT public.redeem_invite_code('acc_h1', '22222222-2222-4222-8222-222222222202');
" >/dev/null

(run_psql -c "SELECT test_helpers.wait_barrier('acc_vs_mem', 2); DELETE FROM auth.users WHERE id = '22222222-2222-4222-8222-222222222208';" > "$LOG_DIR/05c-s1.log" 2>&1 || true) &
(run_psql -c "SELECT test_helpers.wait_barrier('acc_vs_mem', 2); SELECT public.redeem_invite_code('acc_h2', '22222222-2222-4222-8222-222222222209');" > "$LOG_DIR/05c-s2.log" 2>&1 || true) &
wait
! grep -qi "deadlock detected" "$LOG_DIR"/05c-s*.log || { echo "FAIL 5c: deadlock detected" >&2; exit 1; }

INVALID_ACTIVE=$(run_psql -t -A -c "
  SELECT COUNT(*) FROM public.workspaces w
  WHERE w.id = '$ACC_WS_ID'
    AND w.status = 'active'
    AND (SELECT COUNT(*) FROM public.workspace_members wm WHERE wm.workspace_id = w.id) < 2;
")
[[ "$INVALID_ACTIVE" == "0" ]] || { echo "FAIL 5c: invalid active workspace after account deletion race" >&2; exit 1; }

echo "=== 5d. Concurrency Test: Ownership Transfer vs Member Removal ==="
OWN_WS_ID=$(run_psql -t -A -c "SELECT id FROM public.create_workspace_with_owner('Own Race', '22222222-2222-4222-8222-222222222201');")
run_psql -c "
  INSERT INTO public.invite_codes (workspace_id, created_by, code_hash, expires_at) VALUES
    ('$OWN_WS_ID', '22222222-2222-4222-8222-222222222201', 'own_h2', NOW() + INTERVAL '1 day'),
    ('$OWN_WS_ID', '22222222-2222-4222-8222-222222222201', 'own_h3', NOW() + INTERVAL '1 day');
  SELECT public.redeem_invite_code('own_h2', '22222222-2222-4222-8222-222222222202');
  SELECT public.redeem_invite_code('own_h3', '22222222-2222-4222-8222-222222222203');
" >/dev/null

(run_psql -c "SELECT test_helpers.wait_barrier('own_vs_rm', 2); BEGIN; UPDATE public.workspace_members SET role = 'owner' WHERE workspace_id = '$OWN_WS_ID' AND user_id = '22222222-2222-4222-8222-222222222202'; UPDATE public.workspace_members SET role = 'partner' WHERE workspace_id = '$OWN_WS_ID' AND user_id = '22222222-2222-4222-8222-222222222201'; COMMIT;" > "$LOG_DIR/05d-s1.log" 2>&1 || true) &
(run_psql -c "SELECT test_helpers.wait_barrier('own_vs_rm', 2); DELETE FROM public.workspace_members WHERE workspace_id = '$OWN_WS_ID' AND user_id = '22222222-2222-4222-8222-222222222202';" > "$LOG_DIR/05d-s2.log" 2>&1 || true) &
wait
! grep -qi "deadlock detected" "$LOG_DIR"/05d-s*.log || { echo "FAIL 5d: deadlock detected" >&2; exit 1; }

echo "=== 5e. Concurrency Test: Cleanup Workers (FOR UPDATE SKIP LOCKED) ==="
run_psql -c "INSERT INTO public.storage_cleanup_queue (storage_path) VALUES ('q/a.jpg'), ('q/b.jpg') ON CONFLICT DO NOTHING;" >/dev/null
(run_psql -t -A -c "SELECT test_helpers.wait_barrier('queue_claim', 2); SELECT storage_path FROM public.claim_storage_cleanup_batch(1, 60);" > "$LOG_DIR/05e-w1.log" 2>&1) &
(run_psql -t -A -c "SELECT test_helpers.wait_barrier('queue_claim', 2); SELECT storage_path FROM public.claim_storage_cleanup_batch(1, 60);" > "$LOG_DIR/05e-w2.log" 2>&1) &
wait
! grep -qi "deadlock detected" "$LOG_DIR"/05e-w*.log || { echo "FAIL 5e: deadlock detected" >&2; exit 1; }

echo "=== 5f. Test A & B: Conversation Insert vs Workspace Member Delete (Both Orderings) ==="
CM_WS_ID=$(run_psql -t -A -c "SELECT id FROM public.create_workspace_with_owner('Conv Mem Race', '22222222-2222-4222-8222-222222222201');")
run_psql -c "
  INSERT INTO public.invite_codes (workspace_id, created_by, code_hash, expires_at) VALUES
    ('$CM_WS_ID', '22222222-2222-4222-8222-222222222201', 'cm_h2', NOW() + INTERVAL '1 day'),
    ('$CM_WS_ID', '22222222-2222-4222-8222-222222222201', 'cm_h3', NOW() + INTERVAL '1 day');
  SELECT public.redeem_invite_code('cm_h2', '22222222-2222-4222-8222-222222222202');
  SELECT public.redeem_invite_code('cm_h3', '22222222-2222-4222-8222-222222222203');
" >/dev/null
CM_CONV_ID=$(run_psql -t -A -c "INSERT INTO public.conversations (type, workspace_id, created_by) VALUES ('group', '$CM_WS_ID', '22222222-2222-4222-8222-222222222201') RETURNING id;")

# Test A: Transaction A (INSERT conversation_members) holds FOR KEY SHARE, Transaction B (DELETE workspace_members) waits, then cleans up
(run_psql -c "BEGIN; INSERT INTO public.conversation_members (conversation_id, user_id, role) VALUES ('$CM_CONV_ID', '22222222-2222-4222-8222-222222222202', 'member'); SELECT test_helpers.wait_barrier('test_a_hold', 2); SELECT pg_sleep(0.2); COMMIT;" > "$LOG_DIR/05f-testA-s1.log" 2>&1) &
(run_psql -c "SELECT test_helpers.wait_barrier('test_a_hold', 2); DELETE FROM public.workspace_members WHERE workspace_id = '$CM_WS_ID' AND user_id = '22222222-2222-4222-8222-222222222202';" > "$LOG_DIR/05f-testA-s2.log" 2>&1) &
wait
! grep -qi "deadlock detected" "$LOG_DIR"/05f-testA-*.log || { echo "FAIL Test A: deadlock detected" >&2; exit 1; }
ORPHAN_A=$(run_psql -t -A -c "SELECT COUNT(*) FROM public.conversation_members WHERE conversation_id = '$CM_CONV_ID' AND user_id = '22222222-2222-4222-8222-222222222202';")
[[ "$ORPHAN_A" == "0" ]] || { echo "FAIL Test A: orphaned conversation_members row remains" >&2; exit 1; }

# Test B: Transaction B (DELETE workspace_members) holds EXCLUSIVE lock, Transaction A (INSERT conversation_members) waits & rejects after B commits
(run_psql -c "BEGIN; DELETE FROM public.workspace_members WHERE workspace_id = '$CM_WS_ID' AND user_id = '22222222-2222-4222-8222-222222222203'; SELECT test_helpers.wait_barrier('test_b_hold', 2); SELECT pg_sleep(0.2); COMMIT;" > "$LOG_DIR/05f-testB-s1.log" 2>&1) &
(run_psql -c "SELECT test_helpers.wait_barrier('test_b_hold', 2); INSERT INTO public.conversation_members (conversation_id, user_id, role) VALUES ('$CM_CONV_ID', '22222222-2222-4222-8222-222222222203', 'member');" > "$LOG_DIR/05f-testB-s2.log" 2>&1 || true) &
wait
! grep -qi "deadlock detected" "$LOG_DIR"/05f-testB-*.log || { echo "FAIL Test B: deadlock detected" >&2; exit 1; }
ORPHAN_B=$(run_psql -t -A -c "SELECT COUNT(*) FROM public.conversation_members WHERE conversation_id = '$CM_CONV_ID' AND user_id = '22222222-2222-4222-8222-222222222203';")
[[ "$ORPHAN_B" == "0" ]] || { echo "FAIL Test B: orphaned conversation_members row remains" >&2; exit 1; }

echo "=== 5g. Test C: Account Deletion vs Conversation Member Insert ==="
TC_WS_ID=$(run_psql -t -A -c "SELECT id FROM public.create_workspace_with_owner('Test C Space', '22222222-2222-4222-8222-222222222201');")
run_psql -c "
  INSERT INTO auth.users (id, email) VALUES ('33333333-3333-4333-8333-333333333301', 'tc1@test.local') ON CONFLICT DO NOTHING;
  INSERT INTO public.invite_codes (workspace_id, created_by, code_hash, expires_at)
  VALUES ('$TC_WS_ID', '22222222-2222-4222-8222-222222222201', 'tc_h', NOW() + INTERVAL '1 day');
  SELECT public.redeem_invite_code('tc_h', '33333333-3333-4333-8333-333333333301');
" >/dev/null
TC_CONV_ID=$(run_psql -t -A -c "INSERT INTO public.conversations (type, workspace_id, created_by) VALUES ('group', '$TC_WS_ID', '22222222-2222-4222-8222-222222222201') RETURNING id;")

(run_psql -c "SELECT test_helpers.wait_barrier('test_c', 2); DELETE FROM auth.users WHERE id = '33333333-3333-4333-8333-333333333301';" > "$LOG_DIR/05g-s1.log" 2>&1 || true) &
(run_psql -c "SELECT test_helpers.wait_barrier('test_c', 2); INSERT INTO public.conversation_members (conversation_id, user_id, role) VALUES ('$TC_CONV_ID', '33333333-3333-4333-8333-333333333301', 'member');" > "$LOG_DIR/05g-s2.log" 2>&1 || true) &
wait
! grep -qi "deadlock detected" "$LOG_DIR"/05g-*.log || { echo "FAIL Test C: deadlock detected" >&2; exit 1; }
ORPHAN_C=$(run_psql -t -A -c "SELECT COUNT(*) FROM public.conversation_members WHERE user_id = '33333333-3333-4333-8333-333333333301';")
[[ "$ORPHAN_C" == "0" ]] || { echo "FAIL Test C: orphaned conversation_members after account deletion" >&2; exit 1; }

echo "=== 5h. Test D: Workspace Deletion vs Conversation Member Insert ==="
TD_WS_ID=$(run_psql -t -A -c "SELECT id FROM public.create_workspace_with_owner('Test D Space', '22222222-2222-4222-8222-222222222201');")
TD_CONV_ID=$(run_psql -t -A -c "INSERT INTO public.conversations (type, workspace_id, created_by) VALUES ('group', '$TD_WS_ID', '22222222-2222-4222-8222-222222222201') RETURNING id;")

(run_psql -c "SELECT test_helpers.wait_barrier('test_d', 2); DELETE FROM public.workspaces WHERE id = '$TD_WS_ID';" > "$LOG_DIR/05h-s1.log" 2>&1) &
(run_psql -c "SELECT test_helpers.wait_barrier('test_d', 2); INSERT INTO public.conversation_members (conversation_id, user_id, role) VALUES ('$TD_CONV_ID', '22222222-2222-4222-8222-222222222201', 'member');" > "$LOG_DIR/05h-s2.log" 2>&1 || true) &
wait
! grep -qi "deadlock detected" "$LOG_DIR"/05h-*.log || { echo "FAIL Test D: deadlock detected" >&2; exit 1; }
! grep -qi "workspace_id is immutable" "$LOG_DIR"/05h-*.log || { echo "FAIL Test D: unexpected workspace_id immutability error" >&2; exit 1; }
ORPHAN_D=$(run_psql -t -A -c "SELECT COUNT(*) FROM public.conversations WHERE id = '$TD_CONV_ID';")
[[ "$ORPHAN_D" == "0" ]] || { echo "FAIL Test D: conversation not deleted with workspace" >&2; exit 1; }

echo "PostgreSQL validation completed successfully."
