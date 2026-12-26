/**
 * Investment lifecycle statuses (Phase 5).
 *
 * Only a trusted backend-side payment verification may move an investment
 * from PENDING_PAYMENT to ACTIVE. FAILED and CANCELLED are terminal in this
 * phase: an investment that never received a verified payment can never be
 * activated by a later request.
 */
export enum InvestmentStatus {
  PendingPayment = 'PENDING_PAYMENT',
  Active = 'ACTIVE',
  Failed = 'FAILED',
  Cancelled = 'CANCELLED',
}

export const INVESTMENT_STATUSES: InvestmentStatus[] = [
  InvestmentStatus.PendingPayment,
  InvestmentStatus.Active,
  InvestmentStatus.Failed,
  InvestmentStatus.Cancelled,
];

/** Terminal statuses: no transition leaves these values. */
export const TERMINAL_INVESTMENT_STATUSES: InvestmentStatus[] = [
  InvestmentStatus.Active,
  InvestmentStatus.Failed,
  InvestmentStatus.Cancelled,
];

/** Explicit, audited transition table for the investment lifecycle. */
export const INVESTMENT_TRANSITIONS: Record<InvestmentStatus, InvestmentStatus[]> = {
  [InvestmentStatus.PendingPayment]: [
    InvestmentStatus.Active,
    InvestmentStatus.Failed,
    InvestmentStatus.Cancelled,
  ],
  [InvestmentStatus.Active]: [],
  [InvestmentStatus.Failed]: [],
  [InvestmentStatus.Cancelled]: [],
};

export function canTransitionInvestment(from: InvestmentStatus, to: InvestmentStatus): boolean {
  return INVESTMENT_TRANSITIONS[from]?.includes(to) ?? false;
}

export function isTerminalInvestmentStatus(status: InvestmentStatus): boolean {
  return TERMINAL_INVESTMENT_STATUSES.includes(status);
}