import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { applyAppendOnlyImmutability } from '../../common/persistence/immutability.util';

export type CommissionEventDocument = HydratedDocument<CommissionEvent>;

export enum CommissionEntityType {
  Cycle = 'CYCLE',
  Approval = 'APPROVAL',
  Commission = 'COMMISSION',
  Rule = 'RULE',
}

/**
 * Append-only audit trail for cycles, approvals, commissions and commission
 * rules. Documents are only ever inserted; nothing in the codebase can update
 * or delete a recorded event.
 */
@Schema({ timestamps: true, collection: 'commission_events', versionKey: false })
export class CommissionEvent {
  @Prop({ type: String, enum: Object.values(CommissionEntityType), required: true })
  entityType!: CommissionEntityType;

  /** Public reference of the entity (cycleId, approval ref, commission ref, versionId). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 64 })
  entityId!: string;

  @Prop({ type: Types.ObjectId, default: null })
  entityRef!: Types.ObjectId | null;

  /** Stable machine-readable action, e.g. `commission.generated`. */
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

  @Prop({ type: Object, default: null })
  metadata?: Record<string, string | number | boolean | null> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const CommissionEventSchema = SchemaFactory.createForClass(CommissionEvent);

applyAppendOnlyImmutability(CommissionEventSchema, {
  collection: 'commission_events',
  entity: 'commission event',
});

CommissionEventSchema.index(
  { entityType: 1, entityId: 1, at: 1 },
  { name: 'commission_event_timeline' },
);