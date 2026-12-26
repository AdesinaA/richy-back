import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { PayoutStatus } from '../enums/payout-status.enum';

export type PayoutRecordDocument = HydratedDocument<PayoutRecord>;

/**
 * Record of an externally settled payout (Phase 7). No bank or payout provider
 * is integrated: this document only records that a payout was settled outside
 * the system, who recorded it and the wallet ledger entries produced by the
 * settlement. The settlement reference is unique.
 */
@Schema({ timestamps: true, collection: 'payouts', versionKey: false })
export class PayoutRecord {
  /** Public payout reference (`PO…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 128 })
  settlementReference!: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  memberId!: string;

  @Prop({ type: Types.ObjectId, ref: 'Member', required: true })
  memberRef!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  walletReference!: string;

  @Prop({ type: Types.ObjectId, ref: 'Wallet', required: true })
  walletRef!: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 1 })
  amountMinor!: number;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  @Prop({ type: String, enum: Object.values(PayoutStatus), required: true, default: PayoutStatus.Settled })
  status!: PayoutStatus;

  @Prop({ type: Date, required: true })
  settlementDate!: Date;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  recordedBy!: string;

  @Prop({ type: String, trim: true, maxlength: 300, default: null })
  description!: string | null;

  /** Ledger entries written by the settlement (reservation and settlement). */
  @Prop({ type: String, trim: true, uppercase: true, maxlength: 32, default: null })
  reservationTransactionReference!: string | null;

  @Prop({ type: String, trim: true, uppercase: true, maxlength: 32, default: null })
  settlementTransactionReference!: string | null;

  /** Commission references allocated to this settlement, if any. */
  @Prop({ type: [String], default: [] })
  commissionReferences!: string[];

  /** Distribution entitlement references settled by this payout (Phase 8), if any. */
  @Prop({ type: [String], default: [] })
  distributionEntitlementReferences!: string[];

  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const PayoutRecordSchema = SchemaFactory.createForClass(PayoutRecord);

PayoutRecordSchema.index({ reference: 1 }, { unique: true, name: 'uniq_public_payout_reference' });
PayoutRecordSchema.index(
  { settlementReference: 1 },
  { unique: true, name: 'uniq_payout_settlement_reference' },
);
PayoutRecordSchema.index({ memberId: 1, createdAt: -1 }, { name: 'payout_member_recent' });
PayoutRecordSchema.index({ currency: 1, createdAt: -1 }, { name: 'payout_currency_recent' });
PayoutRecordSchema.index({ createdAt: -1 }, { name: 'payout_created_recent' });