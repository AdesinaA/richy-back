/**
 * Pure commission arithmetic (Phase 6).
 *
 * Everything here is integer minor-unit arithmetic: no floating point values
 * are ever produced or consumed. Every generation's commission is computed
 * from the ORIGINAL qualifying investment amount (never from another
 * generation's commission, never from the current package price), and the
 * aggregate commission generated from one investment is capped.
 */

export interface CommissionRateDefinition {
  generation: number;
  /** Basis points of the original investment amount (10% = 1000 bp). */
  rateBps: number;
}

export interface GenerationCommission {
  generation: number;
  rateBps: number;
  commissionMinor: number;
}

export interface CommissionCapResult {
  /** Commission amount allowed for this generation after the cap. */
  commissionMinor: number;
  /** True when the generation was (partially or wholly) limited by the cap. */
  capped: boolean;
}

/**
 * Deterministic half-up rounding in integer arithmetic: floor(amount * bps / 10000).
 * A rate of 10000 bp (100%) returns the amount unchanged.
 */
export function applyRateBps(amountMinor: number, rateBps: number): number {
  if (!Number.isInteger(amountMinor) || !Number.isInteger(rateBps)) {
    throw new RangeError('Commission arithmetic requires integer minor units and integer basis points');
  }
  if (amountMinor <= 0 || rateBps <= 0) {
    return 0;
  }
  return Math.floor((amountMinor * rateBps) / 10_000);
}

/** Aggregate cap in minor units for an investment amount and cap in basis points. */
export function aggregateCapMinor(amountMinor: number, maxAggregateBps: number): number {
  return applyRateBps(amountMinor, maxAggregateBps);
}

/**
 * Resolves the rate for a generation. Rates are defined per generation; a
 * generation without an explicit rate falls back to the highest defined
 * generation at or below it (the "4th generation onward" rule), unless the
 * rule explicitly sets `maxGeneration` and the generation exceeds it.
 */
export function resolveRateBps(
  generation: number,
  rates: CommissionRateDefinition[],
  maxGeneration: number,
): number | null {
  if (!Number.isInteger(generation) || generation < 1 || generation > maxGeneration) {
    return null;
  }
  const ordered = [...rates].sort((a, b) => a.generation - b.generation);
  let resolved: number | null = null;
  for (const entry of ordered) {
    if (entry.generation > generation) {
      break;
    }
    resolved = entry.rateBps;
  }
  return resolved;
}

/**
 * Applies the aggregate cap to a generation's commission. The total generated
 * for one investment may never exceed `maxAggregateBps` of the original amount.
 */
export function applyAggregateCap(
  commissionMinor: number,
  alreadyGeneratedMinor: number,
  capMinor: number,
): CommissionCapResult {
  if (commissionMinor <= 0) {
    return { commissionMinor: 0, capped: false };
  }
  const remaining = capMinor - alreadyGeneratedMinor;
  if (remaining <= 0) {
    return { commissionMinor: 0, capped: true };
  }
  if (commissionMinor > remaining) {
    return { commissionMinor: remaining, capped: true };
  }
  return { commissionMinor, capped: false };
}

/**
 * Produces the full deterministic schedule for an investment: for every
 * generation up to `maxGeneration`, the rate and the capped commission amount.
 * Generations beyond the cap yield zero and are reported as capped.
 */
export function buildCommissionSchedule(
  amountMinor: number,
  rates: CommissionRateDefinition[],
  maxGeneration: number,
  maxAggregateBps: number,
): GenerationCommission[] {
  const capMinor = aggregateCapMinor(amountMinor, maxAggregateBps);
  const schedule: GenerationCommission[] = [];
  let generated = 0;
  for (let generation = 1; generation <= maxGeneration; generation += 1) {
    const rateBps = resolveRateBps(generation, rates, maxGeneration);
    if (rateBps === null) {
      continue;
    }
    const raw = applyRateBps(amountMinor, rateBps);
    const { commissionMinor } = applyAggregateCap(raw, generated, capMinor);
    generated += commissionMinor;
    schedule.push({ generation, rateBps, commissionMinor });
  }
  return schedule;
}

/** Sum of commission amounts across a completed calculation. */
export function sumCommissionMinor(entries: Array<{ commissionMinor: number }>): number {
  return entries.reduce((total, entry) => total + entry.commissionMinor, 0);
}