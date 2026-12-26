import { WalletTransactionType } from '../enums/wallet-transaction-type.enum';
import {
  applyWalletTransaction,
  previousWalletBalances,
  WalletBalanceError,
  type WalletBalances,
} from './wallet-balance.util';

const empty: WalletBalances = {
  availableMinor: 0,
  reservedMinor: 0,
  totalCreditedMinor: 0,
  totalDebitedMinor: 0,
};

describe('wallet balance calculation', () => {
  it('credits available and lifetime credited balances', () => {
    const next = applyWalletTransaction(empty, WalletTransactionType.CommissionCredit, 2500);
    expect(next).toEqual({
      availableMinor: 2500,
      reservedMinor: 0,
      totalCreditedMinor: 2500,
      totalDebitedMinor: 0,
    });
    expect(previousWalletBalances(next, WalletTransactionType.CommissionCredit, 2500)).toEqual(empty);
  });

  it('moves funds between available and reserved on reservation, settlement and release', () => {
    const credited = applyWalletTransaction(empty, WalletTransactionType.AdminCredit, 5000);
    const reserved = applyWalletTransaction(
      credited,
      WalletTransactionType.PayoutReservation,
      2000,
    );
    expect(reserved).toEqual({
      availableMinor: 3000,
      reservedMinor: 2000,
      totalCreditedMinor: 5000,
      totalDebitedMinor: 0,
    });
    const settled = applyWalletTransaction(
      reserved,
      WalletTransactionType.PayoutSettlement,
      2000,
    );
    expect(settled).toEqual({
      availableMinor: 3000,
      reservedMinor: 0,
      totalCreditedMinor: 5000,
      totalDebitedMinor: 2000,
    });
    const released = applyWalletTransaction(
      reserved,
      WalletTransactionType.PayoutRelease,
      500,
    );
    expect(released.availableMinor).toBe(3500);
    expect(released.reservedMinor).toBe(1500);
    expect(released.totalDebitedMinor).toBe(0);
  });

  it('rejects negative available balances for debits and reversals', () => {
    const balances = applyWalletTransaction(empty, WalletTransactionType.AdminCredit, 100);
    expect(() =>
      applyWalletTransaction(balances, WalletTransactionType.AdminDebit, 101),
    ).toThrow(WalletBalanceError);
    expect(() =>
      applyWalletTransaction(balances, WalletTransactionType.Reversal, 101),
    ).toThrow(WalletBalanceError);
    expect(() =>
      applyWalletTransaction(balances, WalletTransactionType.PayoutReservation, 101),
    ).toThrow(WalletBalanceError);
  });

  it('never allows reserved funds to be spent or settled twice', () => {
    const balances = applyWalletTransaction(empty, WalletTransactionType.AdminCredit, 1000);
    const reserved = applyWalletTransaction(
      balances,
      WalletTransactionType.PayoutReservation,
      1000,
    );
    expect(reserved.availableMinor).toBe(0);
    // Available balance is zero: a debit cannot touch reserved funds.
    expect(() =>
      applyWalletTransaction(reserved, WalletTransactionType.AdminDebit, 1),
    ).toThrow(WalletBalanceError);
    // Settling more than reserved is impossible.
    expect(() =>
      applyWalletTransaction(reserved, WalletTransactionType.PayoutSettlement, 1001),
    ).toThrow(WalletBalanceError);
    const settled = applyWalletTransaction(reserved, WalletTransactionType.PayoutSettlement, 1000);
    expect(settled.reservedMinor).toBe(0);
    expect(settled.totalDebitedMinor).toBe(1000);
    expect(() =>
      applyWalletTransaction(settled, WalletTransactionType.PayoutRelease, 1),
    ).toThrow(WalletBalanceError);
  });

  it('rejects non-integer or non-positive amounts', () => {
    for (const amount of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        applyWalletTransaction(empty, WalletTransactionType.AdminCredit, amount),
      ).toThrow(WalletBalanceError);
    }
  });

  it('reconstructs previous balances for every transaction type', () => {
    const start: WalletBalances = {
      availableMinor: 10_000,
      reservedMinor: 4_000,
      totalCreditedMinor: 20_000,
      totalDebitedMinor: 6_000,
    };
    for (const type of Object.values(WalletTransactionType)) {
      const next = applyWalletTransaction(start, type, 1000);
      expect(previousWalletBalances(next, type, 1000)).toEqual(start);
    }
  });
});