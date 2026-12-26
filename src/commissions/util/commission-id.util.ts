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

/** Public investment cycle identifier, e.g. `IC2026Q1A7K2M9`. */
export function generateCycleId(): string {
  return `IC${randomSuffix(12)}`;
}

/** Public investment cycle approval reference, e.g. `AP7F3KQ2M9AB4TZ8XW6VC5NDH`. */
export function generateApprovalReference(): string {
  return `AP${randomSuffix(24)}`;
}

export const APPROVAL_REFERENCE_PATTERN = /^AP[A-HJ-NP-Z2-9]{24}$/;

export const CYCLE_ID_PATTERN = /^IC[A-HJ-NP-Z2-9]{12}$/;

/** Public compensating reversal reference, e.g. `RV7F3KQ2M9AB4TZ8XW6VC5NDH`. */
export function generateReversalReference(): string {
  return `RV${randomSuffix(24)}`;
}

/**
 * Deterministic idempotency key for one commission-generation operation. It is
 * derived from the investment and the commission rule version so a retry of the
 * same approval produces the same key and cannot create additional commissions.
 */
export function commissionGenerationKey(investmentReference: string, ruleVersion: string): string {
  return `${investmentReference.toUpperCase()}:${ruleVersion.toUpperCase()}`;
}