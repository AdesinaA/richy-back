import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { applyAppendOnlyImmutability } from '../../common/persistence/immutability.util';
import {
  FinancialEntryDirection,
  FinancialEntryStatus,
  FinancialEntryType,
} from '../enums/financial-entry.enum';

export type ProjectFinancialEntryDocument = HydratedDocument<ProjectFinancialEntry>;

/**
 * Immutable project financial ledger (Phase 8). Only realized income/expense
 * and controlled adjustments are recorded here: investment contributions and
 * estimated asset appreciation are not project income. Entries are never
 * edited or deleted; corrections are compensating ADJUSTMENT entries that
 * reference the original entry. Only APPROVED entries affect performance.
 */
@Schema({ timestamps: true, collection: 'project_financial_entries', versionKey: false })
export class ProjectFinancialEntry {
  /** Public entry reference (`FE…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  projectReference!: string;

  @Prop({ type: Types.ObjectId, ref: 'InvestmentProject', required: true })
  projectRef!: Types.ObjectId;

  @Prop({ type: String, trim: true, uppercase: true, maxlength: 32, default: null })
  cycleId!: string | null;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  periodReference!: string;

  @Prop({ type: Types.ObjectId, ref: 'AccountingPeriod', required: true })
  periodRef!: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(FinancialEntryType), required: true })
  entryType!: FinancialEntryType;

  @Prop({ type: String, enum: Object.values(FinancialEntryDirection), required: true })
  direction!: FinancialEntryDirection;

  /** Positive integer amount in minor units; direction carries the sign. */
  @Prop({ type: Number, required: true, min: 1 })
  amountMinor!: number;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  @Prop({ type: Date, required: true })
  transactionDate!: Date;

  @Prop({ type: Date, required: true, default: () => new Date() })
  recordedAt!: Date;

  /** Identifiable source record (invoice, statement, disposal contract, …). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 128 })
  sourceReference!: string;

  @Prop({ type: String, trim: true, maxlength: 300, default: null })
  supportingReference!: string | null;

  @Prop({ type: String, required: true, trim: true, maxlength: 500 })
  description!: string;

  /** Mandatory reason for ADJUSTMENT (including compensating) entries. */
  @Prop({ type: String, trim: true, maxlength: 500, default: null })
  reason!: string | null;

  /** For compensating entries: the APPROVED entry being corrected. */
  @Prop({ type: String, trim: true, uppercase: true, maxlength: 32, default: null })
  compensatingForReference!: string | null;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  enteredBy!: string;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  approvedBy!: string | null;

  @Prop({ type: Date, default: null })
  approvedAt!: Date | null;

  @Prop({
    type: String,
    enum: Object.values(FinancialEntryStatus),
    required: true,
    default: FinancialEntryStatus.Pending,
  })
  status!: FinancialEntryStatus;

  @Prop({ type: String, trim: true, maxlength: 500, default: null })
  rejectionReason!: string | null;

  @Prop({ type: String, trim: true, uppercase: true, maxlength: 128, default: null })
  idempotencyKey!: string | null;

  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const ProjectFinancialEntrySchema = SchemaFactory.createForClass(ProjectFinancialEntry);

// Financial entries are immutable except for the controlled PENDING ->
// APPROVED/REJECTED transition recorded by the ledger service.
applyAppendOnlyImmutability(ProjectFinancialEntrySchema, {
  collection: 'project_financial_entries',
  entity: 'project financial entry',
  transitionFields: ['status', 'approvedBy', 'approvedAt', 'rejectionReason'],
});

ProjectFinancialEntrySchema.index(
  { reference: 1 },
  { unique: true, name: 'uniq_public_financial_entry_reference' },
);
ProjectFinancialEntrySchema.index(
  { projectReference: 1, sourceReference: 1, entryType: 1 },
  { unique: true, name: 'uniq_financial_entry_source' },
);
ProjectFinancialEntrySchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    name: 'uniq_financial_entry_idempotency',
  },
);
ProjectFinancialEntrySchema.index(
  { projectReference: 1, periodReference: 1, status: 1 },
  { name: 'financial_entry_project_period_status' },
);
ProjectFinancialEntrySchema.index({ projectReference: 1, transactionDate: 1 }, { name: 'financial_entry_project_date' });
ProjectFinancialEntrySchema.index({ periodReference: 1, status: 1 }, { name: 'financial_entry_period_status' });