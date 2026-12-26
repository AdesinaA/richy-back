import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { CommissionStatus } from '../enums/commission-status.enum';

export type CommissionDocument = HydratedDocument<Commission>;

/**
 * Commission ledger entry. One document per (investment approval, sponsor
 * generation). Monetary values and beneficiary identity are written once at
 * generation time and are never editable afterwards; only the controlled
 * status transitions touch the record.
 *
 * The unique indexes `uniq_commission_approval_generation` and
 * `uniq_public_commission_reference` enforce no duplicate commissions at the
 * database level, not only in application checks.
 */
@Schema({ timestamps: true, collection: 'commissions', versionKey: false })
export class Commission {
  /** Public commission reference (`CM…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  /** Public reference of the investment that produced this commission. */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  sourceInvestmentReference!: string;

  @Prop({ type: Types.ObjectId, ref: 'Investment', required: true })
  sourceInvestmentRef!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  investmentApprovalReference!: string;

  @Prop({ type: Types.ObjectId, ref: 'InvestmentApproval', required: true })
  investmentApprovalRef!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  cycleId!: string;

  /** Public member id of the commission beneficiary (sponsor ancestor). */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  beneficiaryMemberId!: string;

  @Prop({ type: Types.ObjectId, ref: 'Member', required: true })
  beneficiaryRef!: Types.ObjectId;

  /** Public member id of the investing member. */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  sourceInvestorMemberId!: string;

  /** Sponsor generation of the beneficiary (1 = direct sponsor). */
  @Prop({ type: Number, required: true, min: 1 })
  generation!: number;

  /** Original qualifying investment amount in integer minor units. */
  @Prop({ type: Number, required: true, min: 1 })
  originalAmountMinor!: number;

  @Prop({ type: Number, required: true, min: 0, max: 10_000 })
  commissionRateBps!: number;

  @Prop({ type: Number, required: true, min: 0 })
  commissionAmountMinor!: number;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  commissionRuleVersion!: string;

  /** Snapshot of the rule facts used for this calculation. */
  @Prop({ type: Object, default: null })
  ruleSnapshot?: {
    maxGeneration: number;
    maxAggregateBps: number;
    rates: Array<{ generation: number; rateBps: number }>;
  } | null;

  @Prop({
    type: String,
    enum: Object.values(CommissionStatus),
    default: CommissionStatus.Pending,
    required: true,
  })
  status!: CommissionStatus;

  @Prop({ type: String, trim: true, uppercase: true, maxlength: 128, default: null })
  idempotencyKey!: string | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  approvedBy!: string | null;

  @Prop({ type: Date, default: null })
  approvedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  paidBy!: string | null;

  @Prop({ type: Date, default: null })
  paidAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 128, default: null })
  settlementReference!: string | null;

  /**
   * Public payout reference that allocates or settles this commission (Phase 7).
   * Set when a payout settlement allocates the commission or when the
   * commission is marked PAID; never cleared.
   */
  @Prop({ type: String, trim: true, uppercase: true, maxlength: 32, default: null })
  payoutReference!: string | null;

  @Prop({ type: Date, default: null })
  payoutAllocatedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  reversedBy!: string | null;

  @Prop({ type: Date, default: null })
  reversedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 500, default: null })
  reversalReason!: string | null;

  /** Reference of the compensating record created when a PAID commission is reversed. */
  @Prop({ type: String, trim: true, uppercase: true, maxlength: 32, default: null })
  compensatingReference!: string | null;

  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const CommissionSchema = SchemaFactory.createForClass(Commission);

CommissionSchema.index({ reference: 1 }, { unique: true, name: 'uniq_public_commission_reference' });
CommissionSchema.index(
  { investmentApprovalRef: 1, generation: 1 },
  { unique: true, name: 'uniq_commission_approval_generation' },
);
CommissionSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    name: 'uniq_commission_idempotency_key',
  },
);
CommissionSchema.index({ beneficiaryMemberId: 1, createdAt: -1 }, { name: 'commission_beneficiary_recent' });
CommissionSchema.index({ sourceInvestorMemberId: 1, createdAt: -1 }, { name: 'commission_investor_recent' });
CommissionSchema.index({ sourceInvestmentReference: 1, createdAt: -1 }, { name: 'commission_investment_recent' });
CommissionSchema.index({ cycleId: 1, createdAt: -1 }, { name: 'commission_cycle_recent' });
CommissionSchema.index({ status: 1, createdAt: -1 }, { name: 'commission_status_recent' });
CommissionSchema.index({ currency: 1, createdAt: -1 }, { name: 'commission_currency_recent' });
CommissionSchema.index({ generation: 1, createdAt: -1 }, { name: 'commission_generation_recent' });
CommissionSchema.index(
  { payoutReference: 1 },
  {
    partialFilterExpression: { payoutReference: { $type: 'string' } },
    name: 'commission_payout_lookup',
  },
);