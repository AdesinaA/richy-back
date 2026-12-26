import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { applyAppendOnlyImmutability } from '../../common/persistence/immutability.util';
import { WalletTransactionType } from '../enums/wallet-transaction-type.enum';

export type WalletTransactionDocument = HydratedDocument<WalletTransaction>;

/**
 * Append-only cash wallet ledger (Phase 7). Entries are only ever inserted,
 * never updated or deleted; corrections are written as compensating entries
 * (`REVERSAL`, `ADMIN_DEBIT`, …). Each entry stores the balance columns before
 * and after it was applied so the wallet can be reconciled and audited.
 *
 * `uniq_wallet_transaction_idempotency` and
 * `uniq_wallet_transaction_source` enforce no duplicate financial movements at
 * the database level.
 */
@Schema({ timestamps: true, collection: 'wallet_transactions', versionKey: false })
export class WalletTransaction {
  /** Public transaction reference (`WT…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  walletReference!: string;

  @Prop({ type: Types.ObjectId, ref: 'Wallet', required: true })
  walletRef!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  memberId!: string;

  @Prop({ type: String, enum: Object.values(WalletTransactionType), required: true })
  type!: WalletTransactionType;

  /** Positive integer amount in minor units. */
  @Prop({ type: Number, required: true, min: 1 })
  amountMinor!: number;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 16 })
  direction!: string;

  @Prop({ type: Number, required: true, min: 0 })
  previousAvailableMinor!: number;

  @Prop({ type: Number, required: true, min: 0 })
  newAvailableMinor!: number;

  @Prop({ type: Number, required: true, min: 0 })
  previousReservedMinor!: number;

  @Prop({ type: Number, required: true, min: 0 })
  newReservedMinor!: number;

  /** Public reference of the financial source (commission, payout, …). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 64 })
  sourceReference!: string;

  /** Stable machine-readable source kind, e.g. `COMMISSION`, `PAYOUT`, `ADMIN`. */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  sourceType!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 128 })
  idempotencyKey!: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 300 })
  description!: string;

  /** Mandatory business reason for administrative adjustments and reversals. */
  @Prop({ type: String, trim: true, maxlength: 500, default: null })
  reason!: string | null;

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

export const WalletTransactionSchema = SchemaFactory.createForClass(WalletTransaction);

applyAppendOnlyImmutability(WalletTransactionSchema, {
  collection: 'wallet_transactions',
  entity: 'wallet transaction',
});

WalletTransactionSchema.index(
  { reference: 1 },
  { unique: true, name: 'uniq_public_wallet_transaction_reference' },
);
WalletTransactionSchema.index(
  { idempotencyKey: 1 },
  { unique: true, name: 'uniq_wallet_transaction_idempotency' },
);
WalletTransactionSchema.index(
  { sourceType: 1, sourceReference: 1, type: 1 },
  { unique: true, name: 'uniq_wallet_transaction_source' },
);
WalletTransactionSchema.index(
  { walletReference: 1, recordedAt: -1, _id: -1 },
  { name: 'wallet_transaction_wallet_recent' },
);
WalletTransactionSchema.index(
  { memberId: 1, recordedAt: -1, _id: -1 },
  { name: 'wallet_transaction_member_recent' },
);
WalletTransactionSchema.index({ type: 1, recordedAt: -1 }, { name: 'wallet_transaction_type_recent' });
WalletTransactionSchema.index({ sourceReference: 1 }, { name: 'wallet_transaction_source_lookup' });