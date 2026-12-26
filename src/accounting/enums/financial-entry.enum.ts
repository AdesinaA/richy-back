/** Phase 8 — immutable project financial ledger enums. */
export enum FinancialEntryType {
  RealizedIncome = 'REALIZED_INCOME',
  OperatingExpense = 'OPERATING_EXPENSE',
  AcquisitionExpense = 'ACQUISITION_EXPENSE',
  DisposalIncome = 'DISPOSAL_INCOME',
  Adjustment = 'ADJUSTMENT',
  ReserveAllocation = 'RESERVE_ALLOCATION',
  ReserveRelease = 'RESERVE_RELEASE',
}

export enum FinancialEntryDirection {
  Credit = 'CREDIT',
  Debit = 'DEBIT',
}

export enum FinancialEntryStatus {
  Pending = 'PENDING',
  Approved = 'APPROVED',
  Rejected = 'REJECTED',
}

/**
 * Direction implied by each entry type. Only ADJUSTMENT accepts an explicit
 * direction (increase or decrease); every other type is fixed.
 */
export const FINANCIAL_ENTRY_DEFAULT_DIRECTION: Record<
  FinancialEntryType,
  FinancialEntryDirection | null
> = {
  [FinancialEntryType.RealizedIncome]: FinancialEntryDirection.Credit,
  [FinancialEntryType.OperatingExpense]: FinancialEntryDirection.Debit,
  [FinancialEntryType.AcquisitionExpense]: FinancialEntryDirection.Debit,
  [FinancialEntryType.DisposalIncome]: FinancialEntryDirection.Credit,
  [FinancialEntryType.Adjustment]: null,
  [FinancialEntryType.ReserveAllocation]: FinancialEntryDirection.Debit,
  [FinancialEntryType.ReserveRelease]: FinancialEntryDirection.Credit,
};