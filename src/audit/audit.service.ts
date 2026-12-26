import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { currentCorrelationId } from './audit-context';
import { generateAuditReference } from './audit-reference.util';
import { redactAuditText, redactAuditValue } from './audit-redaction.util';
import {
  FinancialAuditEvent,
  type FinancialAuditEventDocument,
} from './schemas/financial-audit-event.schema';

export type AuditOutcome = 'success' | 'failure';

export interface AuditEvent {
/** Stable machine-readable action name, e.g. `member.status.updated`. */
action: string;
outcome: AuditOutcome;
actorMemberId?: string;
actorRole?: string;
targetMemberId?: string;
/** Non-sensitive context only. Passwords, tokens and hashes are never passed here. */
metadata?: Record<string, string | number | boolean | null>;
}

/**
 * A financial audit event that is persisted to the append-only
 * `financial_audit_events` collection (Phase 10.2).
 */
export interface FinancialAuditEventInput {
/** Financial domain, e.g. `wallets`, `payments`, `commissions`, `accounting`, `global_elite`. */
module: string;
/** Entity type, e.g. `WALLET`, `PAYMENT`, `COMMISSION`, `DISTRIBUTION_BATCH`. */
entityType: string;
/** Public reference of the audited entity (never an internal ObjectId). */
entityReference: string;
/** Stable machine-readable action name, e.g. `wallet.adjusted`. */
eventType: string;
outcome: AuditOutcome;
actorMemberId?: string | null;
actorRole?: string | null;
/** Set for service/process actions that have no authenticated actor. */
actorService?: string | null;
/** When the audited action happened; defaults to now. */
occurredAt?: Date;
/** Correlation id of the originating request; defaults to the bound request context. */
correlationId?: string | null;
/** Idempotency key or source reference of the operation. */
sourceReference?: string | null;
previousState?: Record<string, unknown> | null;
newState?: Record<string, unknown> | null;
reason?: string | null;
relatedReferences?: string[];
metadata?: Record<string, unknown> | null;
}

/**
 * Audit trail for sensitive operations (authentication, role changes, account
 * status changes, session revocations) and for financial state changes
 * (Phase 10.2).
 *
 * Every event is emitted as a structured log record (ship to a SIEM) and
 * financial events are additionally persisted to the append-only
 * `financial_audit_events` collection. Persistence is best-effort: an audit
 * write failure is logged but never breaks the business operation that
 * succeeded, and callers that need the audit record to be part of their
 * transaction pass the MongoDB `session`.
 */
@Injectable()
export class AuditService {
private readonly logger = new Logger(AuditService.name);

constructor(
@InjectModel(FinancialAuditEvent.name)
private readonly auditModel: Model<FinancialAuditEventDocument>,
) {}

record(event: AuditEvent): void {
const payload = {
audit: true,
action: event.action,
outcome: event.outcome,
...(event.actorMemberId ? { actorMemberId: event.actorMemberId } : {}),
...(event.actorRole ? { actorRole: event.actorRole } : {}),
...(event.targetMemberId ? { targetMemberId: event.targetMemberId } : {}),
...(event.metadata ? { metadata: event.metadata } : {}),
at: new Date().toISOString(),
};

const line = JSON.stringify(payload);
if (event.outcome === 'failure') {
this.logger.warn(line);
} else {
this.logger.log(line);
}
}

/**
 * Persists one financial audit event to the append-only audit collection.
 *
 * Never throws: a persistence failure is logged and swallowed so that an
 * already-committed business change is never reported as failed. Pass the
 * business transaction `session` to make the audit record atomic with the
 * change it describes (a rollback then removes both).
 */
async recordFinancial(
event: FinancialAuditEventInput,
options: { session?: ClientSession } = {},
): Promise<FinancialAuditEventDocument | null> {
const payload = this.buildFinancialEvent(event);
try {
const [created] = await this.auditModel.create([payload], {
session: options.session,
});
return created ?? null;
} catch (error) {
// Inside a transaction the error must surface so the transaction rolls back
// atomically with the business change; outside one it is logged and ignored.
if (options.session?.inTransaction()) {
throw error;
}
this.logger.error(
`Failed to persist financial audit event ${event.eventType} for ${event.entityType}:${event.entityReference}`,
error instanceof Error ? error.stack : String(error),
);
return null;
}
}

private buildFinancialEvent(event: FinancialAuditEventInput) {
const isSystem = !event.actorMemberId;
return {
reference: generateAuditReference(),
module: event.module,
entityType: event.entityType,
entityReference: event.entityReference,
eventType: event.eventType,
outcome: event.outcome === 'success' ? ('SUCCESS' as const) : ('FAILURE' as const),
actorKind: isSystem ? ('SYSTEM' as const) : ('MEMBER' as const),
actorMemberId: event.actorMemberId ?? null,
actorRole: event.actorRole ?? null,
actorService: event.actorService ?? (isSystem ? 'richkris-backend' : null),
occurredAt: event.occurredAt ?? new Date(),
correlationId: event.correlationId ?? currentCorrelationId(),
sourceReference: event.sourceReference
? event.sourceReference.trim().toUpperCase()
: null,
previousState: redactAuditValue(event.previousState),
newState: redactAuditValue(event.newState),
reason: redactAuditText(event.reason),
relatedReferences: (event.relatedReferences ?? [])
.map((reference) => reference.trim().toUpperCase())
.filter((reference) => reference.length > 0)
.slice(0, 50),
metadata: redactAuditValue(event.metadata),
};
}
}