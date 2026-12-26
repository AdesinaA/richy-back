/**
 * Wallet ledger transaction types (Phase 7). Cash balances are always integer
 * minor units; the type determines how the balance columns move (see
 * `wallet-balance.util.ts`).
 *
 * COMMISSION_CREDIT   an APPROVED commission is credited to available balance
 * INVESTMENT_DISTRIBUTION_CREDIT an APPROVED distribution entitlement is credited to available balance (Phase 8; never a commission)
 * PAYOUT_RESERVATION  amount moves from available to reserved
 * PAYOUT_SETTLEMENT   reserved amount leaves the wallet (externally settled)
 * PAYOUT_RELEASE      reserved amount returns to available
 * ADMIN_CREDIT        audited administrative credit (mandatory reason)
 * ADMIN_DEBIT         audited administrative debit (mandatory reason)
 * REVERSAL            compensating entry against a previously credited amount
 */
export enum WalletTransactionType {
  CommissionCredit = 'COMMISSION_CREDIT',
 InvestmentDistributionCredit = 'INVESTMENT_DISTRIBUTION_CREDIT',
  PayoutReservation = 'PAYOUT_RESERVATION',
  PayoutSettlement = 'PAYOUT_SETTLEMENT',
  PayoutRelease = 'PAYOUT_RELEASE',
  AdminCredit = 'ADMIN_CREDIT',
  AdminDebit = 'ADMIN_DEBIT',
  Reversal = 'REVERSAL',
}

export enum WalletTransactionDirection {
  Credit = 'CREDIT',
  Debit = 'DEBIT',
  Transfer = 'TRANSFER',
}

export const WALLET_TRANSACTION_DIRECTIONS: Record<
  WalletTransactionType,
  WalletTransactionDirection
> = {
  [WalletTransactionType.CommissionCredit]: WalletTransactionDirection.Credit,
 [WalletTransactionType.InvestmentDistributionCredit]: WalletTransactionDirection.Credit,
  [WalletTransactionType.PayoutReservation]: WalletTransactionDirection.Transfer,
  [WalletTransactionType.PayoutSettlement]: WalletTransactionDirection.Debit,
  [WalletTransactionType.PayoutRelease]: WalletTransactionDirection.Transfer,
  [WalletTransactionType.AdminCredit]: WalletTransactionDirection.Credit,
  [WalletTransactionType.AdminDebit]: WalletTransactionDirection.Debit,
  [WalletTransactionType.Reversal]: WalletTransactionDirection.Debit,
};

/** Currencies the cash wallet is allowed to hold. USD only for Phase 7. */
export const SUPPORTED_WALLET_CURRENCIES = ['USD'] as const;

export function isSupportedWalletCurrency(currency: string): boolean {
  return (SUPPORTED_WALLET_CURRENCIES as readonly string[]).includes(
    currency.trim().toUpperCase(),
  );
}