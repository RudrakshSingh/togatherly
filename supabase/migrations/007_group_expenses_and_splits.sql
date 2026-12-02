-- Togetherly Migration 007 — Group Expenses & Smart Split (PREPARED ONLY — DO NOT AUTO-EXECUTE)
--
-- Integer paise monetary ledger scoped strictly by workspace_id with RLS,
-- referential integrity, audit history, and private receipt attachment support.

BEGIN;

CREATE TABLE IF NOT EXISTS public.expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
  total_paise BIGINT NOT NULL CHECK (total_paise > 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  category TEXT NOT NULL DEFAULT 'Other' CHECK (
    category IN ('Food', 'Travel', 'Stay', 'Shopping', 'Transport', 'Entertainment', 'Utilities', 'Other')
  ),
  split_method TEXT NOT NULL DEFAULT 'equal' CHECK (split_method IN ('equal', 'custom', 'percentage')),
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 1000),
  receipt_media_id UUID REFERENCES public.media_items(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.expense_payers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id UUID NOT NULL REFERENCES public.expenses(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  paid_paise BIGINT NOT NULL CHECK (paid_paise > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_expense_payer UNIQUE (expense_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.expense_splits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id UUID NOT NULL REFERENCES public.expenses(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  share_paise BIGINT NOT NULL CHECK (share_paise >= 0),
  percentage_bps INTEGER CHECK (percentage_bps IS NULL OR (percentage_bps >= 0 AND percentage_bps <= 10000)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_expense_split UNIQUE (expense_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.expense_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  payer_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  receiver_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  settlement_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 500),
  proof_media_id UUID REFERENCES public.media_items(id) ON DELETE SET NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_settlement_distinct_users CHECK (payer_id IS NULL OR receiver_id IS NULL OR payer_id <> receiver_id)
);

CREATE TABLE IF NOT EXISTS public.expense_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  expense_id UUID,
  settlement_id UUID,
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (
    action IN ('expense_created', 'expense_updated', 'expense_deleted', 'settlement_recorded')
  ),
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_expenses_ws_date_created
  ON public.expenses (workspace_id, expense_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_ws_category
  ON public.expenses (workspace_id, category);
CREATE INDEX IF NOT EXISTS idx_expense_payers_expense
  ON public.expense_payers (expense_id);
CREATE INDEX IF NOT EXISTS idx_expense_payers_ws_user
  ON public.expense_payers (workspace_id, user_id);
CREATE INDEX IF NOT EXISTS idx_expense_splits_expense
  ON public.expense_splits (expense_id);
CREATE INDEX IF NOT EXISTS idx_expense_splits_ws_user
  ON public.expense_splits (workspace_id, user_id);
CREATE INDEX IF NOT EXISTS idx_expense_settlements_ws_date
  ON public.expense_settlements (workspace_id, settlement_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_expense_audit_ws_created
  ON public.expense_audit_logs (workspace_id, created_at DESC);

-- Updated-at trigger for expenses
DROP TRIGGER IF EXISTS trg_expenses_updated_at ON public.expenses;
CREATE TRIGGER trg_expenses_updated_at
BEFORE UPDATE ON public.expenses
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

-- Enable RLS
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_payers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_splits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_audit_logs ENABLE ROW LEVEL SECURITY;

-- Strict workspace-scoped RLS policies
DROP POLICY IF EXISTS "expenses_member_all" ON public.expenses;
CREATE POLICY "expenses_member_all" ON public.expenses
  FOR ALL USING (public.is_workspace_member(workspace_id))
  WITH CHECK (public.is_workspace_member(workspace_id));

DROP POLICY IF EXISTS "expense_payers_member_all" ON public.expense_payers;
CREATE POLICY "expense_payers_member_all" ON public.expense_payers
  FOR ALL USING (public.is_workspace_member(workspace_id))
  WITH CHECK (public.is_workspace_member(workspace_id));

DROP POLICY IF EXISTS "expense_splits_member_all" ON public.expense_splits;
CREATE POLICY "expense_splits_member_all" ON public.expense_splits
  FOR ALL USING (public.is_workspace_member(workspace_id))
  WITH CHECK (public.is_workspace_member(workspace_id));

DROP POLICY IF EXISTS "expense_settlements_member_select" ON public.expense_settlements;
CREATE POLICY "expense_settlements_member_select" ON public.expense_settlements
  FOR SELECT USING (public.is_workspace_member(workspace_id));

DROP POLICY IF EXISTS "expense_settlements_member_insert" ON public.expense_settlements;
CREATE POLICY "expense_settlements_member_insert" ON public.expense_settlements
  FOR INSERT WITH CHECK (
    public.is_workspace_member(workspace_id)
    AND created_by = auth.uid()
    AND (payer_id = auth.uid() OR receiver_id = auth.uid())
  );

DROP POLICY IF EXISTS "expense_audit_logs_member_select" ON public.expense_audit_logs;
CREATE POLICY "expense_audit_logs_member_select" ON public.expense_audit_logs
  FOR SELECT USING (public.is_workspace_member(workspace_id));

COMMIT;
