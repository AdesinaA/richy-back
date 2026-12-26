import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { PaymentStatus } from '../enums/payment-status.enum';
import { PaymentType } from '../enums/payment-type.enum';

export type PaymentDocument = HydratedDocument<Payment>;

/** Provider identifier for server-initiated (not yet gateway) payments. */
export const INTERNAL_PAYMENT_PROVIDER = 'unconfigured';

/**
 * Settlement application outcome kept apart from the provider-facing
 * `status`. `IN_PROGRESS` is written before the settlement transaction starts
 * and is only ever cleared by its owner, so a concurrent retry cannot run a
 * second settlement. `APPLIED` is written inside the same transaction that
 * settles the payment, so a settled payment always carries it.
 */
export enum SettlementApplicationStatus {
  InProgress = 'IN_PROGRESS',
  Applied = 'APPLIED',
  Failed = 'FAILED',
}

/**
 * Last/next settlement application attempt. Carries the provider evidence that
 * was verified but not yet applied, so an administrator can re-drive the
 * settlement without asking the (possibly unreachable) provider again.
 */
@Schema({ _id: false })
export class PaymentSettlementAttempt {
  /** Stable outcome identifier for the latest attempt. */
  @Prop({ type: String, required: true, enum: Object.values(SettlementApplicationStatus) })
  status!: SettlementApplicationStatus;

  /** Provider-facing status the snapshot reported (e.g. `SUCCEEDED`). */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  providerStatus!: string;

  /** Provider transaction reference captured for this attempt. */
  @Prop({ type: String, trim: true, maxlength: 128 })
  providerTransactionReference?: string;

  @Prop({ type: Number })
  amountMinor?: number;

  @Prop({ type: String, trim: true, maxlength: 3 })
  currency?: string;

  /** How the evidence reached the system. */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  source!: string;

  /** When the snapshot was first verified. */
  @Prop({ type: Date, required: true })
  verifiedAt!: Date;

  /** 1-based attempt counter (verification attempt, then each re-drive). */
  @Prop({ type: Number, required: true, min: 1 })
  attemptCount!: number;

  @Prop({ type: Date, required: true })
  lastAttemptAt!: Date;

  /** Machine-readable failure reason for the latest attempt (null when applied). */
  @Prop({ type: String, trim: true, maxlength: 64, default: null })
  lastErrorCode!: string | null;

  /** Human-readable detail for the latest failure (never credentials). */
  @Prop({ type: String, trim: true, maxlength: 300, default: null })
  lastErrorMessage!: string | null;

  /** Member id of the administrator who triggered the latest attempt. */
  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  lastActorMemberId!: string | null;
}

export const PaymentSettlementAttemptSchema = SchemaFactory.createForClass(PaymentSettlementAttempt);

/** Non-sensitive verification evidence captured when a payment is settled. */
@Schema({ _id: false })
export class PaymentVerificationRecord {
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  source!: string;

  @Prop({ type: Date, required: true })
  verifiedAt!: Date;

  @Prop({ type: String, trim: true, maxlength: 128 })
  eventId?: string;

  @Prop({ type: String, trim: true, maxlength: 64 })
  providerStatus?: string;

  @Prop({ type: String, trim: true, maxlength: 64 })
  providerTransactionReference?: string;

  @Prop({ type: Number })
  amountMinor?: number;

  @Prop({ type: String, trim: true, maxlength: 3 })
  currency?: string;

  @Prop({ type: Object })
  metadata?: Record<string, string | number | boolean | null>;
}

export const PaymentVerificationRecordSchema = SchemaFactory.createForClass(PaymentVerificationRecord);

/**
 * Payment record: the financial source of truth for a payment attempt. Only
 * minor-unit amounts, references and trusted verification evidence are stored;
 * card numbers, CVVs, bank credentials or webhook secrets are never stored.
 * Records are never deleted: refunds and disputes append to the same document.
 */
