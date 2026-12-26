import type {
  PaymentDetailResponseDto,
  PaymentEventDto,
  PaymentListResponseDto,
  PaymentResponseDto,
} from './dto/payment-response.dto';
import { PaymentStatus } from './enums/payment-status.enum';
import type { PaymentDocument } from './schemas/payment.schema';
import type { PaymentEventDocument } from './schemas/payment-event.schema';

const iso = (value?: Date | null): string | null => (value ? value.toISOString() : null);

const FINAL_STATUSES: PaymentStatus[] = [
  PaymentStatus.Succeeded,
  PaymentStatus.Failed,
  PaymentStatus.Cancelled,
  PaymentStatus.Refunded,
];

const checkoutUrlOf = (doc: PaymentDocument): string | null => {
  const metadata = doc.metadata ?? null;
  const value = metadata && typeof metadata.checkoutUrl === 'string' ? metadata.checkoutUrl : null;
  return value && value.length > 0 ? value : null;
};

/**
 * Explicit whitelist serializer: provider metadata, idempotency hashes and
 * verification evidence stay internal; never copies credentials or secrets.
 */
export function toPaymentResponse(doc: PaymentDocument): PaymentResponseDto {
  return {
    reference: doc.reference,
    amountMinor: doc.amountMinor,
    currency: doc.currency,
    paymentType: doc.paymentType,
    provider: doc.provider,
    providerTransactionReference: doc.providerTransactionReference ?? null,
    status: doc.status,
    initiatedAt: iso(doc.initiatedAt),
    confirmedAt: iso(doc.confirmedAt),
    failedAt: iso(doc.failedAt),
    refundedAt: iso(doc.refundedAt),
    failureReasonCode: doc.failureReasonCode ?? null,
    checkoutUrl: checkoutUrlOf(doc),
    isFinal: FINAL_STATUSES.includes(doc.status),
  };
}

export function toPaymentListResponse(
  items: PaymentDocument[],
  total: number,
  page: number,
  limit: number,
): PaymentListResponseDto {
  return {
    items: items.map(toPaymentResponse),
    total,
    page,
    limit,
    pages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}

export function toPaymentEventDto(doc: PaymentEventDocument): PaymentEventDto {
  const timestamps = doc as unknown as { createdAt?: Date };
  return {
    provider: doc.provider,
    eventId: doc.eventId,
    eventType: doc.eventType,
    paymentReference: doc.paymentReference ?? null,
    outcome: doc.outcome,
    outcomeReason: doc.outcomeReason ?? null,
    receivedAt: (doc.receivedAt ?? timestamps.createdAt ?? new Date()).toISOString(),
  };
}

export function toPaymentDetail(doc: PaymentDocument, events: PaymentEventDocument[]): PaymentDetailResponseDto {
  return { ...toPaymentResponse(doc), events: events.map(toPaymentEventDto) };
}