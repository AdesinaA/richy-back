import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../common/exceptions/app.exception';
import {
  PAYMENT_PROVIDER,
  type PaymentProvider,
  type ProviderWebhookEvent,
  type ProviderWebhookRequest,
} from './interfaces/payment-provider.interface';
import { PaymentVerificationService } from './payment-verification.service';
import { Payment, PaymentDocument } from './schemas/payment.schema';
import {
  PaymentEvent,
  PaymentEventDocument,
  PaymentEventOutcome,
} from './schemas/payment-event.schema';

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error as { code?: unknown }).code === 11000;

/**
 * Provider-independent webhook ingestion.
 *
 * Order of operations (fail closed at every step):
 * 1. Reject when no live provider adapter is configured.
 * 2. Verify authenticity through the adapter (signature, timestamp window).
 * 3. Persist the provider event identity; a duplicate delivery is a safe no-op.
 * 4. Find the local payment and apply the provider snapshot through the
 *    verification service (which enforces amount/currency/member/type checks
 *    and ignores out-of-order regressions).
 * 5. Record the processing outcome on the event row.
 *
 * The raw body is required for signature checks. No endpoint accepts a
 * browser-supplied success flag.
 */
@Injectable()
export class PaymentWebhookService {
  private readonly logger = new Logger(PaymentWebhookService.name);

  constructor(
    @InjectModel(Payment.name) private readonly paymentModel: Model<PaymentDocument>,
    @InjectModel(PaymentEvent.name) private readonly eventModel: Model<PaymentEventDocument>,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly verification: PaymentVerificationService,
    private readonly audit: AuditService,
  ) {}

  async handle(providerName: string, request: ProviderWebhookRequest): Promise<{ received: boolean }> {
    if (!this.provider.live) {
      throw new AppException(
        'PAYMENT_WEBHOOKS_DISABLED',
        'Payment webhooks are disabled until a payment provider is configured',
        HttpStatus.NOT_FOUND,
      );
    }
    if (providerName.trim().toLowerCase() !== this.provider.name.trim().toLowerCase()) {
      throw new AppException(
        'PAYMENT_WEBHOOKS_DISABLED',
        'Payment webhooks are disabled until a payment provider is configured',
        HttpStatus.NOT_FOUND,
      );
    }

    let event: ProviderWebhookEvent;
    try {
      event = await this.provider.verifyWebhook(request);
    } catch (error) {
      this.audit.record({
        action: 'payment.webhook.rejected',
        outcome: 'failure',
        metadata: { provider: this.provider.name, reason: 'signature_verification_failed' },
      });
      throw new AppException(
        'INVALID_WEBHOOK_SIGNATURE',
        'Webhook signature verification failed',
        HttpStatus.UNAUTHORIZED,
      );
    }

    let eventRow: PaymentEventDocument | null = null;
    try {
      const [created] = await this.eventModel.create([
        {
          provider: this.provider.name,
          eventId: event.eventId,
          eventType: event.eventType,
          paymentReference: event.paymentReference,
          paymentRef: null,
          outcome: PaymentEventOutcome.Processed,
          outcomeReason: null,
          occurredAt: event.occurredAt,
          receivedAt: new Date(),
          metadata: event.metadata ?? null,
        },
      ]);
      eventRow = created;
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        this.audit.record({
          action: 'payment.webhook.duplicate',
          outcome: 'success',
          metadata: { provider: this.provider.name, eventId: event.eventId },
        });
        return { received: true };
      }
      throw error;
    }

    try {
      if (!event.paymentReference) {
        await this.finalize(eventRow, PaymentEventOutcome.Ignored, 'NO_PAYMENT_REFERENCE');
        return { received: true };
      }

      const payment = await this.paymentModel.findOne({ reference: event.paymentReference }).exec();
      if (!payment) {
        await this.finalize(eventRow, PaymentEventOutcome.Rejected, 'PAYMENT_NOT_FOUND');
        return { received: true };
      }
      eventRow.paymentRef = payment._id;

      if (!event.status) {
        await this.finalize(eventRow, PaymentEventOutcome.Ignored, 'UNSUPPORTED_EVENT_STATUS');
        return { received: true };
      }

      const result = await this.verification.applyProviderSnapshot(
        payment,
        {
          status: event.status,
          providerTransactionReference: event.providerTransactionReference,
          amountMinor: event.amountMinor,
          currency: event.currency,
          paymentType: event.paymentType,
          memberId: event.memberId,
          metadata: event.metadata,
        },
        'provider_webhook',
        event.eventId,
      );

      const outcome =
        result.outcome === 'mismatch'
          ? PaymentEventOutcome.Rejected
          : result.outcome === 'already_applied'
            ? PaymentEventOutcome.Duplicate
            : PaymentEventOutcome.Processed;
      await this.finalize(
        eventRow,
        outcome,
        result.outcome === 'mismatch' ? (result.mismatchReason ?? 'MISMATCH') : null,
      );
      return { received: true };
    } catch (error) {
      this.logger.error(
        `Webhook processing failed for event ${event.eventId}: ${(error as Error).message}`,
      );
      await this.finalize(eventRow, PaymentEventOutcome.Failed, 'PROCESSING_FAILED').catch(() => undefined);
      throw error;
    }
  }

  private async finalize(
    eventRow: PaymentEventDocument,
    outcome: PaymentEventOutcome,
    reason: string | null,
  ): Promise<void> {
    await this.verification.finalizeEvent(eventRow._id, outcome, reason);
    if (eventRow.paymentRef) {
      await this.eventModel
        .updateOne({ _id: eventRow._id }, { $set: { paymentRef: eventRow.paymentRef } })
        .exec();
    }
  }
}