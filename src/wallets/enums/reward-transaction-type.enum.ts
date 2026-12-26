/**
 * Renewal rewards points ledger types (Phase 7). Points are a separate,
 * non-monetary domain: they are never convertible into cash, investment
 * capital or commissions.
 *
 * CREDIT / DEBIT           system points movements (reserved for future
 *                          referral and renewal workflows)
 * ADMIN_CREDIT / ADMIN_DEBIT  audited administrative adjustments (reason required)
 * REVERSAL                 compensating entry against an existing points entry
 */
export enum RewardTransactionType {
  Credit = 'CREDIT',
  Debit = 'DEBIT',
  AdminCredit = 'ADMIN_CREDIT',
  AdminDebit = 'ADMIN_DEBIT',
  Reversal = 'REVERSAL',
}

export enum RewardTransactionDirection {
  Credit = 'CREDIT',
  Debit = 'DEBIT',
}

/** Direction accepted by an administrative points adjustment. */
export enum RewardAdjustmentDirection {
  Credit = 'CREDIT',
  Debit = 'DEBIT',
}