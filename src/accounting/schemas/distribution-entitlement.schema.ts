import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { EntitlementStatus } from '../enums/distribution.enum';

export type DistributionEntitlementDocument = HydratedDocument<DistributionEntitlement>;

/**
 * Member distribution entitlement (Phase 8). An entitlement is not a
 * commission and not a wallet balance: it becomes spendable only when the
 * linked wallet credit is written. Entitlements are only created inside the
 * atomic approval of a distribution batch and are never exposed while a batch
 * is still draft.
 */
@Schema({ timestamps: true, collection: 'distribution_entitlements', versionKey: false })
export class DistributionEntitlement {
  /** Public entitlement reference (`DE…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  batchReference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  projectReference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  periodReference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  policyVersion!: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  memberId!: string;

  @Prop({ type: Types.ObjectId, ref: 'Member', required: true })
  memberRef!: Types.ObjectId;

  @Prop({ type: [String], default: [] })
  investmentReferences!: string[];

  @Prop({ type: [String], default: [] })
  allocationReferences!: string[];

  @Prop({ type: Number, required: true, min: 0 })
  originalEligibleCapitalMinor!: number;

  @Prop({ type: String, required: true, trim: true, maxlength: 64 })
  allocationBasis!: string;

  @Prop({ type: Number, required: true, min: 1 })
  amountMinor!: number;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  @Prop({
    type: String,
    enum: Object.values(EntitlementStatus),
    required: true,
    default: EntitlementStatus.Approved,
  })
  status!: EntitlementStatus;

  @Prop({ type: String, trim: true, uppercase: true, maxlength: 32, default: null })
  walletTransactionReference!: string | null;

  @Prop({ type: String, trim: true, uppercase: true, maxlength: 32, default: null })
  payoutReference!: string | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  createdBy!: string | null;

  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const DistributionEntitlementSchema = SchemaFactory.createForClass(DistributionEntitlement);

DistributionEntitlementSchema.index(
  { reference: 1 },
  { unique: true, name: 'uniq_public_entitlement_reference' },
);
DistributionEntitlementSchema.index(
  { batchReference: 1, memberId: 1 },
  { unique: true, name: 'uniq_entitlement_batch_member' },
);
DistributionEntitlementSchema.index({ memberId: 1, createdAt: -1 }, { name: 'entitlement_member_recent' });
DistributionEntitlementSchema.index(
  { projectReference: 1, periodReference: 1 },
  { name: 'entitlement_project_period' },
);
DistributionEntitlementSchema.index({ batchReference: 1, status: 1 }, { name: 'entitlement_batch_status' });