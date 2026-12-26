export enum AccountingPeriodStatus {
  Draft = 'DRAFT',
  Open = 'OPEN',
  UnderReview = 'UNDER_REVIEW',
  Closed = 'CLOSED',
  Cancelled = 'CANCELLED',
}

export const PERIOD_STATUS_TRANSITIONS: Record<AccountingPeriodStatus, AccountingPeriodStatus[]> = {
  [AccountingPeriodStatus.Draft]: [AccountingPeriodStatus.Open, AccountingPeriodStatus.Cancelled],
  [AccountingPeriodStatus.Open]: [
    AccountingPeriodStatus.UnderReview,
    AccountingPeriodStatus.Cancelled,
  ],
  [AccountingPeriodStatus.UnderReview]: [
    AccountingPeriodStatus.Open,
    AccountingPeriodStatus.Closed,
  ],
  [AccountingPeriodStatus.Closed]: [],
  [AccountingPeriodStatus.Cancelled]: [],
};

export function canTransitionPeriodStatus(
  from: AccountingPeriodStatus,
  to: AccountingPeriodStatus,
): boolean {
  return PERIOD_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}