@Schema({ timestamps: true, collection: 'payments', versionKey: false })
export class Payment {
  /** Public, unpredictable payment reference (`RP…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  /** Internal id of the paying member. */
  @Prop({ type: Types.ObjectId, required: true })
  memberRef!: Types.ObjectId;

  /** Public member id of the paying member (safe to expose). */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  memberPublicId!: string;

  @Prop({ type: String, enum: Object.values(PaymentType), required: true })
  paymentType!: PaymentType;

  /** Amount in integer minor units (USD 30 = 3000 cents). */
  @Prop({ type: Number, required: true, min: 1 })
  amountMinor!: number;

  /** ISO 4217 currency code (upper-case). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  /** Provider identifier the payment belongs to (`unconfigured` until one is wired). */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  provider!: string;

  /** Provider-side transaction reference; unique within the provider scope. */
  @Prop({ type: String, trim: true, maxlength: 128, default: null })
  providerTransactionReference!: string | null;

  @Prop({ type: String, enum: Object.values(PaymentStatus), default: PaymentStatus.Pending, required: true })
  status!: PaymentStatus;

  /** Hash of the client idempotency key supplied at initiation. */
  @Prop({ type: String, trim: true, maxlength: 64, default: null })
  idempotencyKeyHash?: string | null;

  @Prop({ type: Date, default: null })
  initiatedAt!: Date | null;

  @Prop({ type: Date, default: null })
  lastStatusAt!: Date | null;

  @Prop({ type: Date, default: null })
  confirmedAt!: Date | null;

  @Prop({ type: Date, default: null })
  failedAt!: Date | null;

  @Prop({ type: Date, default: null })
  cancelledAt!: Date | null;

  @Prop({ type: Date, default: null })
  refundedAt!: Date | null;

  @Prop({ type: Date, default: null })
  disputedAt!: Date | null;

  @Prop({ type: Number, default: 0, min: 0 })
  refundedAmountMinor!: number;

  @Prop({ type: String, trim: true, maxlength: 64, default: null })
  failureReasonCode!: string | null;

  /** Non-sensitive metadata such as the checkout URL or provider hints. */
  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  /** Trusted evidence captured when the payment was settled. */
  @Prop({ type: PaymentVerificationRecordSchema, default: null })
  verification?: PaymentVerificationRecord | null;

/**
 * Settlement application state. `null` on records created before this field
 * existed; those are treated as not tracked.
 */
@Prop({ type: PaymentSettlementAttemptSchema, default: null })
settlementApplication?: PaymentSettlementAttempt | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const PaymentSchema = SchemaFactory.createForClass(Payment);

// Public payment reference is globally unique.
PaymentSchema.index({ reference: 1 }, { unique: true, name: 'uniq_public_payment_reference' });

// A provider transaction reference may only appear once within its provider.
PaymentSchema.index(
  { provider: 1, providerTransactionReference: 1 },
  {
    unique: true,
    partialFilterExpression: { providerTransactionReference: { $type: 'string' } },
    name: 'uniq_provider_transaction_reference',
  },
);

// Member history and "my payments" listings.
PaymentSchema.index({ memberRef: 1, createdAt: -1 }, { name: 'member_payments_recent' });

// Status lookups and reconciliation scans.
PaymentSchema.index({ status: 1, updatedAt: 1 }, { name: 'status_updated' });
PaymentSchema.index({ paymentType: 1, memberRef: 1, status: 1 }, { name: 'member_payment_status' });

// Verified-but-unapplied settlement recovery: the admin listing filters on
// the application status and orders by when the attempt last ran.
PaymentSchema.index(
  { 'settlementApplication.status': 1, 'settlementApplication.lastAttemptAt': 1 },
  {
    name: 'settlement_application_status',
    partialFilterExpression: { 'settlementApplication.status': { $type: 'string' } },
  },
);

// Idempotent initiation: one live registration payment per member and key.
PaymentSchema.index(
  { memberRef: 1, paymentType: 1, idempotencyKeyHash: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKeyHash: { $type: 'string' } },
    name: 'uniq_payment_idempotency',
  },
);