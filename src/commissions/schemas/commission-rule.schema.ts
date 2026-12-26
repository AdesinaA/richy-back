import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { CommissionRuleStatus } from '../enums/commission-rule-status.enum';

export type CommissionRuleDocument = HydratedDocument<CommissionRule>;

/** One generation's rate inside a commission-rule version. */
@Schema({ _id: false })
export class CommissionRate {
  /** Sponsor generation (1 = direct sponsor). */
  @Prop({ type: Number, required: true, min: 1 })
  generation!: number;

  /** Basis points of the ORIGINAL investment amount (10% = 1000). */
  @Prop({ type: Number, required: true, min: 0, max: 10_000 })
  rateBps!: number;
}

export const CommissionRateSchema = SchemaFactory.createForClass(CommissionRate);

/**
 * Versioned commission rules. A rule version is immutable once activated: if
 * it has already generated a commission it can never be edited or re-used, a
 * new version must be created. Historical commission entries keep a snapshot
 * of the rule version and rates they were calculated with.
 */
@Schema({ timestamps: true, collection: 'commission_rules', versionKey: false })
export class CommissionRule {
  /** Stable rule version identifier (`CR-1`, `CR-2`, …) or custom. */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  versionId!: string;

  @Prop({ type: Number, required: true, min: 1 })
  versionNumber!: number;

  @Prop({ type: String, trim: true, maxlength: 120, default: null })
  name!: string | null;

  /** Currency the rule applies to; `*` means any currency. */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  @Prop({ type: [CommissionRateSchema], required: true })
  rates!: CommissionRate[];

  /** Highest generation that can receive a commission. */
  @Prop({ type: Number, required: true, min: 1, max: 100 })
  maxGeneration!: number;

  /** Aggregate cap in basis points of the original investment amount (30% = 3000). */
  @Prop({ type: Number, required: true, min: 0, max: 10_000 })
  maxAggregateBps!: number;

  @Prop({ type: Date, required: true })
  effectiveFrom!: Date;

  @Prop({
    type: String,
    enum: Object.values(CommissionRuleStatus),
    default: CommissionRuleStatus.Draft,
    required: true,
  })
  status!: CommissionRuleStatus;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  createdBy!: string;

  @Prop({ type: Date, default: null })
  activatedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  activatedBy!: string | null;

  @Prop({ type: Date, default: null })
  deactivatedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  deactivatedBy!: string | null;

  /** True once any commission has been generated with this version. */
  @Prop({ type: Boolean, default: false })
  used!: boolean;

  @Prop({ type: Date, default: null })
  firstUsedAt!: Date | null;

  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const CommissionRuleSchema = SchemaFactory.createForClass(CommissionRule);

CommissionRuleSchema.index({ versionId: 1 }, { unique: true, name: 'uniq_rule_version_id' });
CommissionRuleSchema.index({ versionNumber: 1 }, { unique: true, name: 'uniq_rule_version_number' });
CommissionRuleSchema.index({ status: 1, currency: 1, effectiveFrom: -1 }, { name: 'rule_active_lookup' });
CommissionRuleSchema.index(
  { status: 1, currency: 1 },
  {
    unique: true,
    partialFilterExpression: { status: CommissionRuleStatus.Active },
    name: 'uniq_active_rule_per_currency',
  },
);