import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { AllocationStatus } from '../enums/project.enum';

export type InvestmentAllocationDocument = HydratedDocument<InvestmentAllocation>;

/**
 * Explicit allocation of a qualifying investment to a project (Phase 8).
 * An ACTIVE investment does not automatically fund a project: an
 * administrator records the allocation. Allocations are immutable financial
 * records and are never deleted.
 */
@Schema({ timestamps: true, collection: 'investment_allocations', versionKey: false })
export class InvestmentAllocation {
  /** Public allocation reference (`IA…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  investmentReference!: string;

  @Prop({ type: Types.ObjectId, ref: 'Investment', required: true })
  investmentRef!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  investmentApprovalReference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  projectReference!: string;

  @Prop({ type: Types.ObjectId, ref: 'InvestmentProject', required: true })
  projectRef!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  cycleId!: string;

  /** Public member id of the investing member (snapshot). */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  memberId!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 64, default: null })
  packageId!: string | null;

  @Prop({ type: Number, required: true, min: 1 })
  amountMinor!: number;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  @Prop({ type: Date, required: true })
  allocationDate!: Date;

  @Prop({
    type: String,
    enum: Object.values(AllocationStatus),
    required: true,
    default: AllocationStatus.Active,
  })
  status!: AllocationStatus;

  /** Public allocation policy version reference, when one exists. */
  @Prop({ type: String, trim: true, uppercase: true, maxlength: 32, default: null })
  policyVersion!: string | null;

  /** Public member id of the authorizing administrator. */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  authorizedBy!: string;

  @Prop({ type: String, trim: true, uppercase: true, maxlength: 128, default: null })
  idempotencyKey!: string | null;

  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const InvestmentAllocationSchema = SchemaFactory.createForClass(InvestmentAllocation);

InvestmentAllocationSchema.index(
  { reference: 1 },
  { unique: true, name: 'uniq_public_allocation_reference' },
);
InvestmentAllocationSchema.index(
  { investmentReference: 1, projectReference: 1, cycleId: 1 },
  { unique: true, name: 'uniq_allocation_investment_project_cycle' },
);
InvestmentAllocationSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    name: 'uniq_allocation_idempotency',
  },
);
InvestmentAllocationSchema.index({ projectReference: 1, status: 1 }, { name: 'allocation_project_status' });
InvestmentAllocationSchema.index({ investmentReference: 1, createdAt: -1 }, { name: 'allocation_investment_recent' });
InvestmentAllocationSchema.index({ memberId: 1, createdAt: -1 }, { name: 'allocation_member_recent' });