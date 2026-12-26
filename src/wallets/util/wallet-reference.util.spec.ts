import {
  commissionCreditKey,
  commissionReversalKey,
  generatePayoutReference,
  generateRewardsAccountReference,
  generateRewardsTransactionReference,
  generateWalletReference,
  generateWalletTransactionReference,
  PAYOUT_REFERENCE_PATTERN,
  payoutReservationKey,
  payoutSettlementKey,
  REWARDS_ACCOUNT_REFERENCE_PATTERN,
  REWARDS_TRANSACTION_REFERENCE_PATTERN,
  WALLET_REFERENCE_PATTERN,
  WALLET_TRANSACTION_REFERENCE_PATTERN,
} from './wallet-reference.util';

describe('wallet and rewards references', () => {
  it('generates references matching their public patterns', () => {
    expect(WALLET_REFERENCE_PATTERN.test(generateWalletReference())).toBe(true);
    expect(WALLET_TRANSACTION_REFERENCE_PATTERN.test(generateWalletTransactionReference())).toBe(true);
    expect(PAYOUT_REFERENCE_PATTERN.test(generatePayoutReference())).toBe(true);
    expect(REWARDS_ACCOUNT_REFERENCE_PATTERN.test(generateRewardsAccountReference())).toBe(true);
    expect(REWARDS_TRANSACTION_REFERENCE_PATTERN.test(generateRewardsTransactionReference())).toBe(true);
  });

  it('generates unique references within a large sample', () => {
    const references = new Set(Array.from({ length: 500 }, () => generateWalletReference()));
    expect(references.size).toBe(500);
  });

  it('derives deterministic idempotency keys', () => {
    expect(commissionCreditKey('cmabc')).toBe('COMMISSION:CMABC:CREDIT');
    expect(commissionReversalKey('cmabc')).toBe('COMMISSION:CMABC:REVERSAL');
    expect(payoutReservationKey('poabc')).toBe('PAYOUT:POABC:RESERVATION');
    expect(payoutSettlementKey('poabc')).toBe('PAYOUT:POABC:SETTLEMENT');
  });
});