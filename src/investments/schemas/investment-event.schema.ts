import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';

export type InvestmentEventDocument = HydratedDocument<InvestmentEvent>;

export enum InvestmentEntityType {
  Investment = 'INVESTMENT',
  Package = 'PACKAGE',
}

/**
 * Append-only audit trail for investments and package administration. Documents
 * are only ever inserted; there is no update or delete path, so the history of
 * an investment (or a package) can be replayed for review.
 */
@Schema({ timestamps: true, collection: 'investment_events', versionKey: false })
export class InvestmentEvent {
  @Prop({ type: String, enum: Object.values(InvestmentEntityType), required: true })
  entityType!: InvestmentEntityType;

  /** Public reference of the entity (investment reference or packageId). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 64 })
  entityId!: string;

  @Prop({ type: Types.ObjectId, default: null })
  entityRef!: Types.ObjectId | null;

  /** Stable machine-readable action, e.g. `investment.activated`. */
  @Prop({ type: String, required: true, trim: true, maxlength: 64 })
  action!: string;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  actorMemberId!: string | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  actorRole!: string | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  previousStatus!: string | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  newStatus!: string | null;

  @Prop({ type: Date, default: () => new Date() })
  at!: Date;

  /** Non-sensitive context only; never secrets, tokens or card data. */
  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const InvestmentEventSchema = SchemaFactory.createForClass(InvestmentEvent);

InvestmentEventSchema.index({ entityType: 1, entityId: 1, at: 1 }, { name: 'investment_event_timeline' });