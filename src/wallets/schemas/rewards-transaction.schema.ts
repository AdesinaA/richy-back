import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { applyAppendOnlyImmutability } from '../../common/persistence/immutability.util';
import { RewardTransactionType } from '../enums/reward-transaction-type.enum';

export type RewardsTransactionDocument = HydratedDocument<RewardsTransaction>;

/**
 * Append-only renewal rewards points ledger (Phase 7). Documents are only ever
 * inserted; corrections use compensating entries and reversals preserve the
 * original entry.
 */
@Schema({ timestamps: true, collection: 'rewards_transactions', versionKey: false })
export class RewardsTransaction {
  /** Public transaction reference (`RW…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  accountReference!: string;

  @Prop({ type: Types.ObjectId, ref: 'RewardsAccount', required: true })
  accountRef!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  memberId!: string;

  @Prop({ type: String, enum: Object.values(RewardTransactionType), required: true })
  type!: RewardTransactionType;

  /** Positive integer points movement. */
  @Prop({ type: Number, required: true, min: 1 })
  points!: number;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 16 })
  direction!: string;

  @Prop({ type: Number, required: true, min: 0 })
  previousBalancePoints!: number;

  @Prop({ type: Number, required: true, min: 0 })
  newBalancePoints!: number;

  /** Public reference of the source (reserved for future referral / renewal workflows). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 64 })
  sourceReference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  sourceType!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 128 })
  idempotencyKey!: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 300 })
  description!: string;

  /** Mandatory business reason for administrative adjustments and reversals. */
  @Prop({ type: String, trim: true, maxlength: 500, default: null })
  reason!: string | null;

  /** Original transaction reference when this entry is a reversal. */
  @Prop({ type: String, trim: true, uppercase: true, maxlength: 32, default: null })
  referenceTransactionReference!: string | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  actorMemberId!: string | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  actorRole!: string | null;

  @Prop({ type: Date, required: true, default: () => new Date() })
  recordedAt!: Date;

  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const RewardsTransactionSchema = SchemaFactory.createForClass(RewardsTransaction);

applyAppendOnlyImmutability(RewardsTransactionSchema, {
  collection: 'rewards_transactions',
  entity: 'rewards transaction',
});

RewardsTransactionSchema.index(
  { reference: 1 },
  { unique: true, name: 'uniq_public_rewards_transaction_reference' },
);
RewardsTransactionSchema.index(
  { idempotencyKey: 1 },
  { unique: true, name: 'uniq_rewards_transaction_idempotency' },
);
RewardsTransactionSchema.index(
  { sourceType: 1, sourceReference: 1, type: 1 },
  { unique: true, name: 'uniq_rewards_transaction_source' },
);
RewardsTransactionSchema.index(
  { memberId: 1, recordedAt: -1, _id: -1 },
  { name: 'rewards_transaction_member_recent' },
);
RewardsTransactionSchema.index(
  { accountReference: 1, recordedAt: -1, _id: -1 },
  { name: 'rewards_transaction_account_recent' },
);