/**
 * Commission ledger statuses (Phase 6).
 *
 * PENDING   generated after investment cycle approval, not yet approved for settlement
 * APPROVED  passed the required administrative approval for settlement
 * PAID      settled and the payment has been recorded
 * REVERSED  reversed through an authorised, audited operation
 *
 * A paid commission is never overwritten or deleted: reversing it produces a
 * compensating reversal record and marks the original entry REVERSED.
 */
export enum CommissionStatus {
  Pending = 'PENDING',
  Approved = 'APPROVED',
  Paid = 'PAID',
  Reversed = 'REVERSED',
}

export const COMMISSION_STATUSES: CommissionStatus[] = [
  CommissionStatus.Pending,
  CommissionStatus.Approved,
  CommissionStatus.Paid,
  CommissionStatus.Reversed,
];

export const TERMINAL_COMMISSION_STATUSES: CommissionStatus[] = [
  CommissionStatus.Reversed,
];

/**
 * Explicit transition table. PENDING can never go straight to PAID, and PAID
 * can only leave the state through an audited reversal (compensating record).
 */
export const COMMISSION_TRANSITIONS: Record<CommissionStatus, CommissionStatus[]> = {
  [CommissionStatus.Pending]: [CommissionStatus.Approved, CommissionStatus.Reversed],
  [CommissionStatus.Approved]: [CommissionStatus.Paid, CommissionStatus.Reversed],
  [CommissionStatus.Paid]: [CommissionStatus.Reversed],
  [CommissionStatus.Reversed]: [],
};

export function canTransitionCommission(from: CommissionStatus, to: CommissionStatus): boolean {
  return COMMISSION_TRANSITIONS[from]?.includes(to) ?? false;
}

export function isTerminalCommissionStatus(status: CommissionStatus): boolean {
  return TERMINAL_COMMISSION_STATUSES.includes(status);
}

/** Reason codes recorded when a generation in the sponsor chain is skipped. */
export enum CommissionSkipReason {
  NoSponsor = 'NO_SPONSOR',
  SponsorIneligible = 'SPONSOR_INELIGIBLE',
  CyclicGenealogy = 'CYCLIC_GENEALOGY',
  DuplicateGeneration = 'DUPLICATE_GENERATION',
  AggregateCapReached = 'AGGREGATE_CAP_REACHED',
  RateNotConfigured = 'RATE_NOT_CONFIGURED',
  RoundingZero = 'ROUNDING_ZERO',
}