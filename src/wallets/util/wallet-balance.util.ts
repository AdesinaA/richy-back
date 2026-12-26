import {
  WalletTransactionType,
} from '../enums/wallet-transaction-type.enum';

/** Balance columns of a cash wallet, all integer minor units. */
export interface WalletBalances {
  availableMinor: number;
  reservedMinor: number;
  totalCreditedMinor: number;
  totalDebitedMinor: number;
}

export type WalletBalanceErrorCode =
  | 'INVALID_WALLET_AMOUNT'
  | 'INSUFFICIENT_AVAILABLE_BALANCE'
  | 'INSUFFICIENT_RESERVED_BALANCE';

export class WalletBalanceError extends Error {
  constructor(readonly code: WalletBalanceErrorCode, message: string) {
    super(message);
    this.name = 'WalletBalanceError';
  }
}

/** Delta applied to each balance column by one ledger entry. */
export interface WalletDelta {
  availableMinor: number;
  reservedMinor: number;
  totalCreditedMinor: number;
  totalDebitedMinor: number;
  /** Column that must hold at least `amountMinor` before the entry is applied. */
  requires: 'availableMinor' | 'reservedMinor' | null;
}

export function assertPositiveMinor(amountMinor: number): void {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw new WalletBalanceError(
      'INVALID_WALLET_AMOUNT',
      'Wallet amounts must be positive integers in minor units',
    );
  }
}

export function walletDelta(type: WalletTransactionType, amountMinor: number): WalletDelta {
  assertPositiveMinor(amountMinor);
  switch (type) {
    case WalletTransactionType.CommissionCredit:
 case WalletTransactionType.InvestmentDistributionCredit:
    case WalletTransactionType.AdminCredit:
      return {
        availableMinor: amountMinor,
        reservedMinor: 0,
        totalCreditedMinor: amountMinor,
        totalDebitedMinor: 0,
        requires: null,
      };
    case WalletTransactionType.AdminDebit:
    case WalletTransactionType.Reversal:
      return {
        availableMinor: -amountMinor,
        reservedMinor: 0,
        totalCreditedMinor: 0,
        totalDebitedMinor: amountMinor,
        requires: 'availableMinor',
      };
    case WalletTransactionType.PayoutReservation:
      return {
        availableMinor: -amountMinor,
        reservedMinor: amountMinor,
        totalCreditedMinor: 0,
        totalDebitedMinor: 0,
        requires: 'availableMinor',
      };
    case WalletTransactionType.PayoutRelease:
      return {
        availableMinor: amountMinor,
        reservedMinor: -amountMinor,
        totalCreditedMinor: 0,
        totalDebitedMinor: 0,
        requires: 'reservedMinor',
      };
    case WalletTransactionType.PayoutSettlement:
      return {
        availableMinor: 0,
        reservedMinor: -amountMinor,
        totalCreditedMinor: 0,
        totalDebitedMinor: amountMinor,
        requires: 'reservedMinor',
      };
    default:
      throw new WalletBalanceError(
        'INVALID_WALLET_AMOUNT',
        `Unsupported wallet transaction type: ${String(type)}`,
      );
  }
}

/**
 * Pure balance transition. Never permits a negative available or reserved
 * balance and never touches reserved funds for spending entries.
 */
export function applyWalletTransaction(
  balances: WalletBalances,
  type: WalletTransactionType,
  amountMinor: number,
): WalletBalances {
  const delta = walletDelta(type, amountMinor);
  if (delta.requires === 'availableMinor' && balances.availableMinor < amountMinor) {
    throw new WalletBalanceError(
      'INSUFFICIENT_AVAILABLE_BALANCE',
      'Insufficient available wallet balance',
    );
  }
  if (delta.requires === 'reservedMinor' && balances.reservedMinor < amountMinor) {
    throw new WalletBalanceError(
      'INSUFFICIENT_RESERVED_BALANCE',
      'Insufficient reserved wallet balance',
    );
  }
  const next: WalletBalances = {
    availableMinor: balances.availableMinor + delta.availableMinor,
    reservedMinor: balances.reservedMinor + delta.reservedMinor,
    totalCreditedMinor: balances.totalCreditedMinor + delta.totalCreditedMinor,
    totalDebitedMinor: balances.totalDebitedMinor + delta.totalDebitedMinor,
  };
  if (next.availableMinor < 0 || next.reservedMinor < 0) {
    throw new WalletBalanceError(
      'INSUFFICIENT_AVAILABLE_BALANCE',
      'Wallet balances can never become negative',
    );
  }
  return next;
}

/** Reconstructs the previous balances from the new balances and the applied entry. */
export function previousWalletBalances(
  next: WalletBalances,
  type: WalletTransactionType,
  amountMinor: number,
): WalletBalances {
  const delta = walletDelta(type, amountMinor);
  return {
    availableMinor: next.availableMinor - delta.availableMinor,
    reservedMinor: next.reservedMinor - delta.reservedMinor,
    totalCreditedMinor: next.totalCreditedMinor - delta.totalCreditedMinor,
    totalDebitedMinor: next.totalDebitedMinor - delta.totalDebitedMinor,
  };
}