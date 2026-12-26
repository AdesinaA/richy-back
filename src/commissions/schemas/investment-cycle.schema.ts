import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { InvestmentCycleStatus } from '../enums/investment-cycle-status.enum';

export type InvestmentCycleDocument = HydratedDocument<InvestmentCycle>;

/**
 * Investment cycle: a named window during which ACTIVE investments can be
 * approved into a cycle. Historical cycle records are never deleted and an
 * approval keeps its own snapshot of the cycle it was approved for.
 */
@Schema({ timestamps: true, collection: 'investment_cycles', versionKey: false })
export class InvestmentCycle {
  /** Stable public cycle identifier (`IC…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  cycleId!: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 120 })
  name!: string;

  @Prop({ type: String, trim: true, maxlength: 500, default: null })
  description!: string | null;

  @Prop({ type: Date, required: true })
  startsAt!: Date;

  @Prop({ type: Date, required: true })
  endsAt!: Date;

  @Prop({
    type: String,
    enum: Object.values(InvestmentCycleStatus),
    default: InvestmentCycleStatus.Draft,
    required: true,
  })
  status!: InvestmentCycleStatus;

  /** Public member id of the administrator that created the cycle. */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  createdBy!: string;

  @Prop({ type: Date, default: null })
  openedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  openedBy!: string | null;

  @Prop({ type: Date, default: null })
  closedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  closedBy!: string | null;

  @Prop({ type: Date, default: null })
  cancelledAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  cancelledBy!: string | null;

  @Prop({ type: String, trim: true, maxlength: 500, default: null })
  cancellationReason!: string | null;

  /** Non-sensitive metadata only. */
  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const InvestmentCycleSchema = SchemaFactory.createForClass(InvestmentCycle);

InvestmentCycleSchema.index({ cycleId: 1 }, { unique: true, name: 'uniq_public_cycle_id' });
InvestmentCycleSchema.index({ status: 1, startsAt: 1 }, { name: 'cycle_status_window' });
InvestmentCycleSchema.index({ createdAt: -1 }, { name: 'cycle_created_desc' });