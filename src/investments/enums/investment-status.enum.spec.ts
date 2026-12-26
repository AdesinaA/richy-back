import {
  INVESTMENT_TRANSITIONS,
  InvestmentStatus,
  canTransitionInvestment,
  isTerminalInvestmentStatus,
} from './investment-status.enum';

describe('investment lifecycle transitions', () => {
  it('allows PENDING_PAYMENT to move to ACTIVE, FAILED or CANCELLED only', () => {
    expect(INVESTMENT_TRANSITIONS[InvestmentStatus.PendingPayment]).toEqual([
      InvestmentStatus.Active,
      InvestmentStatus.Failed,
      InvestmentStatus.Cancelled,
    ]);
    expect(canTransitionInvestment(InvestmentStatus.PendingPayment, InvestmentStatus.Active)).toBe(true);
    expect(canTransitionInvestment(InvestmentStatus.PendingPayment, InvestmentStatus.Failed)).toBe(true);
    expect(canTransitionInvestment(InvestmentStatus.PendingPayment, InvestmentStatus.Cancelled)).toBe(true);
    expect(canTransitionInvestment(InvestmentStatus.PendingPayment, InvestmentStatus.PendingPayment)).toBe(false);
  });

  it('treats ACTIVE, FAILED and CANCELLED as terminal', () => {
    for (const status of [InvestmentStatus.Active, InvestmentStatus.Failed, InvestmentStatus.Cancelled]) {
      expect(isTerminalInvestmentStatus(status)).toBe(true);
      for (const target of Object.values(InvestmentStatus)) {
        expect(canTransitionInvestment(status, target)).toBe(false);
      }
    }
  });

  it('never allows a failed or cancelled investment to become active', () => {
    expect(canTransitionInvestment(InvestmentStatus.Failed, InvestmentStatus.Active)).toBe(false);
    expect(canTransitionInvestment(InvestmentStatus.Cancelled, InvestmentStatus.Active)).toBe(false);
  });
});