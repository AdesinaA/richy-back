import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { GlobalEliteApplicationStatus } from '../enums/global-elite.enum';

export type GlobalEliteApplicationDocument = HydratedDocument<GlobalEliteApplication>;

export interface GlobalEliteApplicationStatusChange {
  from: GlobalEliteApplicationStatus | null;
  to: GlobalEliteApplicationStatus;
  at: Date;
  by: string;
  reason: string | null;
}

/**
 * Member application to participate in a Global Elite project (Phase 9). The
 * requested amount is validated only against the stated $1,000–$100,000,000 USD
 * application boundary; it is not a contribution, reservation, ownership
 * record or confirmation of investment.
 */
@Schema({ timestamps: true, collection: 'global_elite_applications', versionKey: false })
export class GlobalEliteApplication {
  /** Public application reference (`GEA…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  /** Public member id (`RK…`) of the applying member. */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  memberId!: string;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  projectReference!: string;

  /** Requested investment amount in integer minor units (USD cents). */
  @Prop({ type: Number, required: true, min: 100_000, max: 10_000_000_000 })
  requestedAmountMinor!: number;

  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 3, default: 'USD' })
  currency!: string;

  @Prop({
    type: String,
    enum: Object.values(GlobalEliteApplicationStatus),
    required: true,
    default: GlobalEliteApplicationStatus.Draft,
  })
  status!: GlobalEliteApplicationStatus;

  @Prop({ type: String, trim: true, maxlength: 2000, default: null })
  memberNotes!: string | null;

  @Prop({ type: String, trim: true, maxlength: 2000, default: null })
  reviewNotes!: string | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  reviewedBy!: string | null;

  @Prop({ type: Date, default: null })
  reviewedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 1000, default: null })
  rejectionReason!: string | null;

  @Prop({ type: Date, default: null })
  submittedAt!: Date | null;

  @Prop({ type: Date, default: null })
  approvedAt!: Date | null;

  @Prop({ type: Date, default: null })
  rejectedAt!: Date | null;

  @Prop({ type: Date, default: null })
  withdrawnAt!: Date | null;

  @Prop({ type: [Object], default: [] })
  statusHistory!: GlobalEliteApplicationStatusChange[];

  createdAt?: Date;
  updatedAt?: Date;
}

export const GlobalEliteApplicationSchema = SchemaFactory.createForClass(GlobalEliteApplication);

GlobalEliteApplicationSchema.index({ reference: 1 }, { unique: true, name: 'uniq_ge_application_reference' });
GlobalEliteApplicationSchema.index({ memberId: 1, createdAt: -1 }, { name: 'ge_application_member_recent' });
GlobalEliteApplicationSchema.index({ projectReference: 1, status: 1 }, { name: 'ge_application_project_status' });
GlobalEliteApplicationSchema.index({ memberId: 1, status: 1 }, { name: 'ge_application_member_status' });