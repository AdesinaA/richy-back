import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { applyAppendOnlyImmutability } from '../../common/persistence/immutability.util';

export type ProjectPerformanceSnapshotDocument = HydratedDocument<ProjectPerformanceSnapshot>;

/**
 * Immutable performance calculation snapshot (Phase 8). A new version is
 * appended whenever underyling approved entries change; historical snapshots
 * are never overwritten and remain reproducible from their source entries.
 */
@Schema({ timestamps: true, collection: 'project_performance_snapshots', versionKey: false })
export class ProjectPerformanceSnapshot {
  /** Public snapshot reference (`PS…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  projectReference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  periodReference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  @Prop({ type: Number, required: true, min: 1 })
  version!: number;

  /** Algorithm version of the calculation code. */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  calculationVersion!: string;

  @Prop({ type: Date, required: true })
  calculationTimestamp!: Date;

  /** Approved financial entry references included in the calculation. */
  @Prop({ type: [String], default: [] })
  financialEntryReferences!: string[];

  /** Cumulative realized result of approved entries before the period start. */
  @Prop({ type: Number, required: true })
  openingBalanceMinor!: number;

  @Prop({ type: Number, required: true, min: 0 })
  realizedIncomeMinor!: number;

  @Prop({ type: Number, required: true, min: 0 })
  realizedDisposalIncomeMinor!: number;

  @Prop({ type: Number, required: true, min: 0 })
  operatingExpensesMinor!: number;

  @Prop({ type: Number, required: true, min: 0 })
  acquisitionExpensesMinor!: number;

  @Prop({ type: Number, required: true, min: 0 })
  otherApprovedExpensesMinor!: number;

  /** Net signed value of approved ADJUSTMENT entries in the period. */
  @Prop({ type: Number, required: true })
  adjustmentsNetMinor!: number;

  @Prop({ type: Number, required: true, min: 0 })
  reserveAllocationsMinor!: number;

  @Prop({ type: Number, required: true, min: 0 })
  reserveReleasesMinor!: number;

  @Prop({ type: Number, required: true })
  realizedNetOperatingResultMinor!: number;

  @Prop({ type: Number, required: true })
  netRealizedResultMinor!: number;

  @Prop({ type: Number, required: true })
  closingBalanceMinor!: number;

  /** Null when no approved distribution policy applies to the project. */
  @Prop({ type: Number, default: null })
  availableForPotentialDistributionMinor!: number | null;

  /** Policy version used for the distributable amount, when one was applied. */
  @Prop({ type: String, trim: true, uppercase: true, maxlength: 32, default: null })
  policyVersion!: string | null;

  @Prop({ type: String, required: true, trim: true, maxlength: 32, default: 'CALCULATED' })
  approvalStatus!: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 64 })
  calculatedBy!: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const ProjectPerformanceSnapshotSchema = SchemaFactory.createForClass(ProjectPerformanceSnapshot);

applyAppendOnlyImmutability(ProjectPerformanceSnapshotSchema, {
  collection: 'project_performance_snapshots',
  entity: 'project performance snapshot',
});

ProjectPerformanceSnapshotSchema.index(
  { reference: 1 },
  { unique: true, name: 'uniq_public_performance_reference' },
);
ProjectPerformanceSnapshotSchema.index(
  { projectReference: 1, periodReference: 1, version: 1 },
  { unique: true, name: 'uniq_performance_project_period_version' },
);
ProjectPerformanceSnapshotSchema.index(
  { projectReference: 1, periodReference: 1, version: -1 },
  { name: 'performance_project_period_recent' },
);