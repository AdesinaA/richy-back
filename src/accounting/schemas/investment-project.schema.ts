import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { ProjectCategory, ProjectStatus } from '../enums/project.enum';

export type InvestmentProjectDocument = HydratedDocument<InvestmentProject>;

export interface ProjectStatusChange {
  from: ProjectStatus | null;
  to: ProjectStatus;
  at: Date;
  by: string;
  reason: string | null;
}

/**
 * Investment project or asset pool (Phase 8). Projects are never deleted and
 * their currency is immutable after creation. Financial records (allocations,
 * ledger entries) reference the project by its public reference.
 */
@Schema({ timestamps: true, collection: 'investment_projects', versionKey: false })
export class InvestmentProject {
  /** Public project reference (`PJ…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 160 })
  name!: string;

  @Prop({ type: String, trim: true, maxlength: 2000, default: null })
  description!: string | null;

  @Prop({ type: String, enum: Object.values(ProjectCategory), required: true })
  category!: ProjectCategory;

  @Prop({ type: String, trim: true, maxlength: 200, default: null })
  location!: string | null;

  @Prop({
    type: String,
    enum: Object.values(ProjectStatus),
    required: true,
    default: ProjectStatus.Draft,
  })
  status!: ProjectStatus;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3 })
  currency!: string;

  @Prop({ type: Date, required: true })
  startDate!: Date;

  @Prop({ type: Date, default: null })
  endDate!: Date | null;

  /** Public member id of the administrator that created the project. */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  createdBy!: string;

  @Prop({ type: [Object], default: [] })
  statusHistory!: ProjectStatusChange[];

  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const InvestmentProjectSchema = SchemaFactory.createForClass(InvestmentProject);

InvestmentProjectSchema.index({ reference: 1 }, { unique: true, name: 'uniq_public_project_reference' });
InvestmentProjectSchema.index({ name: 1 }, { name: 'project_name_lookup' });
InvestmentProjectSchema.index({ status: 1, createdAt: -1 }, { name: 'project_status_recent' });
InvestmentProjectSchema.index({ category: 1, currency: 1 }, { name: 'project_category_currency' });