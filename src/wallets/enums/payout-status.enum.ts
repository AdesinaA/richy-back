/**
 * Payout record statuses (Phase 7). Only externally settled payouts are
 * recorded in this phase; a formal payout-request policy is not yet approved,
 * so the request workflow stays disabled.
 */
export enum PayoutStatus {
  Settled = 'SETTLED',
}

export enum PayoutRequestStatus {
  Requested = 'REQUESTED',
  Reserved = 'RESERVED',
  Cancelled = 'CANCELLED',
}