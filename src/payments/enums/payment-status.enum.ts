export enum PaymentStatus {
  Pending = 'PENDING',
  Processing = 'PROCESSING',
  Succeeded = 'SUCCEEDED',
  Failed = 'FAILED',
  Cancelled = 'CANCELLED',
  Refunded = 'REFUNDED',
  PartiallyRefunded = 'PARTIALLY_REFUNDED',
  Disputed = 'DISPUTED',
}

export const PAYMENT_STATUSES: PaymentStatus[] = [
  PaymentStatus.Pending,
  PaymentStatus.Processing,
  PaymentStatus.Succeeded,
  PaymentStatus.Failed,
  PaymentStatus.Cancelled,
  PaymentStatus.Refunded,
  PaymentStatus.PartiallyRefunded,
  PaymentStatus.Disputed,
];

/**
 * Permitted payment state transitions. The table is the single authority for
 * what may follow what:
 * - A FAILED or CANCELLED payment can never move back to SUCCEEDED through an
 *   ordinary transition; a late provider confirmation is a reconciliation
 *   case, not a status edit.
 * - SUCCEEDED is terminal except for refunds and disputes, which always keep
 *   the original record and its history.
 */
export const PAYMENT_TRANSITIONS: Record<PaymentStatus, PaymentStatus[]> = {
  [PaymentStatus.Pending]: [
    PaymentStatus.Processing,
    PaymentStatus.Succeeded,
    PaymentStatus.Failed,
    PaymentStatus.Cancelled,
  ],
  [PaymentStatus.Processing]: [PaymentStatus.Succeeded, PaymentStatus.Failed, PaymentStatus.Cancelled],
  [PaymentStatus.Succeeded]: [
    PaymentStatus.Refunded,
    PaymentStatus.PartiallyRefunded,
    PaymentStatus.Disputed,
  ],
  [PaymentStatus.Failed]: [],
  [PaymentStatus.Cancelled]: [],
  [PaymentStatus.Refunded]: [],
  [PaymentStatus.PartiallyRefunded]: [PaymentStatus.Refunded, PaymentStatus.Disputed],
  [PaymentStatus.Disputed]: [PaymentStatus.Succeeded, PaymentStatus.Refunded, PaymentStatus.PartiallyRefunded],
};

export function canTransitionPayment(from: PaymentStatus, to: PaymentStatus): boolean {
  return PAYMENT_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Statuses that count as a settled (money received) payment. */
export const SETTLED_PAYMENT_STATUSES: PaymentStatus[] = [
  PaymentStatus.Succeeded,
  PaymentStatus.PartiallyRefunded,
];

/** Statuses that remain open for reconciliation. */
export const OPEN_PAYMENT_STATUSES: PaymentStatus[] = [PaymentStatus.Pending, PaymentStatus.Processing];

/** Terminal failure statuses. */
export const FAILED_PAYMENT_STATUSES: PaymentStatus[] = [PaymentStatus.Failed, PaymentStatus.Cancelled];