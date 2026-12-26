import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';

export type CommissionReversalDocument = HydratedDocument<CommissionReversal>;

/**
 * Compensating record created when an already PAID commission is reversed. The
 * original commission document is never deleted or overwritten: it is marked
 * REVERSED with a reason and a pointer to this record.
 */
@Schema({ timestamps: true, collection: 'commission_reversals', versionKey: false })
export class CommissionReversal {
  /** Public compensating record reference (`RV…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  commissionReference!: string;

  @Prop({ type: Types.ObjectId, ref: 'Commission', required: true })
  commissionRef!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  beneficiaryMemberId!: string;

  /** Amount being reversed in integer minor units. */
  @Prop({ type: Number, required: true, min: 0 })
  amountMinor!: number;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  /** Status the commission was in when it was reversed (PAID / APPROVED / PENDING). */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  previousStatus!: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 500 })
  reason!: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  reversedBy!: string;

  @Prop({ type: Date, required: true })
  reversedAt!: Date;

  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const CommissionReversalSchema = SchemaFactory.createForClass(CommissionReversal);

CommissionReversalSchema.index({ reference: 1 }, { unique: true, name: 'uniq_public_reversal_reference' });
CommissionReversalSchema.index({ commissionReference: 1 }, { name: 'reversal_commission_lookup' });
CommissionReversalSchema.index({ beneficiaryMemberId: 1, reversedAt: -1 }, { name: 'reversal_beneficiary_recent' });