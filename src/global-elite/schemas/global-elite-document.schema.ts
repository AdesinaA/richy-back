import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import {
  GlobalEliteDocumentAccess,
  GlobalEliteDocumentPublicationStatus,
  GlobalEliteDocumentType,
} from '../enums/global-elite.enum';

export type GlobalEliteDocumentDocument = HydratedDocument<GlobalEliteDocument>;

/**
 * Structured Global Elite document metadata (Phase 9). Only metadata and
 * storage references are stored; the binary content is held by the existing
 * storage layer and is never written into MongoDB.
 */
@Schema({ timestamps: true, collection: 'global_elite_documents', versionKey: false })
export class GlobalEliteDocument {
  /** Public document reference (`GED…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  projectReference!: string;

  @Prop({ type: String, enum: Object.values(GlobalEliteDocumentType), required: true })
  documentType!: GlobalEliteDocumentType;

  @Prop({ type: String, required: true, trim: true, maxlength: 200 })
  title!: string;

  @Prop({ type: String, trim: true, maxlength: 1000, default: null })
  description!: string | null;

  @Prop({ type: Number, required: true, min: 1 })
  version!: number;

  /** Storage key/URI produced by the storage layer (never file bytes). */
  @Prop({ type: String, required: true, trim: true, maxlength: 1024 })
  storageReference!: string;

  @Prop({ type: String, trim: true, maxlength: 200, default: null })
  fileName!: string | null;

  @Prop({ type: String, trim: true, maxlength: 128, default: null })
  mimeType!: string | null;

  @Prop({ type: Number, min: 0, default: null })
  sizeBytes!: number | null;

  @Prop({
    type: String,
    enum: Object.values(GlobalEliteDocumentPublicationStatus),
    required: true,
    default: GlobalEliteDocumentPublicationStatus.Draft,
  })
  publicationStatus!: GlobalEliteDocumentPublicationStatus;

  @Prop({
    type: String,
    enum: Object.values(GlobalEliteDocumentAccess),
    required: true,
    default: GlobalEliteDocumentAccess.AdminOnly,
  })
  accessClassification!: GlobalEliteDocumentAccess;

  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  uploadedBy!: string;

  @Prop({ type: Date, required: true })
  uploadedAt!: Date;

  @Prop({ type: Date, default: null })
  publishedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  publishedBy!: string | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  supersedesReference!: string | null;

  @Prop({ type: String, trim: true, maxlength: 1000, default: null })
  withdrawalReason!: string | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const GlobalEliteDocumentSchema = SchemaFactory.createForClass(GlobalEliteDocument);

GlobalEliteDocumentSchema.index({ reference: 1 }, { unique: true, name: 'uniq_ge_document_reference' });
GlobalEliteDocumentSchema.index({ projectReference: 1, version: 1 }, { name: 'ge_document_project_version' });
GlobalEliteDocumentSchema.index(
  { projectReference: 1, documentType: 1, version: 1 },
  { unique: true, name: 'uniq_ge_document_version' },
);
GlobalEliteDocumentSchema.index(
  { projectReference: 1, publicationStatus: 1, accessClassification: 1 },
  { name: 'ge_document_project_publication_access' },
);