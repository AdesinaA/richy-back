import { PaymentType } from './enums/payment-type.enum';
import type { ProviderPaymentSnapshot } from './interfaces/payment-provider.interface';
import { validateProviderSnapshot, type PaymentExpectation } from './payment-verification.util';

const payment: PaymentExpectation = {
  amountMinor: 3000,
  currency: 'USD',
  memberPublicId: 'RKTESTMEMBER',
  paymentType: PaymentType.MembershipRegistration,
  providerTransactionReference: 'TX-1',
};

const fee = { amountMinor: 3000, currency: 'USD' };

const snapshot = (overrides: Partial<ProviderPaymentSnapshot> = {}): ProviderPaymentSnapshot => ({
  status: 'SUCCEEDED' as ProviderPaymentSnapshot['status'],
  providerTransactionReference: 'TX-1',
  amountMinor: 3000,
  currency: 'USD',
  paymentType: PaymentType.MembershipRegistration,
  memberId: 'RKTESTMEMBER',
  ...overrides,
});

describe('provider snapshot validation', () => {
  it('accepts a snapshot that matches the payment record and configured fee', () => {
    expect(validateProviderSnapshot(payment, snapshot(), fee)).toBeNull();
    expect(
      validateProviderSnapshot({ ...payment, providerTransactionReference: null }, snapshot(), fee),
    ).toBeNull();
  });

 it('uses the stored payment amount when no configured fee applies (investment payments)', () => {
 expect(validateProviderSnapshot(payment, snapshot(), null)).toBeNull();
 expect(validateProviderSnapshot(payment, snapshot({ amountMinor: 2999 }), null)).toBe('AMOUNT_MISMATCH');
 expect(validateProviderSnapshot(payment, snapshot({ currency: 'NGN' }), null)).toBe('CURRENCY_MISMATCH');
 });

  it('rejects a wrong amount', () => {
    expect(validateProviderSnapshot(payment, snapshot({ amountMinor: 2999 }), fee)).toBe('AMOUNT_MISMATCH');
    expect(validateProviderSnapshot(payment, snapshot({ amountMinor: null }), fee)).toBe('AMOUNT_MISMATCH');
    // A configured fee change invalidates evidence for the old amount.
    expect(validateProviderSnapshot(payment, snapshot(), { amountMinor: 4000, currency: 'USD' })).toBe(
      'AMOUNT_MISMATCH',
    );
  });

  it('rejects a wrong currency', () => {
    expect(validateProviderSnapshot(payment, snapshot({ currency: 'NGN' }), fee)).toBe('CURRENCY_MISMATCH');
    expect(validateProviderSnapshot(payment, snapshot({ currency: null }), fee)).toBe('CURRENCY_MISMATCH');
  });

  it('rejects a wrong member, payment type or incomplete evidence', () => {
    expect(validateProviderSnapshot(payment, snapshot({ memberId: 'RKOTHER' }), fee)).toBe('MEMBER_MISMATCH');
    expect(
      validateProviderSnapshot(payment, snapshot({ paymentType: 'INVESTMENT_DEPOSIT' as never }), fee),
    ).toBe('PAYMENT_TYPE_MISMATCH');
    expect(validateProviderSnapshot(payment, snapshot({ memberId: null }), fee)).toBe(
      'INCOMPLETE_PROVIDER_EVIDENCE',
    );
    expect(validateProviderSnapshot(payment, snapshot({ paymentType: null }), fee)).toBe(
      'INCOMPLETE_PROVIDER_EVIDENCE',
    );
  });

  it('rejects a missing or different provider transaction reference', () => {
    expect(validateProviderSnapshot(payment, snapshot({ providerTransactionReference: null }), fee)).toBe(
      'PROVIDER_REFERENCE_MISSING',
    );
    expect(validateProviderSnapshot(payment, snapshot({ providerTransactionReference: 'TX-2' }), fee)).toBe(
      'PROVIDER_REFERENCE_MISMATCH',
    );
  });
});