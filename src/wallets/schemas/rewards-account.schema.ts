import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';

export type RewardsAccountDocument = HydratedDocument<RewardsAccount>;

/**
 * Member renewal rewards account (Phase 7). Stores integer points only; points
 * are a separate financial domain and are never mixed with USD wallet
 * balances, investment capital or commissions.
 */
@Schema({ timestamps: true, collection: 'rewards_accounts', versionKey: false })
export class RewardsAccount {
  /** Public rewards account reference (`RA…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  memberId!: string;

  @Prop({ type: Types.ObjectId, ref: 'Member', required: true })
  memberRef!: Types.ObjectId;

  /** Spendable points balance (integer). */
  @Prop({ type: Number, required: true, min: 0, default: 0 })
  pointsBalance!: number;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  totalCreditedPoints!: number;

  @Prop({ type: Number, required: true, min: 0, default: 0 })
  totalDebitedPoints!: number;

  createdAt?: Date;
  updatedAt?: Date;
}

export const RewardsAccountSchema = SchemaFactory.createForClass(RewardsAccount);

RewardsAccountSchema.index(
  { reference: 1 },
  { unique: true, name: 'uniq_public_rewards_account_reference' },
);
RewardsAccountSchema.index({ memberId: 1 }, { unique: true, name: 'uniq_rewards_account_member' });