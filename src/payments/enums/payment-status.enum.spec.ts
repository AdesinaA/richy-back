import {
  canTransitionPayment,
  PAYMENT_STATUSES,
  PAYMENT_TRANSITIONS,
  PaymentStatus,
} from './payment-status.enum';

describe('payment status transitions', () => {
  it('allows every documented transition', () => {
    expect(canTransitionPayment(PaymentStatus.Pending, PaymentStatus.Processing)).toBe(true);
    expect(canTransitionPayment(PaymentStatus.Pending, PaymentStatus.Succeeded)).toBe(true);
    expect(canTransitionPayment(PaymentStatus.Pending, PaymentStatus.Failed)).toBe(true);
    expect(canTransitionPayment(PaymentStatus.Processing, PaymentStatus.Succeeded)).toBe(true);
    expect(canTransitionPayment(PaymentStatus.Processing, PaymentStatus.Failed)).toBe(true);
    expect(canTransitionPayment(PaymentStatus.Succeeded, PaymentStatus.Refunded)).toBe(true);
    expect(canTransitionPayment(PaymentStatus.Succeeded, PaymentStatus.PartiallyRefunded)).toBe(true);
    expect(canTransitionPayment(PaymentStatus.Succeeded, PaymentStatus.Disputed)).toBe(true);
    expect(canTransitionPayment(PaymentStatus.PartiallyRefunded, PaymentStatus.Refunded)).toBe(true);
    expect(canTransitionPayment(PaymentStatus.Disputed, PaymentStatus.Succeeded)).toBe(true);
  });

  it('never lets a failed or cancelled payment become successful again', () => {
    expect(canTransitionPayment(PaymentStatus.Failed, PaymentStatus.Succeeded)).toBe(false);
    expect(canTransitionPayment(PaymentStatus.Cancelled, PaymentStatus.Succeeded)).toBe(false);
    expect(PAYMENT_TRANSITIONS[PaymentStatus.Failed]).toEqual([]);
    expect(PAYMENT_TRANSITIONS[PaymentStatus.Cancelled]).toEqual([]);
  });

  it('never lets a settled payment go back to pending or processing', () => {
    expect(canTransitionPayment(PaymentStatus.Succeeded, PaymentStatus.Pending)).toBe(false);
    expect(canTransitionPayment(PaymentStatus.Succeeded, PaymentStatus.Processing)).toBe(false);
    expect(canTransitionPayment(PaymentStatus.Succeeded, PaymentStatus.Failed)).toBe(false);
    expect(canTransitionPayment(PaymentStatus.Refunded, PaymentStatus.Succeeded)).toBe(false);
  });

  it('defines a transition list for every status', () => {
    for (const status of PAYMENT_STATUSES) {
      expect(Array.isArray(PAYMENT_TRANSITIONS[status])).toBe(true);
    }
  });
});