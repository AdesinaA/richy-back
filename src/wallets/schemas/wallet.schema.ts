import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';

export type WalletDocument = HydratedDocument<Wallet>;

/**
 * Member cash wallet (Phase 7). One wallet per member and supported currency.
 * All balances are integer minor units and are only ever changed atomically
 * together with an immutable `wallet_transactions` entry. The balances are a
 * materialised projection of the append-only ledger and can always be
 * reconciled against it.
 */
@Schema({ timestamps: true, collection: 'wallets', versionKey: false })
export class Wallet {
  /** Public wallet reference (`WL…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  memberId!: string;

  @Prop({ type: Types.ObjectId, ref: 'Member', required: true })
  memberRef!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  /** Spendable balance in integer minor units. */
  @Prop({ type: Number, required: true, min: 0, default: 0 })
  availableMinor!: number;

  /** Funds reserved for an approved payout, not spendable, in integer minor units. */
  @Prop({ type: Number, required: true, min: 0, default: 0 })
  reservedMinor!: number;

  /** Lifetime credits in integer minor units. */
  @Prop({ type: Number, required: true, min: 0, default: 0 })
  totalCreditedMinor!: number;

  /** Lifetime debits (including settled payouts and reversals) in integer minor units. */
  @Prop({ type: Number, required: true, min: 0, default: 0 })
  totalDebitedMinor!: number;

  createdAt?: Date;
  updatedAt?: Date;
}

export const WalletSchema = SchemaFactory.createForClass(Wallet);

WalletSchema.index({ reference: 1 }, { unique: true, name: 'uniq_public_wallet_reference' });
WalletSchema.index(
  { memberId: 1, currency: 1 },
  { unique: true, name: 'uniq_wallet_member_currency' },
);
WalletSchema.index({ currency: 1, createdAt: -1 }, { name: 'wallet_currency_recent' });