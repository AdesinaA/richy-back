import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { AccountingPeriodStatus } from '../enums/accounting-period.enum';

export type AccountingPeriodDocument = HydratedDocument<AccountingPeriod>;

/**
 * Quarterly accounting period (Phase 8). Periods are calendar quarters, not
 * investment cycles. Closed periods are immutable: corrections to them use
 * compensating entries in an open period plus a restatement snapshot.
 */
@Schema({ timestamps: true, collection: 'accounting_periods', versionKey: false })
export class AccountingPeriod {
  /** Deterministic public reference `PD-<year>-Q<n>`. */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  @Prop({ type: Number, required: true, min: 2000, max: 9999 })
  year!: number;

  @Prop({ type: Number, required: true, min: 1, max: 4 })
  quarter!: number;

  @Prop({ type: Date, required: true })
  startDate!: Date;

  @Prop({ type: Date, required: true })
  endDate!: Date;

  @Prop({
    type: String,
    enum: Object.values(AccountingPeriodStatus),
    required: true,
    default: AccountingPeriodStatus.Draft,
  })
  status!: AccountingPeriodStatus;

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

  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const AccountingPeriodSchema = SchemaFactory.createForClass(AccountingPeriod);

AccountingPeriodSchema.index({ reference: 1 }, { unique: true, name: 'uniq_public_period_reference' });
AccountingPeriodSchema.index({ year: 1, quarter: 1 }, { unique: true, name: 'uniq_period_year_quarter' });
AccountingPeriodSchema.index({ status: 1, startDate: 1 }, { name: 'period_status_window' });