import { randomInt } from 'node:crypto';

/** Unambiguous alphabet: no 0/O/1/I. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomSuffix(length: number): string {
  let suffix = '';
  for (let i = 0; i < length; i += 1) {
    suffix += ALPHABET[randomInt(ALPHABET.length)];
  }
  return suffix;
}

/** Public wallet reference, e.g. `WL7F3KQ2M9AB4TZ8XW6VC5NDH`. */
export function generateWalletReference(): string {
  return `WL${randomSuffix(24)}`;
}

/** Public wallet transaction reference, e.g. `WT7F3KQ2M9AB4TZ8XW6VC5NDH`. */
export function generateWalletTransactionReference(): string {
  return `WT${randomSuffix(24)}`;
}

/** Public settled-payout reference, e.g. `PO7F3KQ2M9AB4TZ8XW6VC5NDH`. */
export function generatePayoutReference(): string {
  return `PO${randomSuffix(24)}`;
}

/** Public payout-request reference, e.g. `PR7F3KQ2M9AB4TZ8XW6VC5NDH`. */
export function generatePayoutRequestReference(): string {
  return `PR${randomSuffix(24)}`;
}

/** Public rewards account reference, e.g. `RA7F3KQ2M9AB4TZ8XW6VC5NDH`. */
export function generateRewardsAccountReference(): string {
  return `RA${randomSuffix(24)}`;
}

/** Public rewards transaction reference, e.g. `RW7F3KQ2M9AB4TZ8XW6VC5NDH`. */
export function generateRewardsTransactionReference(): string {
  return `RW${randomSuffix(24)}`;
}

export const WALLET_REFERENCE_PATTERN = /^WL[A-HJ-NP-Z2-9]{24}$/;
export const WALLET_TRANSACTION_REFERENCE_PATTERN = /^WT[A-HJ-NP-Z2-9]{24}$/;
export const PAYOUT_REFERENCE_PATTERN = /^PO[A-HJ-NP-Z2-9]{24}$/;
export const REWARDS_ACCOUNT_REFERENCE_PATTERN = /^RA[A-HJ-NP-Z2-9]{24}$/;
export const REWARDS_TRANSACTION_REFERENCE_PATTERN = /^RW[A-HJ-NP-Z2-9]{24}$/;

/** Deterministic idempotency key for the single commission wallet credit. */
export function commissionCreditKey(commissionReference: string): string {
  return `COMMISSION:${commissionReference.trim().toUpperCase()}:CREDIT`;
}

/** Deterministic idempotency key for the compensating reversal of a commission credit. */
export function commissionReversalKey(commissionReference: string): string {
  return `COMMISSION:${commissionReference.trim().toUpperCase()}:REVERSAL`;
}

/** Deterministic idempotency keys for the two ledger entries of one payout. */
export function payoutReservationKey(payoutReference: string): string {
  return `PAYOUT:${payoutReference.trim().toUpperCase()}:RESERVATION`;
}

export function payoutSettlementKey(payoutReference: string): string {
  return `PAYOUT:${payoutReference.trim().toUpperCase()}:SETTLEMENT`;
}

export function payoutReleaseKey(payoutRequestReference: string): string {
  return `PAYOUT_REQUEST:${payoutRequestReference.trim().toUpperCase()}:RELEASE`;
}