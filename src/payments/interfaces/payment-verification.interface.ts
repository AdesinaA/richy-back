import type { ProviderPaymentSnapshot } from './payment-provider.interface';

/**
 * Outcome of verifying a provider snapshot against the server-side payment
 * record. `mismatch` never changes payment state; it is recorded for audit and
 * reconciliation.
 */
export type VerificationOutcome = 'applied' | 'already_applied' | 'mismatch' | 'not_found';

export interface VerificationResult {
  outcome: VerificationOutcome;
  paymentReference: string;
  /** Machine-readable reason for `mismatch` results. */
  mismatchReason?: string;
  /** Provider evidence captured for the payment record (non-sensitive). */
  evidence?: ProviderPaymentSnapshot;
}