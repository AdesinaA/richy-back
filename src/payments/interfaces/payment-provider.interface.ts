import type { PaymentStatus } from '../enums/payment-status.enum';
import type { PaymentType } from '../enums/payment-type.enum';

/** DI token for the configured payment provider adapter. */
export const PAYMENT_PROVIDER = 'PAYMENT_PROVIDER';

/**
 * Provider-independent description of an initiated payment. The server builds
 * this object from its own records; the client never supplies amount, currency
 * or type.
 */
export interface PaymentInitiationRequest {
  paymentReference: string;
  memberId: string;
  amountMinor: number;
  currency: string;
  paymentType: PaymentType;
  description: string;
  /** Where the provider should send the payer back to (informational only). */
  returnUrl?: string;
}

/** Result of initiating a payment with a provider. */
export interface PaymentInitiationResult {
  status: PaymentStatus;
  /** Provider-side transaction reference, if one exists at initiation time. */
  providerTransactionReference: string | null;
  /** Hosted checkout URL the client may redirect the payer to. */
  checkoutUrl: string | null;
  /** Non-sensitive provider metadata (safely persisted). */
  metadata?: Record<string, string | number | boolean | null>;
}

export interface ProviderVerificationRequest {
  paymentReference: string;
  providerTransactionReference: string | null;
}

/** Provider answer to a verification or status query. */
export interface ProviderPaymentSnapshot {
  status: PaymentStatus;
  providerTransactionReference: string | null;
  amountMinor: number | null;
  currency: string | null;
  paymentType: PaymentType | null;
  memberId: string | null;
  /** Non-sensitive provider metadata. Never includes secrets or credentials. */
  metadata?: Record<string, string | number | boolean | null>;
}

/** A provider webhook event after authenticity verification. */
export interface ProviderWebhookEvent {
  eventId: string;
  eventType: string;
  paymentReference: string | null;
  providerTransactionReference: string | null;
  status: PaymentStatus | null;
  amountMinor: number | null;
  currency: string | null;
  paymentType: PaymentType | null;
  memberId: string | null;
  /** Provider event timestamp when available. */
  occurredAt: Date | null;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface ProviderRefundRequest {
  paymentReference: string;
  providerTransactionReference: string | null;
  amountMinor: number;
  reason?: string;
}

export interface ProviderRefundResult {
  status: PaymentStatus;
  refundReference: string | null;
  metadata?: Record<string, string | number | boolean | null>;
}

/**
 * Payment provider adapter contract. Membership, authentication, genealogy
 * and binary placement only ever depend on this interface (through the
 * verification service), never on a gateway SDK.
 */
export interface PaymentProvider {
  /** Stable provider identifier persisted on payment records (e.g. `paystack`). */
  readonly name: string;
  /** True only when the adapter is fully configured and may serve live traffic. */
  readonly live: boolean;

  initiatePayment(request: PaymentInitiationRequest): Promise<PaymentInitiationResult>;
  verifyPayment(request: ProviderVerificationRequest): Promise<ProviderPaymentSnapshot>;
  getPaymentStatus(request: ProviderVerificationRequest): Promise<ProviderPaymentSnapshot>;

  /**
   * Verifies webhook authenticity and maps the payload to a trusted event.
   * Must reject unsigned or tampered payloads (throw an Error).
   */
  verifyWebhook(request: ProviderWebhookRequest): Promise<ProviderWebhookEvent>;

  refundPayment(request: ProviderRefundRequest): Promise<ProviderRefundResult>;
}

export interface ProviderWebhookRequest {
  /** Raw request body exactly as received (needed for signature checks). */
  rawBody: string;
  /** Lower-cased header lookup. */
  headers: Record<string, string | string[] | undefined>;
}