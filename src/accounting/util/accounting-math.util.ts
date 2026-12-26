import { FinancialEntryDirection } from '../enums/financial-entry.enum';

export const BPS_DENOMINATOR = 10_000;

export class AccountingMathError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AccountingMathError';
  }
}

export function assertPositiveMinor(amountMinor: number): void {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw new AccountingMathError(
      'INVALID_AMOUNT',
      'Amounts must be positive integers in minor units',
    );
  }
}

export function assertNonNegativeMinor(amountMinor: number): void {
  if (!Number.isInteger(amountMinor) || amountMinor < 0) {
    throw new AccountingMathError(
      'INVALID_AMOUNT',
      'Amounts must be non-negative integers in minor units',
    );
  }
}

/** Totals by category for a performance calculation (all integer minor units). */
export interface PerformanceTotals {
  realizedIncomeMinor: number;
  realizedDisposalIncomeMinor: number;
  operatingExpensesMinor: number;
  acquisitionExpensesMinor: number;
  otherApprovedExpensesMinor: number;
  adjustmentsNetMinor: number;
  reserveAllocationsMinor: number;
  reserveReleasesMinor: number;
}

export interface PerformanceResult {
  realizedNetOperatingResultMinor: number;
  netRealizedResultMinor: number;
  reservesRetainedMinor: number;
}

/**
 * Pure, deterministic performance arithmetic. Reserve movements are reported
 * separately and are not treated as operating result; the policy decides how
 * much of the net realized result is retained or distributable.
 */
export function computePerformance(totals: PerformanceTotals): PerformanceResult {
  const realizedNetOperatingResultMinor =
    totals.realizedIncomeMinor +
    totals.realizedDisposalIncomeMinor -
    totals.operatingExpensesMinor -
    totals.acquisitionExpensesMinor -
    totals.otherApprovedExpensesMinor;
  const netRealizedResultMinor = realizedNetOperatingResultMinor + totals.adjustmentsNetMinor;
  return {
    realizedNetOperatingResultMinor,
    netRealizedResultMinor,
    reservesRetainedMinor: totals.reserveAllocationsMinor - totals.reserveReleasesMinor,
  };
}

export interface DistributionPolicyTerms {
  reserveBps: number;
  deductionBps: number;
  capMinor: number | null;
}

/**
 * Applies explicitly configured policy terms to a verified net realized result.
 * Integer arithmetic only. Returns 0 when the net result is not positive.
 */
export function computeDistributableAmount(
  netRealizedResultMinor: number,
  reserveReleasesMinor: number,
  reserveAllocationsMinor: number,
  terms: DistributionPolicyTerms,
): number {
  if (
    terms.reserveBps < 0 ||
    terms.deductionBps < 0 ||
    terms.reserveBps + terms.deductionBps > BPS_DENOMINATOR
  ) {
    throw new AccountingMathError(
      'INVALID_POLICY_TERMS',
      'Reserve and deduction basis points must not exceed 10000 in total',
    );
  }
  const base = netRealizedResultMinor + reserveReleasesMinor - reserveAllocationsMinor;
  if (base <= 0) {
    return 0;
  }
  const factor = BPS_DENOMINATOR - terms.reserveBps - terms.deductionBps;
  let distributable = Math.trunc((base * factor) / BPS_DENOMINATOR);
  if (terms.capMinor !== null && distributable > terms.capMinor) {
    distributable = terms.capMinor;
  }
  return distributable;
}

export interface ProRataParticipant {
  key: string;
  weight: number;
}

/**
 * Deterministic pro-rata allocation using the largest-remainder method:
 * floor share first, then leftover minor units to the largest remainders,
 * ties broken by ascending key. The result always reconciles to `totalMinor`
 * when at least one positive weight exists.
 */
export function distributeProRata(
  totalMinor: number,
  participants: ProRataParticipant[],
): Map<string, number> {
  assertNonNegativeMinor(totalMinor);
  const eligible = participants.filter((p) => Number.isInteger(p.weight) && p.weight > 0);
  const allocation = new Map<string, number>();
  if (eligible.length === 0 || totalMinor === 0) {
    return allocation;
  }
  const totalWeight = eligible.reduce((sum, p) => sum + p.weight, 0);
  if (totalWeight <= 0) {
    return allocation;
  }
  const remainders: Array<{ key: string; remainder: number }> = [];
  let allocated = 0;
  for (const participant of eligible) {
    const numerator = totalMinor * participant.weight;
    const share = Math.floor(numerator / totalWeight);
    allocation.set(participant.key, share);
    allocated += share;
    remainders.push({ key: participant.key, remainder: numerator % totalWeight });
  }
  remainders.sort((a, b) =>
    b.remainder === a.remainder ? a.key.localeCompare(b.key) : b.remainder - a.remainder,
  );
  let leftover = totalMinor - allocated;
  for (let index = 0; index < remainders.length && leftover > 0; index += 1) {
    const key = remainders[index].key;
    allocation.set(key, (allocation.get(key) ?? 0) + 1);
    leftover -= 1;
  }
  return allocation;
}

/** Direction-aware signed contribution of one financial entry to its category. */
export function signedEntryAmount(
  type: string,
  direction: FinancialEntryDirection,
  amountMinor: number,
): number {
  const sign = direction === FinancialEntryDirection.Credit ? 1 : -1;
  if (type === 'ADJUSTMENT') {
    return sign * amountMinor;
  }
  return sign * amountMinor;
}

export interface QuarterWindow {
  startDate: Date;
  endDate: Date;
}

/** Returns the UTC calendar-quarter window, or null when year/quarter are invalid. */
export function quarterWindow(year: number, quarter: number): QuarterWindow | null {
  if (!Number.isInteger(year) || year < 2000 || year > 9999) return null;
  if (!Number.isInteger(quarter) || quarter < 1 || quarter > 4) return null;
  const startMonth = (quarter - 1) * 3;
  const startDate = new Date(Date.UTC(year, startMonth, 1, 0, 0, 0, 0));
  const endDate = new Date(Date.UTC(year, startMonth + 3, 0, 23, 59, 59, 999));
  return { startDate, endDate };
}

/** True when [aStart, aEnd] and [bStart, bEnd] overlap (inclusive). */
export function rangesOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() <= bEnd.getTime() && bStart.getTime() <= aEnd.getTime();
}

/** Whole days between two timestamps, floored at zero. */
export function wholeDaysBetween(from: Date, to: Date): number {
  const diff = to.getTime() - from.getTime();
  if (diff <= 0) return 0;
  return Math.floor(diff / 86_400_000);
}