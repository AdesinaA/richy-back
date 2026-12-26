import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { InvestmentStatus } from '../enums/investment-status.enum';

export type InvestmentDocument = HydratedDocument<Investment>;

/**
 * Member investment record. The package facts (packageId, version, name,
 * amountMinor, currency) are snapshotted on the investment so deactivating or
 * replacing a package never rewrites history. Amounts are integer minor units
 * and are never updated after creation.
 *
 * The only path to ACTIVE is the payment verification service: it flips
 * PENDING_PAYMENT -> ACTIVE inside the settlement transaction of the linked
 * investment payment. The unique partial index on `paymentRef` guarantees a
 * single payment can never activate more than one investment.
 */
@Schema({ timestamps: true, collection: 'investments', versionKey: false })
export class Investment {
  /** Public, unpredictable investment reference (`IV…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  /** Internal id of the investing member. */
  @Prop({ type: Types.ObjectId, required: true })
  memberRef!: Types.ObjectId;

  /** Public member id of the investing member (safe to expose). */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  memberPublicId!: string;

  @Prop({ type: Types.ObjectId, required: true, ref: 'InvestmentPackage' })
  packageRef!: Types.ObjectId;

  /** Package snapshot — immutable for the life of the investment. */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 64 })
  packageId!: string;

  @Prop({ type: Number, required: true, min: 1 })
  packageVersion!: number;

  @Prop({ type: String, required: true, trim: true, maxlength: 120 })
  packageName!: string;

  /** Amount in integer minor units (USD 250.00 = 25000). */
  @Prop({ type: Number, required: true, min: 1 })
  amountMinor!: number;

  /** ISO 4217 currency code (upper-case). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  @Prop({
    type: String,
    enum: Object.values(InvestmentStatus),
    default: InvestmentStatus.PendingPayment,
    required: true,
  })
  status!: InvestmentStatus;

  /** Public payment reference linked to this investment (when a payment exists). */
  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  paymentReference!: string | null;

  /** Internal id of the linked payment; unique so one payment activates one investment. */
  @Prop({ type: Types.ObjectId, ref: 'Payment', default: null })
  paymentRef!: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  initiatedAt!: Date | null;

  @Prop({ type: Date, default: null })
  lastStatusAt!: Date | null;

  @Prop({ type: Date, default: null })
  activatedAt!: Date | null;

  @Prop({ type: Date, default: null })
  failedAt!: Date | null;

  @Prop({ type: Date, default: null })
  cancelledAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 64, default: null })
  failureReasonCode!: string | null;

  /** Non-sensitive metadata (e.g. idempotency key hash is NOT stored here). */
  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const InvestmentSchema = SchemaFactory.createForClass(Investment);

// Public investment reference is globally unique.
InvestmentSchema.index({ reference: 1 }, { unique: true, name: 'uniq_public_investment_reference' });

// One payment may activate at most one investment.
InvestmentSchema.index(
  { paymentRef: 1 },
  {
    unique: true,
    partialFilterExpression: { paymentRef: { $type: 'objectId' } },
    name: 'uniq_investment_payment_ref',
  },
);

// Member investment history ("my investments").
InvestmentSchema.index({ memberRef: 1, createdAt: -1 }, { name: 'member_investments_recent' });

// Administrative status filtering and snapshot consistency scans.
InvestmentSchema.index({ status: 1, createdAt: -1 }, { name: 'investment_status_recent' });

// Package lookup ("who holds this package") and payment-reference lookup.
InvestmentSchema.index({ packageRef: 1, createdAt: -1 }, { name: 'investment_package_recent' });
InvestmentSchema.index(
  { paymentReference: 1 },
  {
    partialFilterExpression: { paymentReference: { $type: 'string' } },
    name: 'investment_payment_reference',
  },
);