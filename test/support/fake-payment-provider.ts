import { createHmac, timingSafeEqual } from 'node:crypto';
import { PaymentStatus } from '../../src/payments/enums/payment-status.enum';
import { PaymentType } from '../../src/payments/enums/payment-type.enum';
import type {
  PaymentInitiationRequest,
  PaymentInitiationResult,
  PaymentProvider,
  ProviderPaymentSnapshot,
  ProviderRefundRequest,
  ProviderRefundResult,
  ProviderVerificationRequest,
  ProviderWebhookEvent,
  ProviderWebhookRequest,
} from '../../src/payments/interfaces/payment-provider.interface';

/**
 * Test-only payment provider adapter. It lives under `test/` and is never
 * wired into the application module, so production has no way to produce a
 * simulated payment confirmation. Suites inject it through the
 * `PAYMENT_PROVIDER` token.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake';
  readonly live = true;

  /** Snapshot returned by the next verification/status call. */
  verification: ProviderPaymentSnapshot | null = null;
  /** When true, verification calls throw (simulates a provider outage). */
  verificationFails = false;
  initiateCalls = 0;

  private readonly webhookSecret = 'fake-provider-webhook-secret';
  private readonly maxSkewMs = 5 * 60_000;

  async initiatePayment(request: PaymentInitiationRequest): Promise<PaymentInitiationResult> {
    this.initiateCalls += 1;
    return {
      status: PaymentStatus.Pending,
      providerTransactionReference: `FAKE-TX-${request.paymentReference}`,
      checkoutUrl: `https://fake-payments.test/checkout/${request.paymentReference}`,
      metadata: { provider: 'fake' },
    };
  }

  async verifyPayment(request: ProviderVerificationRequest): Promise<ProviderPaymentSnapshot> {
    if (this.verificationFails) {
      throw new Error('fake provider unavailable');
    }
    if (!this.verification) {
      throw new Error('FakePaymentProvider: set `verification` before verifying');
    }
    return this.verification;
  }

  async getPaymentStatus(request: ProviderVerificationRequest): Promise<ProviderPaymentSnapshot> {
    return this.verifyPayment(request);
  }

  async verifyWebhook(request: ProviderWebhookRequest): Promise<ProviderWebhookEvent> {
    const signature = headerOf(request.headers, 'x-fake-signature');
    const timestamp = headerOf(request.headers, 'x-fake-timestamp');
    if (!signature || !timestamp) {
      throw new Error('missing signature headers');
    }
    const timestampMs = Number(timestamp);
    if (!Number.isFinite(timestampMs) || Math.abs(Date.now() - timestampMs) > this.maxSkewMs) {
      throw new Error('webhook timestamp outside the allowed window');
    }
    const expected = createHmac('sha256', this.webhookSecret)
      .update(`${timestamp}.${request.rawBody}`)
      .digest('hex');
    const provided = Buffer.from(signature, 'utf8');
    const expectedBuffer = Buffer.from(expected, 'utf8');
    if (provided.length !== expectedBuffer.length || !timingSafeEqual(provided, expectedBuffer)) {
      throw new Error('invalid webhook signature');
    }

    const payload = JSON.parse(request.rawBody) as Record<string, unknown>;
    return {
      eventId: String(payload.id),
      eventType: String(payload.event),
      paymentReference: typeof payload.paymentReference === 'string' ? payload.paymentReference : null,
      providerTransactionReference:
        typeof payload.providerTransactionReference === 'string'
          ? payload.providerTransactionReference
          : null,
      status: (payload.status as PaymentStatus | null) ?? null,
      amountMinor: typeof payload.amountMinor === 'number' ? payload.amountMinor : null,
      currency: typeof payload.currency === 'string' ? payload.currency : null,
      paymentType: (payload.paymentType as PaymentType | null) ?? null,
      memberId: typeof payload.memberId === 'string' ? payload.memberId : null,
      occurredAt: payload.occurredAt ? new Date(String(payload.occurredAt)) : null,
      metadata: { fake: true },
    };
  }

  async refundPayment(request: ProviderRefundRequest): Promise<ProviderRefundResult> {
    return {
      status: PaymentStatus.Refunded,
      refundReference: `FAKE-REFUND-${request.paymentReference}`,
    };
  }

  /** Signs a webhook payload the same way a live adapter would. */
  signWebhook(rawBody: string, timestampMs: number = Date.now()): Record<string, string> {
    const signature = createHmac('sha256', this.webhookSecret)
      .update(`${timestampMs}.${rawBody}`)
      .digest('hex');
    return {
      'x-fake-signature': signature,
      'x-fake-timestamp': String(timestampMs),
    };
  }

  /** Convenience: build a trusted success snapshot for a member. */
  successSnapshot(input: {
    memberId: string;
    providerTransactionReference: string | null;
    amountMinor?: number;
    currency?: string;
    paymentType?: PaymentType;
    status?: PaymentStatus;
  }): ProviderPaymentSnapshot {
    return {
      status: input.status ?? PaymentStatus.Succeeded,
      providerTransactionReference: input.providerTransactionReference,
      amountMinor: input.amountMinor ?? 3000,
      currency: input.currency ?? 'USD',
      paymentType: input.paymentType ?? PaymentType.MembershipRegistration,
      memberId: input.memberId,
      metadata: { fake: true },
    };
  }
}

function headerOf(headers: Record<string, string | string[] | undefined>, name: string): string | null {
  const value = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(value)) {
    return value[0] ?? null;
  }
  return value ?? null;
}