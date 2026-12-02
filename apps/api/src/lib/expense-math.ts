import type {
  ExpenseSplitMethod,
  MemberBalance,
  SuggestedSettlement,
  WorkspaceMember,
} from "@togetherly/types";
import { ApiError } from "./http.js";

export interface PayerInput {
  userId: string;
  paidPaise: number;
}

export interface ParticipantInput {
  userId: string;
  sharePaise?: number;
  percentageBps?: number;
}

export interface ComputedSplit {
  userId: string;
  sharePaise: number;
  percentageBps: number | null;
}

export function validateExpensePayers(
  totalPaise: number,
  payers: PayerInput[],
  workspaceMemberIds: Set<string>
): PayerInput[] {
  if (!Number.isInteger(totalPaise) || totalPaise <= 0) {
    throw new ApiError(400, "INVALID_AMOUNT", "Total expense amount must be positive integer paise");
  }
  const seen = new Set<string>();
  let sum = 0;

  for (const p of payers) {
    if (!workspaceMemberIds.has(p.userId)) {
      throw new ApiError(403, "INVALID_SPACE_MEMBER", "All payers must belong to the active space");
    }
    if (seen.has(p.userId)) {
      throw new ApiError(400, "DUPLICATE_PAYER", "Each payer can only appear once per expense");
    }
    seen.add(p.userId);
    if (!Number.isInteger(p.paidPaise) || p.paidPaise <= 0) {
      throw new ApiError(400, "INVALID_AMOUNT", "Each payer contribution must be positive paise");
    }
    sum += p.paidPaise;
  }

  if (sum !== totalPaise) {
    throw new ApiError(
      400,
      "PAYER_SUM_MISMATCH",
      `Total payer contributions (${sum}) must equal expense total (${totalPaise})`
    );
  }

  return payers;
}

export function computeExpenseSplits(
  totalPaise: number,
  method: ExpenseSplitMethod,
  participants: ParticipantInput[],
  workspaceMemberIds: Set<string>
): ComputedSplit[] {
  if (!Number.isInteger(totalPaise) || totalPaise <= 0) {
    throw new ApiError(400, "INVALID_AMOUNT", "Total expense amount must be positive integer paise");
  }
  if (participants.length === 0) {
    throw new ApiError(400, "NO_PARTICIPANTS", "At least one split participant is required");
  }

  const seen = new Set<string>();
  for (const p of participants) {
    if (!workspaceMemberIds.has(p.userId)) {
      throw new ApiError(
        403,
        "INVALID_SPACE_MEMBER",
        "All split participants must belong to the active space"
      );
    }
    if (seen.has(p.userId)) {
      throw new ApiError(400, "DUPLICATE_PARTICIPANT", "Duplicate participant in split");
    }
    seen.add(p.userId);
  }

  // Deterministic ordering by userId for rounding remainder allocation
  const sorted = [...participants].sort((a, b) => a.userId.localeCompare(b.userId));

  if (method === "equal") {
    const count = sorted.length;
    const base = Math.floor(totalPaise / count);
    const remainder = totalPaise % count;
    return sorted.map((p, idx) => ({
      userId: p.userId,
      sharePaise: base + (idx < remainder ? 1 : 0),
      percentageBps: null,
    }));
  }

  if (method === "custom") {
    let sum = 0;
    const out: ComputedSplit[] = sorted.map((p) => {
      const share = p.sharePaise ?? -1;
      if (!Number.isInteger(share) || share < 0) {
        throw new ApiError(
          400,
          "INVALID_CUSTOM_SPLIT",
          "Each participant must have a valid non-negative integer paise share"
        );
      }
      sum += share;
      return { userId: p.userId, sharePaise: share, percentageBps: null };
    });

    if (sum !== totalPaise) {
      throw new ApiError(
        400,
        "SPLIT_SUM_MISMATCH",
        `Custom split shares (${sum}) must equal expense total (${totalPaise})`
      );
    }
    return out;
  }

  // percentage (basis points 0..10000 where 10000 = 100.00%)
  let bpsSum = 0;
  for (const p of sorted) {
    const bps = p.percentageBps ?? -1;
    if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) {
      throw new ApiError(
        400,
        "INVALID_PERCENTAGE_SPLIT",
        "Each participant percentage must be between 0 and 10000 basis points"
      );
    }
    bpsSum += bps;
  }
  if (bpsSum !== 10_000) {
    throw new ApiError(
      400,
      "PERCENTAGE_SUM_MISMATCH",
      `Split percentages must add up to 100% (10000 bps, got ${bpsSum})`
    );
  }

  // Integer floor + deterministic largest-remainder distribution
  const interim = sorted.map((p) => {
    const bps = p.percentageBps!;
    const numerator = BigInt(totalPaise) * BigInt(bps);
    const floorVal = Number(numerator / 10_000n);
    const rem = Number(numerator % 10_000n);
    return { userId: p.userId, bps, floorVal, rem };
  });

  const floorSum = interim.reduce((acc, x) => acc + x.floorVal, 0);
  let leftover = totalPaise - floorSum;

  const byRemainder = [...interim].sort(
    (a, b) => b.rem - a.rem || a.userId.localeCompare(b.userId)
  );
  const bonusIds = new Set<string>();
  for (let i = 0; i < byRemainder.length && leftover > 0; i++) {
    bonusIds.add(byRemainder[i]!.userId);
    leftover--;
  }

  return interim.map((item) => ({
    userId: item.userId,
    sharePaise: item.floorVal + (bonusIds.has(item.userId) ? 1 : 0),
    percentageBps: item.bps,
  }));
}

