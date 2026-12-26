import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import {
  GlobalEliteProgressReportStatus,
  GlobalEliteProjectStatus,
} from '../enums/global-elite.enum';

export type GlobalEliteProgressReportDocument = HydratedDocument<GlobalEliteProgressReport>;

export interface GlobalEliteMilestone {
  name: string;
  completed: boolean;
  completedAt: Date | null;
  notes: string | null;
}

/**
 * Construction progress report (Phase 9). Published reports are immutable:
 * corrections are made by creating a new version reference that
 * `supersedesReference` points back to, so published history is preserved.
 */
@Schema({ timestamps: true, collection: 'global_elite_progress_reports', versionKey: false })
export class GlobalEliteProgressReport {
  /** Public report reference (`GER…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  projectReference!: string;

  /** Version within the project; ascending and unique per project. */
  @Prop({ type: Number, required: true, min: 1 })
  version!: number;

  @Prop({ type: String, required: true, trim: true, maxlength: 200 })
  title!: string;

  @Prop({ type: Date, required: true })
  reportingDate!: Date;

  @Prop({ type: String, trim: true, maxlength: 120, default: null })
  reportingPeriod!: string | null;

  @Prop({ type: String, required: true, trim: true, maxlength: 6000 })
  progressDescription!: string;

  @Prop({
    type: String,
    enum: Object.values(GlobalEliteProjectStatus),
    required: true,
  })
  projectStatusAtReport!: GlobalEliteProjectStatus;

  @Prop({
    type: [
      {
        name: { type: String, required: true },
        completed: { type: Boolean, default: false },
        completedAt: { type: Date, default: null },
        notes: { type: String, default: null },
      },
    ],
    default: [],
  })
  milestones!: GlobalEliteMilestone[];

  @Prop({ type: [String], default: [] })
  documentReferences!: string[];

  @Prop({ type: [String], default: [] })
  imageReferences!: string[];

  @Prop({
    type: String,
    enum: Object.values(GlobalEliteProgressReportStatus),
    required: true,
    default: GlobalEliteProgressReportStatus.Draft,
  })
  status!: GlobalEliteProgressReportStatus;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  createdBy!: string;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  updatedBy!: string | null;

  @Prop({ type: Date, default: null })
  publishedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  publishedBy!: string | null;

  @Prop({ type: Date, default: null })
  withdrawnAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 1000, default: null })
  withdrawalReason!: string | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  supersedesReference!: string | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const GlobalEliteProgressReportSchema = SchemaFactory.createForClass(
  GlobalEliteProgressReport,
);

GlobalEliteProgressReportSchema.index({ reference: 1 }, { unique: true, name: 'uniq_ge_report_reference' });
GlobalEliteProgressReportSchema.index(
  { projectReference: 1, version: 1 },
  { unique: true, name: 'uniq_ge_report_project_version' },
);
GlobalEliteProgressReportSchema.index(
  { projectReference: 1, status: 1, reportingDate: -1 },
  { name: 'ge_report_project_status_date' },
);