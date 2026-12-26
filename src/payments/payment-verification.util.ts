import type { ProviderPaymentSnapshot } from './interfaces/payment-provider.interface';

/** Local payment facts a provider snapshot must agree with. */
export interface PaymentExpectation {
  amountMinor: number;
  currency: string;
  memberPublicId: string;
  paymentType: string;
  providerTransactionReference: string | null;
}

/**
 * Cross-checks a provider snapshot against the server-side payment record and,
 * when supplied, the configured price for the payment purpose (`null` for
 * investment payments, whose authoritative amount is the stored payment row).
 * Returns a machine-readable mismatch reason, or `null` when the evidence is
 * consistent and may be applied.
 */
export function validateProviderSnapshot(
  payment: PaymentExpectation,
  snapshot: ProviderPaymentSnapshot,
 expectedFee: { amountMinor: number; currency: string } | null,
): string | null {
  if (snapshot.amountMinor === null || snapshot.amountMinor !== payment.amountMinor) {
    return 'AMOUNT_MISMATCH';
  }
 if (expectedFee && snapshot.amountMinor !== expectedFee.amountMinor) {
    return 'AMOUNT_MISMATCH';
  }
  const currency = (snapshot.currency ?? '').toUpperCase();
 if (
 currency !== payment.currency.toUpperCase() ||
 (expectedFee !== null && currency !== expectedFee.currency.toUpperCase())
 ) {
    return 'CURRENCY_MISMATCH';
  }
  if (snapshot.memberId === null || snapshot.paymentType === null) {
    return 'INCOMPLETE_PROVIDER_EVIDENCE';
  }
  if (snapshot.memberId !== payment.memberPublicId) {
    return 'MEMBER_MISMATCH';
  }
  if (snapshot.paymentType !== payment.paymentType) {
    return 'PAYMENT_TYPE_MISMATCH';
  }
  if (!snapshot.providerTransactionReference) {
    return 'PROVIDER_REFERENCE_MISSING';
  }
  if (
    payment.providerTransactionReference &&
    payment.providerTransactionReference !== snapshot.providerTransactionReference
  ) {
    return 'PROVIDER_REFERENCE_MISMATCH';
  }
  return null;
}