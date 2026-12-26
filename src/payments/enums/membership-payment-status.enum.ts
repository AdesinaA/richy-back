/**
 * Membership payment eligibility, derived from the payment records (the
 * financial source of truth):
 * - UNPAID: no payment on record (or the latest attempt failed/cancelled).
 * - PAYMENT_PENDING: an initiation exists and awaits trusted confirmation.
 * - PAID: a verified $30 registration payment succeeded.
 * - REFUNDED: the registration payment was refunded in full.
 * - DISPUTED: the registration payment is under dispute.
 *
 * Only PAID grants network eligibility, and only while the account status is
 * ACTIVE or PENDING_VERIFICATION. Email verification is independent.
 */
export enum MembershipPaymentStatus {
  Unpaid = 'UNPAID',
  PaymentPending = 'PAYMENT_PENDING',
  Paid = 'PAID',
  Refunded = 'REFUNDED',
  Disputed = 'DISPUTED',
}

export const MEMBERSHIP_PAYMENT_STATUSES: MembershipPaymentStatus[] =
  Object.values(MembershipPaymentStatus);

/** Membership payment states that allow sponsoring and binary enrolment. */
export const ELIGIBLE_MEMBERSHIP_PAYMENT_STATUSES: MembershipPaymentStatus[] = [
  MembershipPaymentStatus.Paid,
];