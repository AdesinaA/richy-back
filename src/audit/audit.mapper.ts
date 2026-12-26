import type { FinancialAuditEventDocument } from './schemas/financial-audit-event.schema';
import type { FinancialAuditEventDto } from './dto/audit-response.dto';

/** Maps a persisted audit event to its public DTO. */
export function toFinancialAuditEventDto(doc: FinancialAuditEventDocument): FinancialAuditEventDto {
  return {
    reference: doc.reference,
    module: doc.module,
    entityType: doc.entityType,
    entityReference: doc.entityReference,
    eventType: doc.eventType,
    outcome: doc.outcome,
    actorKind: doc.actorKind,
    actorMemberId: doc.actorMemberId ?? null,
    actorRole: doc.actorRole ?? null,
    actorService: doc.actorService ?? null,
    occurredAt: (doc.occurredAt ?? doc.createdAt ?? new Date()).toISOString(),
    correlationId: doc.correlationId ?? null,
    sourceReference: doc.sourceReference ?? null,
    previousState: doc.previousState ?? null,
    newState: doc.newState ?? null,
    reason: doc.reason ?? null,
    relatedReferences: doc.relatedReferences ?? [],
    metadata: doc.metadata ?? null,
  };
}

/** Standard page envelope matching the other list responses. */
export function auditPaged<T>(items: T[], total: number, page: number, limit: number) {
  return {
    items,
    total,
    page,
    limit,
    pages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}