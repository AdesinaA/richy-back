import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';

export type InvestmentApprovalDocument = HydratedDocument<InvestmentApproval>;

export enum InvestmentApprovalStatus {
  Approved = 'APPROVED',
}

export interface ApprovalSkipRecord {
  generation: number;
  reason: string;
  sponsorPublicId: string | null;
}

/**
 * Investment cycle approval: the explicit record that an investment was
 * approved into an investment cycle and that commissions were generated for
 * that approval. The approval + commission entries are written in one MongoDB
 * transaction, so an approval can never exist without its commission result.
 *
 * One investment can be approved for one cycle only; the unique index
 * `uniq_investment_cycle_approval` enforces it at the database level.
 */
@Schema({ timestamps: true, collection: 'investment_approvals', versionKey: false })
export class InvestmentApproval {
  /** Public approval reference (`AP…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  approvalReference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  investmentReference!: string;

  @Prop({ type: Types.ObjectId, ref: 'Investment', required: true })
  investmentRef!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  cycleId!: string;

  @Prop({ type: Types.ObjectId, ref: 'InvestmentCycle', required: true })
  cycleRef!: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(InvestmentApprovalStatus), required: true })
  status!: InvestmentApprovalStatus;

  /** Public member id of the investing member. */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  investorMemberId!: string;

  /** Original investment amount snapshot (integer minor units). */
  @Prop({ type: Number, required: true, min: 1 })
  amountMinor!: number;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  @Prop({ type: String, trim: true, uppercase: true, maxlength: 64, default: null })
  packageId!: string | null;

  @Prop({ type: Number, default: null })
  packageVersion!: number | null;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  commissionRuleVersion!: string;

  /** Aggregate cap in basis points snapshot from the resolved rule version. */
  @Prop({ type: Number, required: true, min: 0, max: 10_000 })
  maxAggregateBps!: number;

  /** Aggregate cap in minor units for this investment. */
  @Prop({ type: Number, required: true, min: 0 })
  aggregateCapMinor!: number;

  /** Deterministic idempotency key of the commission generation. */
  @Prop({ type: String, required: true, trim: true, maxlength: 128 })
  commissionGenerationReference!: string;

  /** Public member id of the approving administrator. */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  approvedBy!: string;

  @Prop({ type: Date, required: true })
  approvedAt!: Date;

  /** Generations traversed and why some did not receive a commission. */
  @Prop({ type: [Object], default: [] })
  skippedGenerations!: ApprovalSkipRecord[];

  @Prop({ type: Number, required: true, min: 0 })
  generationsTraversed!: number;

  @Prop({ type: Number, required: true, min: 0 })
  eligibleBeneficiaries!: number;

  @Prop({ type: Number, required: true, min: 0 })
  aggregateCommissionMinor!: number;

  @Prop({ type: Number, required: true, min: 0 })
  remainingCapMinor!: number;

  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const InvestmentApprovalSchema = SchemaFactory.createForClass(InvestmentApproval);

InvestmentApprovalSchema.index(
  { approvalReference: 1 },
  { unique: true, name: 'uniq_public_approval_reference' },
);
InvestmentApprovalSchema.index(
  { investmentRef: 1, cycleRef: 1 },
  { unique: true, name: 'uniq_investment_cycle_approval' },
);
InvestmentApprovalSchema.index({ investmentRef: 1, approvedAt: -1 }, { name: 'approval_investment_recent' });
InvestmentApprovalSchema.index({ cycleId: 1, approvedAt: -1 }, { name: 'approval_cycle_recent' });