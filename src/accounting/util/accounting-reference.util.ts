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

function reference(prefix: string): string {
  return `${prefix}${randomSuffix(24)}`;
}

export const generateProjectReference = (): string => reference('PJ');
export const generateAllocationReference = (): string => reference('IA');
export const generateFinancialEntryReference = (): string => reference('FE');
export const generatePerformanceSnapshotReference = (): string => reference('PS');
export const generatePolicyVersionReference = (): string => reference('DP');
export const generateDistributionBatchReference = (): string => reference('DB');
export const generateEntitlementReference = (): string => reference('DE');

/** Financial periods use a deterministic, human-readable public reference. */
export function periodReference(year: number, quarter: number): string {
  return `PD-${year}-Q${quarter}`;
}

/** Deterministic idempotency key for the single wallet credit of an entitlement. */
export function entitlementCreditKey(entitlementReference: string): string {
  return `DISTRIBUTION:${entitlementReference.trim().toUpperCase()}:CREDIT`;
}

export const PROJECT_REFERENCE_PATTERN = /^PJ[A-HJ-NP-Z2-9]{24}$/;
export const ALLOCATION_REFERENCE_PATTERN = /^IA[A-HJ-NP-Z2-9]{24}$/;
export const FINANCIAL_ENTRY_REFERENCE_PATTERN = /^FE[A-HJ-NP-Z2-9]{24}$/;
export const PERIOD_REFERENCE_PATTERN = /^PD-\d{4}-Q[1-4]$/;
export const PERFORMANCE_REFERENCE_PATTERN = /^PS[A-HJ-NP-Z2-9]{24}$/;
export const POLICY_REFERENCE_PATTERN = /^DP[A-HJ-NP-Z2-9]{24}$/;
export const BATCH_REFERENCE_PATTERN = /^DB[A-HJ-NP-Z2-9]{24}$/;
export const ENTITLEMENT_REFERENCE_PATTERN = /^DE[A-HJ-NP-Z2-9]{24}$/;