import {
  ALLOCATION_REFERENCE_PATTERN,
  BATCH_REFERENCE_PATTERN,
  ENTITLEMENT_REFERENCE_PATTERN,
  entitlementCreditKey,
  FINANCIAL_ENTRY_REFERENCE_PATTERN,
  generateAllocationReference,
  generateDistributionBatchReference,
  generateEntitlementReference,
  generateFinancialEntryReference,
  generatePerformanceSnapshotReference,
  generatePolicyVersionReference,
  generateProjectReference,
  PERIOD_REFERENCE_PATTERN,
  periodReference,
  PERFORMANCE_REFERENCE_PATTERN,
  POLICY_REFERENCE_PATTERN,
  PROJECT_REFERENCE_PATTERN,
} from './accounting-reference.util';

describe('accounting references', () => {
  it('generates references matching their documented patterns', () => {
    expect(generateProjectReference()).toMatch(PROJECT_REFERENCE_PATTERN);
    expect(generateAllocationReference()).toMatch(ALLOCATION_REFERENCE_PATTERN);
    expect(generateFinancialEntryReference()).toMatch(FINANCIAL_ENTRY_REFERENCE_PATTERN);
    expect(generatePerformanceSnapshotReference()).toMatch(PERFORMANCE_REFERENCE_PATTERN);
    expect(generatePolicyVersionReference()).toMatch(POLICY_REFERENCE_PATTERN);
    expect(generateDistributionBatchReference()).toMatch(BATCH_REFERENCE_PATTERN);
    expect(generateEntitlementReference()).toMatch(ENTITLEMENT_REFERENCE_PATTERN);
  });

  it('builds deterministic period references and entitlement credit keys', () => {
    expect(periodReference(2026, 1)).toBe('PD-2026-Q1');
    expect(periodReference(2026, 1)).toMatch(PERIOD_REFERENCE_PATTERN);
    expect(periodReference(2026, 4)).toMatch(PERIOD_REFERENCE_PATTERN);
    expect(entitlementCreditKey('deabc')).toBe('DISTRIBUTION:DEABC:CREDIT');
  });
});