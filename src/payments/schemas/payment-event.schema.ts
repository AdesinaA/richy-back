import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { applyAppendOnlyImmutability } from '../../common/persistence/immutability.util';

export type PaymentEventDocument = HydratedDocument<PaymentEvent>;

export enum PaymentEventOutcome {
  Processed = 'PROCESSED',
  Duplicate = 'DUPLICATE',
  Ignored = 'IGNORED',
  Rejected = 'REJECTED',
  Failed = 'FAILED',
}

/**
 * Append-only webhook ingestion log. One document per verified provider event
 * identity; the unique `provider + eventId` index makes duplicate delivery a
 * no-op even under concurrent delivery.
 */
@Schema({ timestamps: true, collection: 'payment_events', versionKey: false })
export class PaymentEvent {
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  provider!: string;

  /** Provider event id (unique within the provider). */
  @Prop({ type: String, required: true, trim: true, maxlength: 128 })
  eventId!: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 64 })
  eventType!: string;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  paymentReference!: string | null;

  @Prop({ type: Types.ObjectId, ref: 'Payment', default: null })
  paymentRef!: Types.ObjectId | null;

  @Prop({ type: String, required: true, enum: Object.values(PaymentEventOutcome) })
  outcome!: PaymentEventOutcome;

  @Prop({ type: String, trim: true, maxlength: 64, default: null })
  outcomeReason!: string | null;

  /** Provider event time when supplied; used for out-of-order detection. */
  @Prop({ type: Date, default: null })
  occurredAt!: Date | null;

  @Prop({ type: Date, default: () => new Date() })
  receivedAt!: Date;

  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const PaymentEventSchema = SchemaFactory.createForClass(PaymentEvent);

// Events are append-only except for the lifecycle fields written once when the
// event is processed: the `outcome`/`outcomeReason` pair that classifies the
// delivery, and the `paymentRef` link-back to the payment record.
applyAppendOnlyImmutability(PaymentEventSchema, {
  collection: 'payment_events',
  entity: 'payment event',
 transitionFields: ['paymentRef', 'outcome', 'outcomeReason'],
});

PaymentEventSchema.index({ provider: 1, eventId: 1 }, { unique: true, name: 'uniq_provider_event' });
PaymentEventSchema.index({ receivedAt: -1 }, { name: 'receivedAt_desc' });
PaymentEventSchema.index({ paymentReference: 1, receivedAt: 1 }, { name: 'event_payment_timeline' });