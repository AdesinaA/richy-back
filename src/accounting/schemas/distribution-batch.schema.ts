import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import {
  DistributionAllocationMethod,
  DistributionBatchStatus,
  WalletCreditTiming,
} from '../enums/distribution.enum';

export type DistributionBatchDocument = HydratedDocument<DistributionBatch>;

export interface AllocationPlanEntry {
  memberId: string;
  memberRef: string;
  eligibleCapitalMinor: number;
  amountMinor: number;
  investmentReferences: string[];
  allocationReferences: string[];
}

/**
 * Quarterly distribution batch (Phase 8). A batch is created as DRAFT and can
 * only be calculated when an ACTIVE distribution policy with a supported
 * allocation method exists. The calculated plan is stored for review; member
 * entitlements and optional wallet credits are written atomically on approval.
 */
@Schema({ timestamps: true, collection: 'distribution_batches', versionKey: false })
export class DistributionBatch {
  /** Public batch reference (`DB…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  projectReference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  periodReference!: string;

  @Prop({ type: String, trim: true, uppercase: true, maxlength: 32, default: null })
  cycleId!: string | null;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  performanceSnapshotReference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  policyVersion!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  @Prop({ type: Number, required: true })
  totalVerifiedRealizedResultMinor!: number;

  @Prop({ type: Number, required: true, min: 0 })
  approvedReservesMinor!: number;

  @Prop({ type: Number, required: true, min: 0 })
  approvedDeductionsMinor!: number;

  @Prop({ type: Number, required: true, min: 0 })
  totalDistributableAmountMinor!: number;

  @Prop({ type: Number, required: true, min: 0 })
  totalAllocatedMinor!: number;

  /** Explicit unallocated remainder (`totalDistributable - totalAllocated`). */
  @Prop({ type: Number, required: true, min: 0 })
  remainingUnallocatedMinor!: number;

  @Prop({ type: Number, required: true, min: 0 })
  eligibleInvestmentCount!: number;

  @Prop({ type: Number, required: true, min: 0 })
  entitlementCount!: number;

  @Prop({ type: String, required: true, trim: true, maxlength: 64 })
  allocationMethod!: DistributionAllocationMethod;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  walletCreditTiming!: WalletCreditTiming;

  /** Calculated allocation plan (reviewable; written as entitlements on approval). */
  @Prop({ type: [Object], default: [] })
  allocationPlan!: AllocationPlanEntry[];

  @Prop({
    type: String,
    enum: Object.values(DistributionBatchStatus),
    required: true,
    default: DistributionBatchStatus.Draft,
  })
  status!: DistributionBatchStatus;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  createdBy!: string;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  calculatedBy!: string | null;

  @Prop({ type: Date, default: null })
  calculatedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  submittedBy!: string | null;

  @Prop({ type: Date, default: null })
  submittedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  approvedBy!: string | null;

  @Prop({ type: Date, default: null })
  approvedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  cancelledBy!: string | null;

  @Prop({ type: Date, default: null })
  cancelledAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 500, default: null })
  cancellationReason!: string | null;

  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const DistributionBatchSchema = SchemaFactory.createForClass(DistributionBatch);

DistributionBatchSchema.index(
  { reference: 1 },
  { unique: true, name: 'uniq_public_batch_reference' },
);
DistributionBatchSchema.index(
  { projectReference: 1, periodReference: 1, policyVersion: 1 },
  { unique: true, name: 'uniq_batch_project_period_policy' },
);
DistributionBatchSchema.index({ status: 1, createdAt: -1 }, { name: 'batch_status_recent' });