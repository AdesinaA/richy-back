import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import {
  GlobalEliteConstructionCategory,
  GlobalEliteProjectStatus,
} from '../enums/global-elite.enum';

export type GlobalEliteProjectDocument = HydratedDocument<GlobalEliteProject>;

export interface GlobalEliteProjectStatusChange {
  from: GlobalEliteProjectStatus | null;
  to: GlobalEliteProjectStatus;
  at: Date;
  by: string;
  reason: string | null;
}

/**
 * Richkris Global Elite construction project (Phase 9). Never deleted. Carries
 * only administrative/project data: no funding targets, capacity, ownership
 * structure, return or distribution fields exist because those rules are not
 * approved yet.
 */
@Schema({ timestamps: true, collection: 'global_elite_projects', versionKey: false })
export class GlobalEliteProject {
  /** Public project reference (`GEP…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 160 })
  name!: string;

  @Prop({ type: String, trim: true, maxlength: 4000, default: null })
  description!: string | null;

  /** High-level published-style overview of the offering; no financial promises. */
  @Prop({ type: String, trim: true, maxlength: 4000, default: null })
  investmentOverview!: string | null;

  @Prop({
    type: String,
    enum: Object.values(GlobalEliteConstructionCategory),
    required: true,
  })
  constructionCategory!: GlobalEliteConstructionCategory;

  @Prop({ type: String, trim: true, maxlength: 240, default: null })
  location!: string | null;

  @Prop({
    type: String,
    enum: Object.values(GlobalEliteProjectStatus),
    required: true,
    default: GlobalEliteProjectStatus.Draft,
  })
  status!: GlobalEliteProjectStatus;

  /** True when the project's published information may be shown to members. */
  @Prop({ type: Boolean, default: false })
  published!: boolean;

  @Prop({ type: Date, default: null })
  publishedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  publishedBy!: string | null;

  /** Administrative-only notes. Never returned by any member-facing endpoint. */
  @Prop({ type: String, trim: true, maxlength: 4000, default: null })
  internalNotes!: string | null;

  /** References to stored project images (existing storage conventions only; no direct uploads here). */
  @Prop({ type: [String], default: [] })
  imageReferences!: string[];

  /** References to `global_elite_documents` records attached to the project. */
  @Prop({ type: [String], default: [] })
  documentReferences!: string[];

  /** Public member id of the administrator that created the project. */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  createdBy!: string;

  @Prop({ type: [Object], default: [] })
  statusHistory!: GlobalEliteProjectStatusChange[];

  createdAt?: Date;
  updatedAt?: Date;
}

export const GlobalEliteProjectSchema = SchemaFactory.createForClass(GlobalEliteProject);

GlobalEliteProjectSchema.index({ reference: 1 }, { unique: true, name: 'uniq_ge_project_reference' });
GlobalEliteProjectSchema.index({ status: 1, createdAt: -1 }, { name: 'ge_project_status_recent' });
GlobalEliteProjectSchema.index({ published: 1, status: 1 }, { name: 'ge_project_published_status' });
GlobalEliteProjectSchema.index({ constructionCategory: 1 }, { name: 'ge_project_category' });