export interface LedgerExpenseInput {
  payers: Array<{ userId: string | null; paidPaise: number }>;
  splits: Array<{ userId: string | null; sharePaise: number }>;
}

export interface LedgerSettlementInput {
  payerId: string | null;
  receiverId: string | null;
  amountPaise: number;
}

export function computeMemberBalances(
  members: WorkspaceMember[],
  expenses: LedgerExpenseInput[],
  settlements: LedgerSettlementInput[]
): MemberBalance[] {
  const byUser = new Map<string, MemberBalance>();
  for (const m of members) {
    byUser.set(m.userId, {
      userId: m.userId,
      displayName: m.profile.displayName,
      avatarUrl: m.profile.avatarUrl,
      totalPaidPaise: 0,
      totalOwedPaise: 0,
      settlementsPaidPaise: 0,
      settlementsReceivedPaise: 0,
      netBalancePaise: 0,
    });
  }

  const ensureUser = (userId: string | null): MemberBalance | null => {
    if (!userId) return null;
    let entry = byUser.get(userId);
    if (!entry) {
      entry = {
        userId,
        displayName: "Former member",
        avatarUrl: null,
        totalPaidPaise: 0,
        totalOwedPaise: 0,
        settlementsPaidPaise: 0,
        settlementsReceivedPaise: 0,
        netBalancePaise: 0,
      };
      byUser.set(userId, entry);
    }
    return entry;
  };

  for (const exp of expenses) {
    for (const p of exp.payers) {
      const target = ensureUser(p.userId);
      if (target) target.totalPaidPaise += p.paidPaise;
    }
    for (const s of exp.splits) {
      const target = ensureUser(s.userId);
      if (target) target.totalOwedPaise += s.sharePaise;
    }
  }

  for (const st of settlements) {
    const payer = ensureUser(st.payerId);
    if (payer) payer.settlementsPaidPaise += st.amountPaise;
    const receiver = ensureUser(st.receiverId);
    if (receiver) receiver.settlementsReceivedPaise += st.amountPaise;
  }

  for (const b of byUser.values()) {
    // Net balance = Total paid - Total owed - Net settlements received (i.e. + settlementsPaid - settlementsReceived)
    b.netBalancePaise =
      b.totalPaidPaise - b.totalOwedPaise + b.settlementsPaidPaise - b.settlementsReceivedPaise;
  }

  return Array.from(byUser.values()).sort(
    (a, b) => b.netBalancePaise - a.netBalancePaise || a.userId.localeCompare(b.userId)
  );
}

/**
 * Deterministic minimum-transfer debt simplification.
 * Matches largest creditor with largest debtor without changing anyone's net balance.
 */
export function simplifyDebts(balances: MemberBalance[]): SuggestedSettlement[] {
  const creditors = balances
    .filter((b) => b.netBalancePaise > 0)
    .map((b) => ({ userId: b.userId, name: b.displayName, amount: b.netBalancePaise }))
    .sort((a, b) => b.amount - a.amount || a.userId.localeCompare(b.userId));

  const debtors = balances
    .filter((b) => b.netBalancePaise < 0)
    .map((b) => ({ userId: b.userId, name: b.displayName, amount: -b.netBalancePaise }))
    .sort((a, b) => b.amount - a.amount || a.userId.localeCompare(b.userId));

  const suggestions: SuggestedSettlement[] = [];
  let ci = 0;
  let di = 0;

  while (ci < creditors.length && di < debtors.length) {
    const cred = creditors[ci]!;
    const debt = debtors[di]!;
    const transfer = Math.min(cred.amount, debt.amount);

    if (transfer > 0) {
      suggestions.push({
        fromUserId: debt.userId,
        fromName: debt.name,
        toUserId: cred.userId,
        toName: cred.name,
        amountPaise: transfer,
      });
    }

    cred.amount -= transfer;
    debt.amount -= transfer;
    if (cred.amount === 0) ci++;
    if (debt.amount === 0) di++;
  }

  return suggestions;
}
