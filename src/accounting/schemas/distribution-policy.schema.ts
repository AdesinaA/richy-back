import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import {
  DistributionAllocationMethod,
  DistributionPolicyStatus,
  WalletCreditTiming,
} from '../enums/distribution.enum';
import { ProjectCategory } from '../enums/project.enum';

export type DistributionPolicyDocument = HydratedDocument<DistributionPolicy>;

/**
 * Versioned distribution policy (Phase 8). No default financial terms exist:
 * every policy is created as DRAFT with explicit configuration and must pass
 * validation before approval/activation. Policies are immutable once created;
 * changes require a new version.
 */
@Schema({ timestamps: true, collection: 'distribution_policies', versionKey: false })
export class DistributionPolicy {
  /** Public policy version reference (`DP…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  version!: string;

  @Prop({ type: String, trim: true, maxlength: 500, default: null })
  description!: string | null;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  /** Eligible project categories; empty means selectors rely on eligibleProjects. */
  @Prop({ type: [String], enum: Object.values(ProjectCategory), default: [] })
  eligibleProjectCategories!: ProjectCategory[];

  /** Explicit project references; empty means category-based eligibility. */
  @Prop({ type: [String], default: [] })
  eligibleProjects!: string[];

  /** Eligible package ids; empty means every package is eligible. */
  @Prop({ type: [String], default: [] })
  eligiblePackages!: string[];

  @Prop({ type: String, enum: Object.values(DistributionAllocationMethod), required: true })
  allocationMethod!: DistributionAllocationMethod;

  /** Explicit minimum holding days required before an allocation qualifies; null = no minimum. */
  @Prop({ type: Number, min: 0, default: null })
  minHoldingDays!: number | null;

  /** Reserve retained from verified net realized result (basis points, 0..10000). */
  @Prop({ type: Number, required: true, min: 0, max: 10_000 })
  reserveBps!: number;

  /** Approved deductions taken before distribution (basis points, 0..10000). */
  @Prop({ type: Number, required: true, min: 0, max: 10_000 })
  deductionBps!: number;

  /** Optional absolute distribution cap in minor units; null = no cap. */
  @Prop({ type: Number, min: 1, default: null })
  capMinor!: number | null;

  /** Explicitly configured wallet-credit timing for approved entitlements. */
  @Prop({ type: String, enum: Object.values(WalletCreditTiming), required: true })
  walletCreditTiming!: WalletCreditTiming;

  @Prop({ type: Date, required: true })
  effectiveDate!: Date;

  @Prop({
    type: String,
    enum: Object.values(DistributionPolicyStatus),
    required: true,
    default: DistributionPolicyStatus.Draft,
  })
  status!: DistributionPolicyStatus;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  createdBy!: string;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  approvedBy!: string | null;

  @Prop({ type: Date, default: null })
  approvedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  activatedBy!: string | null;

  @Prop({ type: Date, default: null })
  activatedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  deactivatedBy!: string | null;

  @Prop({ type: Date, default: null })
  deactivatedAt!: Date | null;

  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const DistributionPolicySchema = SchemaFactory.createForClass(DistributionPolicy);

DistributionPolicySchema.index({ version: 1 }, { unique: true, name: 'uniq_public_policy_version' });
DistributionPolicySchema.index(
  { currency: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'ACTIVE' },
    name: 'uniq_active_policy_per_currency',
  },
);
DistributionPolicySchema.index({ status: 1, createdAt: -1 }, { name: 'policy_status_recent' });