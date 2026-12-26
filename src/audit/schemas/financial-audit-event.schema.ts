import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { applyAppendOnlyImmutability } from '../../common/persistence/immutability.util';

export type FinancialAuditEventDocument = HydratedDocument<FinancialAuditEvent>;

/** Outcome of the audited action. */
export type FinancialAuditOutcome = 'SUCCESS' | 'FAILURE';

/** Who caused the event: an authenticated actor or a system process. */
export type FinancialAuditActorKind = 'MEMBER' | 'SYSTEM';

/**
 * Persistent financial audit trail (Phase 10.2).
 *
 * One document per audited financial action. The record is append-only: the
 * schema blocks update/replace/delete through Mongoose middleware, and the
 * database role documented in the README removes write access to this
 * collection from the application user.
 *
 * Only identifiers and non-sensitive values are stored. Secrets, passwords,
 * tokens, hashes and unnecessary personal data are never passed in; the
 * `redactAuditValue` helper strips sensitive keys before persistence.
 */
@Schema({ timestamps: true, collection: 'financial_audit_events', versionKey: false })
export class FinancialAuditEvent {
  /** Unique audit event reference (`AU…`). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  reference!: string;

  /** Financial domain, e.g. `payments`, `wallets`, `commissions`, `accounting`, `global_elite`. */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  module!: string;

  /** Entity type, e.g. `PAYMENT`, `WALLET_TRANSACTION`, `COMMISSION`. */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 64 })
  entityType!: string;

  /** Public reference of the audited entity (never an internal ObjectId). */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 128 })
  entityReference!: string;

  /** Stable machine-readable action name, e.g. `wallet.adjusted`. */
  @Prop({ type: String, required: true, trim: true, maxlength: 128 })
  eventType!: string;

  @Prop({ type: String, required: true, enum: ['SUCCESS', 'FAILURE'] })
  outcome!: FinancialAuditOutcome;

  /** `MEMBER` for an authenticated actor, `SYSTEM` for a service/process. */
  @Prop({ type: String, required: true, enum: ['MEMBER', 'SYSTEM'], default: 'SYSTEM' })
  actorKind!: FinancialAuditActorKind;

  /** Public member id of the responsible actor (null for system events). */
  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  actorMemberId!: string | null;

  @Prop({ type: String, trim: true, maxlength: 32, default: null })
  actorRole!: string | null;

  /** Responsible service or process for system-generated events. */
  @Prop({ type: String, trim: true, maxlength: 128, default: null })
  actorService!: string | null;

  /** When the audited action happened. */
  @Prop({ type: Date, required: true, default: () => new Date() })
  occurredAt!: Date;

  /** Correlation id of the originating HTTP request (never a token). */
  @Prop({ type: String, trim: true, maxlength: 128, default: null })
  correlationId!: string | null;

  /** Idempotency key or source reference of the operation, when one exists. */
  @Prop({ type: String, trim: true, uppercase: true, maxlength: 128, default: null })
  sourceReference!: string | null;

  /** Relevant previous values (redacted). */
  @Prop({ type: Object, default: null })
  previousState!: Record<string, unknown> | null;

  /** Relevant new/changed values (redacted). */
  @Prop({ type: Object, default: null })
  newState!: Record<string, unknown> | null;

  /** Administrative explanation or business reason, when applicable. */
  @Prop({ type: String, trim: true, maxlength: 500, default: null })
  reason!: string | null;

  /** Related transaction or reference ids (redacted, non-sensitive). */
  @Prop({ type: [String], default: [] })
  relatedReferences!: string[];

  /** Non-sensitive metadata (redacted). */
  @Prop({ type: Object, default: null })
  metadata!: Record<string, unknown> | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const FinancialAuditEventSchema = SchemaFactory.createForClass(FinancialAuditEvent);

applyAppendOnlyImmutability(FinancialAuditEventSchema, {
  collection: 'financial_audit_events',
  entity: 'financial audit event',
});

// Unique audit event reference.
FinancialAuditEventSchema.index(
  { reference: 1 },
  { unique: true, name: 'uniq_financial_audit_reference' },
);

// Entity history: newest first, stable ordering by _id.
FinancialAuditEventSchema.index(
  { entityType: 1, entityReference: 1, occurredAt: -1, _id: -1 },
  { name: 'financial_audit_entity_timeline' },
);

// Actor history.
FinancialAuditEventSchema.index(
  { actorMemberId: 1, occurredAt: -1, _id: -1 },
  { name: 'financial_audit_actor_timeline' },
);

// Event type filtering within a module.
FinancialAuditEventSchema.index(
  { module: 1, eventType: 1, occurredAt: -1 },
  { name: 'financial_audit_module_event_recent' },
);

// Time-range scans across all domains.
FinancialAuditEventSchema.index(
  { occurredAt: -1, _id: -1 },
  { name: 'financial_audit_occurred_recent' },
);

// Correlation lookup for a request.
FinancialAuditEventSchema.index(
  { correlationId: 1 },
  {
    name: 'financial_audit_correlation',
    partialFilterExpression: { correlationId: { $type: 'string' } },
  },
);