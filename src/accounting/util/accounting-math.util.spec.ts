import { FinancialEntryDirection, FinancialEntryType } from '../enums/financial-entry.enum';
import { aggregateEntries } from '../performance.service';
import {
  computeDistributableAmount,
  computePerformance,
  distributeProRata,
  quarterWindow,
  rangesOverlap,
  wholeDaysBetween,
} from './accounting-math.util';

describe('accounting math', () => {
  it('computes realized net operating result from income and expenses only', () => {
    const result = computePerformance({
      realizedIncomeMinor: 100_000,
      realizedDisposalIncomeMinor: 50_000,
      operatingExpensesMinor: 20_000,
      acquisitionExpensesMinor: 5_000,
      otherApprovedExpensesMinor: 1_000,
      adjustmentsNetMinor: 2_500,
      reserveAllocationsMinor: 10_000,
      reserveReleasesMinor: 4_000,
    });
    expect(result.realizedNetOperatingResultMinor).toBe(124_000);
    expect(result.netRealizedResultMinor).toBe(126_500);
    expect(result.reservesRetainedMinor).toBe(6_000);
  });

  it('applies reserve and deduction basis points with integer truncation', () => {
    expect(
      computeDistributableAmount(100_001, 0, 0, { reserveBps: 1000, deductionBps: 250, capMinor: null }),
    ).toBe(87_500);
    expect(
      computeDistributableAmount(100_000, 10_000, 0, { reserveBps: 1000, deductionBps: 0, capMinor: null }),
    ).toBe(99_000);
  });

  it('returns zero distributable for non-positive results and rejects invalid bps', () => {
    expect(computeDistributableAmount(-100, 0, 0, { reserveBps: 0, deductionBps: 0, capMinor: null })).toBe(0);
    expect(computeDistributableAmount(0, 0, 0, { reserveBps: 0, deductionBps: 0, capMinor: null })).toBe(0);
    expect(() =>
      computeDistributableAmount(100, 0, 0, { reserveBps: 6000, deductionBps: 5000, capMinor: null }),
    ).toThrow(/10000/);
  });

  it('caps the distributable amount at the absolute cap', () => {
    expect(
      computeDistributableAmount(1_000_000, 0, 0, { reserveBps: 0, deductionBps: 0, capMinor: 500_000 }),
    ).toBe(500_000);
  });

  it('allocates pro-rata with deterministic largest-remainder rounding', () => {
    const shares = distributeProRata(100, [
      { key: 'RKA', weight: 1 },
      { key: 'RKB', weight: 1 },
      { key: 'RKC', weight: 1 },
    ]);
    expect(shares.get('RKA')).toBe(34);
    expect(shares.get('RKB')).toBe(33);
    expect(shares.get('RKC')).toBe(33);
    expect([...shares.values()].reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('breaks equal remainders by ascending key and ignores non-positive weights', () => {
    const shares = distributeProRata(10, [
      { key: 'RKB', weight: 1 },
      { key: 'RKA', weight: 1 },
      { key: 'RKC', weight: 0 },
    ]);
    expect(shares.get('RKA')).toBe(5);
    expect(shares.get('RKB')).toBe(5);
    expect(shares.has('RKC')).toBe(false);
  });

  it('aggregates entries and excludes reserve movements from net result', () => {
    const entries = [
      { entryType: FinancialEntryType.RealizedIncome, direction: FinancialEntryDirection.Credit, amountMinor: 500 },
      { entryType: FinancialEntryType.OperatingExpense, direction: FinancialEntryDirection.Debit, amountMinor: 200 },
      { entryType: FinancialEntryType.Adjustment, direction: FinancialEntryDirection.Credit, amountMinor: 50 },
      { entryType: FinancialEntryType.Adjustment, direction: FinancialEntryDirection.Debit, amountMinor: 20 },
      { entryType: FinancialEntryType.ReserveAllocation, direction: FinancialEntryDirection.Debit, amountMinor: 100 },
      { entryType: FinancialEntryType.ReserveRelease, direction: FinancialEntryDirection.Credit, amountMinor: 10 },
    ];
    const totals = aggregateEntries(entries);
  expect(totals.realizedIncomeMinor).toBe(500);
  expect(totals.operatingExpensesMinor).toBe(200);
    expect(totals.adjustmentsNetMinor).toBe(30);
    expect(totals.reserveAllocationsMinor).toBe(100);
    expect(totals.reserveReleasesMinor).toBe(10);
  expect(computePerformance(totals).netRealizedResultMinor).toBe(330);
  });

  it('validates quarterly windows and overlap detection', () => {
    const q1 = quarterWindow(2026, 1);
    const q2 = quarterWindow(2026, 2);
    expect(q1?.startDate.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(q1?.endDate.toISOString()).toBe('2026-03-31T23:59:59.999Z');
    expect(q2?.startDate.toISOString()).toBe('2026-04-01T00:00:00.000Z');
    expect(q2?.endDate.toISOString()).toBe('2026-06-30T23:59:59.999Z');
    expect(quarterWindow(2026, 5)).toBeNull();
    expect(quarterWindow(1999, 1)).toBeNull();
    expect(rangesOverlap(q1!.startDate, q1!.endDate, q2!.startDate, q2!.endDate)).toBe(false);
    expect(
      rangesOverlap(q1!.startDate, q1!.endDate, new Date('2026-03-31T00:00:00.000Z'), q2!.endDate),
    ).toBe(true);
    expect(wholeDaysBetween(new Date('2026-01-01T00:00:00.000Z'), new Date('2026-01-31T00:00:00.000Z'))).toBe(30);
    expect(wholeDaysBetween(new Date('2026-02-01T00:00:00.000Z'), new Date('2026-01-01T00:00:00.000Z'))).toBe(0);
  });
});