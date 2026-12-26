/**
 * Investment cycle statuses (Phase 6).
 *
 * DRAFT: the cycle is being prepared and cannot accept approvals.
 * OPEN: investments may be approved into this cycle.
 * CLOSED: approvals are no longer accepted; existing approvals stay valid.
 * CANCELLED: the cycle was abandoned; existing approvals stay valid and
 *            remain auditable, but no new approval is accepted.
 */
export enum InvestmentCycleStatus {
  Draft = 'DRAFT',
  Open = 'OPEN',
  Closed = 'CLOSED',
  Cancelled = 'CANCELLED',
}

export const INVESTMENT_CYCLE_STATUSES: InvestmentCycleStatus[] = [
  InvestmentCycleStatus.Draft,
  InvestmentCycleStatus.Open,
  InvestmentCycleStatus.Closed,
  InvestmentCycleStatus.Cancelled,
];

/** Explicit, audited transition table for the investment cycle lifecycle. */
export const INVESTMENT_CYCLE_TRANSITIONS: Record<InvestmentCycleStatus, InvestmentCycleStatus[]> = {
  [InvestmentCycleStatus.Draft]: [InvestmentCycleStatus.Open, InvestmentCycleStatus.Cancelled],
  [InvestmentCycleStatus.Open]: [InvestmentCycleStatus.Closed, InvestmentCycleStatus.Cancelled],
  [InvestmentCycleStatus.Closed]: [],
  [InvestmentCycleStatus.Cancelled]: [],
};

export function canTransitionCycle(from: InvestmentCycleStatus, to: InvestmentCycleStatus): boolean {
  return INVESTMENT_CYCLE_TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * Only an OPEN cycle within its date window may receive approvals. A cycle that
 * has been closed or cancelled never accepts a new approval, regardless of date.
 */
export function isCycleApprovalEligible(
  status: InvestmentCycleStatus,
  startsAt: Date,
  endsAt: Date,
  at: Date = new Date(),
): boolean {
  if (status !== InvestmentCycleStatus.Open) {
    return false;
  }
  return at.getTime() >= startsAt.getTime() && at.getTime() <= endsAt.getTime();
}