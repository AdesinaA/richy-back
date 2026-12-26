import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { PayoutRequestStatus } from '../enums/payout-status.enum';

export type PayoutRequestDocument = HydratedDocument<PayoutRequest>;

/**
 * Internal payout-request structure (Phase 7). The withdrawal policy (minimum
 * and maximum amounts, fees, frequency, verification requirements, payout
 * methods, processing timelines) has not been approved, so no member-facing
 * workflow is exposed and the service method that would create a request is
 * disabled until that policy is configured.
 */
@Schema({ timestamps: true, collection: 'payout_requests', versionKey: false })
export class PayoutRequest {
  /** Public payout-request reference (`PR…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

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

  @Prop({
    type: String,
    enum: Object.values(PayoutRequestStatus),
    required: true,
    default: PayoutRequestStatus.Requested,
  })
  status!: PayoutRequestStatus;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  requestedBy!: string;

  @Prop({ type: String, trim: true, uppercase: true, maxlength: 32, default: null })
  reservationTransactionReference!: string | null;

  @Prop({ type: String, trim: true, uppercase: true, maxlength: 32, default: null })
  releaseTransactionReference!: string | null;

  @Prop({ type: String, trim: true, maxlength: 500, default: null })
  cancellationReason!: string | null;

  @Prop({ type: String, trim: true, uppercase: true, maxlength: 32, default: null })
  settledPayoutReference!: string | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const PayoutRequestSchema = SchemaFactory.createForClass(PayoutRequest);

PayoutRequestSchema.index(
  { reference: 1 },
  { unique: true, name: 'uniq_public_payout_request_reference' },
);
PayoutRequestSchema.index({ memberId: 1, createdAt: -1 }, { name: 'payout_request_member_recent' });