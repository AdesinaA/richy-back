import {
  aggregateCapMinor,
  applyAggregateCap,
  applyRateBps,
  buildCommissionSchedule,
  resolveRateBps,
  sumCommissionMinor,
} from './commission-calculation.util';

/** The proposed Phase 6 schedule: 10% / 5% / 5% / 1% onward, capped at 30%. */
const PROPOSED_RATES = [
  { generation: 1, rateBps: 1000 },
  { generation: 2, rateBps: 500 },
  { generation: 3, rateBps: 500 },
  { generation: 4, rateBps: 100 },
];
const PROPOSED_MAX_GENERATION = 13;
const PROPOSED_CAP_BPS = 3000;

describe('commission arithmetic utilities', () => {
  it('applies generation rates as integer basis points of the original amount', () => {
    expect(resolveRateBps(1, PROPOSED_RATES, PROPOSED_MAX_GENERATION)).toBe(1000);
    expect(resolveRateBps(2, PROPOSED_RATES, PROPOSED_MAX_GENERATION)).toBe(500);
    expect(resolveRateBps(3, PROPOSED_RATES, PROPOSED_MAX_GENERATION)).toBe(500);
    expect(resolveRateBps(4, PROPOSED_RATES, PROPOSED_MAX_GENERATION)).toBe(100);
    expect(resolveRateBps(13, PROPOSED_RATES, PROPOSED_MAX_GENERATION)).toBe(100);
    // Beyond the configured maximum generation there is no rate at all.
    expect(resolveRateBps(14, PROPOSED_RATES, PROPOSED_MAX_GENERATION)).toBeNull();
  });

  it('calculates generation one at 10%, two at 5%, three at 5% and four onward at 1%', () => {
    const amount = 25_000;
    expect(applyRateBps(amount, 1000)).toBe(2_500);
    expect(applyRateBps(amount, 500)).toBe(1_250);
    expect(applyRateBps(amount, 100)).toBe(250);
  });

  it('never calculates one generation from another generation’s commission', () => {
    const amount = 100_000;
    const gen1 = applyRateBps(amount, 1000);
    const gen2FromOriginal = applyRateBps(amount, 500);
    // 5% of the original 100000.00 is 5000.00 minor units, not 5% of 10000.00.
    expect(gen1).toBe(10_000);
    expect(gen2FromOriginal).toBe(5_000);
    expect(gen2FromOriginal).not.toBe(applyRateBps(gen1, 500));
  });

  it('rounds deterministically half-down in integer minor units (no floating point)', () => {
    // 333 minor units * 10% = 33.3 -> 33
    expect(applyRateBps(333, 1000)).toBe(33);
    // 999 * 5% = 49.95 -> 49
    expect(applyRateBps(999, 500)).toBe(49);
    // 5 * 1% = 0.05 -> 0
    expect(applyRateBps(5, 100)).toBe(0);
    // Repeated calls always produce the same integer.
    for (let i = 0; i < 5; i += 1) {
      expect(applyRateBps(12_345, 1000)).toBe(1_234);
    }
  });

  it('rejects non-integer arithmetic inputs', () => {
    expect(() => applyRateBps(100.5, 1000)).toThrow(RangeError);
    expect(() => applyRateBps(100, 10.5)).toThrow(RangeError);
  });

  it('enforces the 30% aggregate cap on a single investment', () => {
    const amount = 25_000;
    const cap = aggregateCapMinor(amount, PROPOSED_CAP_BPS);
    expect(cap).toBe(7_500);

    // Generations 1-3 consume 20% (5000.00); remaining headroom is 10% (2500.00).
    const generationsOneToThree = 2_500 + 1_250 + 1_250;
    expect(generationsOneToThree).toBe(5_000);
    expect(applyAggregateCap(250, generationsOneToThree, cap)).toEqual({
      commissionMinor: 250,
      capped: false,
    });
  });

  it('pays generations beyond the cap nothing and reports the cap as reached', () => {
    const amount = 25_000;
    const cap = aggregateCapMinor(amount, PROPOSED_CAP_BPS);
    expect(applyAggregateCap(250, cap, cap)).toEqual({ commissionMinor: 0, capped: true });
    expect(applyAggregateCap(250, cap + 1_000, cap)).toEqual({ commissionMinor: 0, capped: true });
  });

  it('partially caps a generation that would cross the aggregate cap', () => {
    const amount = 25_000;
    const cap = aggregateCapMinor(amount, PROPOSED_CAP_BPS);
    const already = 7_400;
    expect(applyAggregateCap(250, already, cap)).toEqual({ commissionMinor: 100, capped: true });
  });

  it('reaches exactly 30% at generation 13 for the proposed configuration', () => {
    const amount = 25_000;
    const schedule = buildCommissionSchedule(
      amount,
      PROPOSED_RATES,
      PROPOSED_MAX_GENERATION,
      PROPOSED_CAP_BPS,
    );
    expect(schedule).toHaveLength(13);
    expect(schedule[0]).toEqual({ generation: 1, rateBps: 1000, commissionMinor: 2_500 });
    expect(schedule[1]).toEqual({ generation: 2, rateBps: 500, commissionMinor: 1_250 });
    expect(schedule[2]).toEqual({ generation: 3, rateBps: 500, commissionMinor: 1_250 });
    expect(schedule.slice(3).every((entry) => entry.commissionMinor === 250)).toBe(true);
    expect(sumCommissionMinor(schedule)).toBe(7_500);
    expect(sumCommissionMinor(schedule)).toBe(aggregateCapMinor(amount, PROPOSED_CAP_BPS));
  });

  it('stops paying when the cap is reached earlier by a wider configuration', () => {
    const amount = 10_000;
    // Same rates but a 25% cap: generations 1-3 give 20%, generation 4 gives 1%,
    // then generations 5-8 give 1% each until the cap of 25% is reached.
    const schedule = buildCommissionSchedule(amount, PROPOSED_RATES, 20, 2500);
    const total = sumCommissionMinor(schedule);
    expect(total).toBe(2_500);
    const zeroed = schedule.filter((entry) => entry.commissionMinor === 0);
    expect(zeroed.length).toBeGreaterThan(0);
    expect(zeroed.every((entry) => entry.generation > 8)).toBe(true);
  });
});