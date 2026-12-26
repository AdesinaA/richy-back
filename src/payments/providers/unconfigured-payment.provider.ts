import { Injectable } from '@nestjs/common';
import { PaymentStatus } from '../enums/payment-status.enum';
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
} from '../interfaces/payment-provider.interface';

/**
 * Placeholder adapter used until a real payment provider is selected.
 *
 * It never fabricates a successful payment:
 * - `initiatePayment` returns a PENDING result without a checkout URL;
 * - verification, status and webhook calls are rejected with a configuration
 *   error;
 * - refunds are not supported.
 *
 * The payment initiation endpoint still records a pending payment so the
 * client receives a payment reference, but no membership can become PAID
 * until a real adapter (with trusted, signed evidence) is configured.
 */
@Injectable()
export class UnconfiguredPaymentProvider implements PaymentProvider {
  readonly name = 'unconfigured';
  readonly live = false;

  async initiatePayment(request: PaymentInitiationRequest): Promise<PaymentInitiationResult> {
    return {
      status: PaymentStatus.Pending,
      providerTransactionReference: null,
      checkoutUrl: null,
      metadata: {
        configured: false,
        message: 'No payment provider is configured; the payment remains pending.',
        paymentType: request.paymentType,
      },
    };
  }

  async verifyPayment(_request: ProviderVerificationRequest): Promise<ProviderPaymentSnapshot> {
    throw this.notConfigured('verify');
  }

  async getPaymentStatus(_request: ProviderVerificationRequest): Promise<ProviderPaymentSnapshot> {
    throw this.notConfigured('status');
  }

  async verifyWebhook(_request: ProviderWebhookRequest): Promise<ProviderWebhookEvent> {
    throw this.notConfigured('webhook');
  }

  async refundPayment(_request: ProviderRefundRequest): Promise<ProviderRefundResult> {
    throw this.notConfigured('refund');
  }

  private notConfigured(action: string): Error {
    const error = new Error(`PAYMENT_PROVIDER_NOT_CONFIGURED: cannot ${action} without a live payment provider`);
    (error as Error & { code?: string }).code = 'PAYMENT_PROVIDER_NOT_CONFIGURED';
    return error;
  }
}