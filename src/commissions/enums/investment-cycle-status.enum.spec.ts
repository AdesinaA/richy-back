import {
  INVESTMENT_CYCLE_TRANSITIONS,
  InvestmentCycleStatus,
  canTransitionCycle,
  isCycleApprovalEligible,
} from './investment-cycle-status.enum';

const WINDOW_START = new Date('2026-01-01T00:00:00.000Z');
const WINDOW_END = new Date('2026-03-31T23:59:59.000Z');
const DURING = new Date('2026-02-01T00:00:00.000Z');

describe('investment cycle lifecycle', () => {
  it('allows DRAFT to move to OPEN or CANCELLED only', () => {
    expect(INVESTMENT_CYCLE_TRANSITIONS[InvestmentCycleStatus.Draft]).toEqual([
      InvestmentCycleStatus.Open,
      InvestmentCycleStatus.Cancelled,
    ]);
    expect(canTransitionCycle(InvestmentCycleStatus.Draft, InvestmentCycleStatus.Closed)).toBe(false);
  });

  it('allows OPEN to close or be cancelled, and never to reopen', () => {
    expect(canTransitionCycle(InvestmentCycleStatus.Open, InvestmentCycleStatus.Closed)).toBe(true);
    expect(canTransitionCycle(InvestmentCycleStatus.Open, InvestmentCycleStatus.Cancelled)).toBe(true);
    expect(canTransitionCycle(InvestmentCycleStatus.Open, InvestmentCycleStatus.Draft)).toBe(false);
  });

  it('treats CLOSED and CANCELLED as terminal', () => {
    for (const status of [InvestmentCycleStatus.Closed, InvestmentCycleStatus.Cancelled]) {
      for (const target of Object.values(InvestmentCycleStatus)) {
        expect(canTransitionCycle(status, target)).toBe(false);
      }
    }
  });

  it('accepts approvals only in an OPEN cycle inside its date window', () => {
    expect(isCycleApprovalEligible(InvestmentCycleStatus.Open, WINDOW_START, WINDOW_END, DURING)).toBe(true);
    expect(isCycleApprovalEligible(InvestmentCycleStatus.Draft, WINDOW_START, WINDOW_END, DURING)).toBe(false);
    expect(isCycleApprovalEligible(InvestmentCycleStatus.Closed, WINDOW_START, WINDOW_END, DURING)).toBe(false);
    expect(isCycleApprovalEligible(InvestmentCycleStatus.Cancelled, WINDOW_START, WINDOW_END, DURING)).toBe(false);
  });

  it('rejects approvals outside the cycle window even when the cycle is OPEN', () => {
    expect(
      isCycleApprovalEligible(InvestmentCycleStatus.Open, WINDOW_START, WINDOW_END, new Date('2025-12-31T23:59:59.000Z')),
    ).toBe(false);
    expect(
      isCycleApprovalEligible(InvestmentCycleStatus.Open, WINDOW_START, WINDOW_END, new Date('2026-04-01T00:00:00.000Z')),
    ).toBe(false);
  });
});