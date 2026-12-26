/** Canonical payment types that the server knows about. */
import { PaymentType } from './enums/payment-type.enum';

/**
 * Server-controlled prices. Every payment amount is derived from this table,
 * never from client input.
 */
export interface RegistrationFeePrice {
  amountMinor: number;
  currency: string;
}

export const REGISTRATION_FEE_PAYMENT_TYPE = PaymentType.MembershipRegistration;

/** Maximum allowed registration fee in minor units (USD 10,000) — sanity bound. */
export const MAX_REGISTRATION_FEE_MINOR = 1_000_000;