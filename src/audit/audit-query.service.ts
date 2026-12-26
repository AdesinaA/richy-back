import { Injectable } from '@nestjs/common';
import { HttpStatus } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { FilterQuery, Model, SortOrder } from 'mongoose';
import { AppException } from '../common/exceptions/app.exception';
import { auditPaged, toFinancialAuditEventDto } from './audit.mapper';
import type { ListAuditEventsQueryDto } from './dto/audit-query.dto';
import type {
  AuditImmutabilityReportDto,
  FinancialAuditEventListResponseDto,
} from './dto/audit-response.dto';
import {
  FinancialAuditEvent,
  type FinancialAuditEventDocument,
} from './schemas/financial-audit-event.schema';

const MAX_RANGE_DAYS = 366;
const TIMELINE_LIMIT = 200;

/**
 * Read-only query surface for the persisted financial audit trail (Phase 10.2).
 *
 * There is no write path here by design: audit events are only ever appended by
 * `AuditService.recordFinancial()` and the collection itself is append-only.
 */
@Injectable()
export class AuditQueryService {
  constructor(
    @InjectModel(FinancialAuditEvent.name)
    private readonly auditModel: Model<FinancialAuditEventDocument>,
  ) {}

  /** Paginated listing of financial audit events, newest first. */
  async listEvents(query: ListAuditEventsQueryDto): Promise<FinancialAuditEventListResponseDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const filter = this.buildFilter(query);

    const sort: Record<string, SortOrder> = { occurredAt: -1, _id: -1 };
    const [documents, total] = await Promise.all([
      this.auditModel
        .find(filter)
        .sort(sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.auditModel.countDocuments(filter).exec(),
    ]);

    return auditPaged(
      documents.map((document) => toFinancialAuditEventDto(document)),
      total,
      page,
      limit,
    );
  }

  /**
   * Audit timeline for one financial entity plus a quick immutability and
   * compensating-event verification summary.
   */
  async entityTimeline(
    entityType: string,
    entityReference: string,
  ): Promise<AuditImmutabilityReportDto> {
    const normalisedType = entityType.trim().toUpperCase();
    const normalisedReference = entityReference.trim().toUpperCase();
    const filter: FilterQuery<FinancialAuditEventDocument> = {
      entityType: normalisedType,
      entityReference: normalisedReference,
    };

    const [documents, eventCount] = await Promise.all([
      this.auditModel
        .find(filter)
        .sort({ occurredAt: -1, _id: -1 })
        .limit(TIMELINE_LIMIT)
        .exec(),
      this.auditModel.countDocuments(filter).exec(),
    ]);

    if (eventCount === 0) {
      throw new AppException(
        'AUDIT_ENTITY_NOT_FOUND',
        `No audit events were found for ${normalisedType} ${normalisedReference}`,
        HttpStatus.NOT_FOUND,
      );
    }

    const hasCompensatingEvent = documents.some((document) =>
      this.isCompensatingEventType(document.eventType),
    );
    const latest = documents[0];

    return {
      entityType: normalisedType,
      entityReference: normalisedReference,
      eventCount,
      hasCompensatingEvent,
      latestEventType: latest?.eventType ?? null,
      latestOccurredAt: (latest?.occurredAt ?? latest?.createdAt ?? null)?.toISOString() ?? null,
      timeline: documents.map((document) => toFinancialAuditEventDto(document)),
    };
  }

  /** True for correction/reversal event names (compensating-record verification). */
  private isCompensatingEventType(eventType: string): boolean {
    return /(revers|correct|compensat|adjust|refund|void|cancel|release|reject)/i.test(eventType);
  }

  private buildFilter(query: ListAuditEventsQueryDto): FilterQuery<FinancialAuditEventDocument> {
    const filter: FilterQuery<FinancialAuditEventDocument> = {};

    if (query.module) {
      filter.module = query.module.trim().toLowerCase();
    }
    if (query.entityType) {
      filter.entityType = query.entityType.trim().toUpperCase();
    }
    if (query.entityReference) {
      filter.entityReference = query.entityReference.trim().toUpperCase();
    }
    if (query.eventType) {
      filter.eventType = query.eventType.trim();
    }
    if (query.actorMemberId) {
      filter.actorMemberId = query.actorMemberId.trim().toUpperCase();
    }
    if (query.outcome) {
      filter.outcome = query.outcome === 'success' ? 'SUCCESS' : 'FAILURE';
    }
    if (query.correlationId) {
      filter.correlationId = query.correlationId.trim();
    }

    const from = query.from ? new Date(query.from) : null;
    const to = query.to ? new Date(query.to) : null;
    if (from && Number.isNaN(from.getTime())) {
      throw new AppException(
        'AUDIT_INVALID_DATE',
        '`from` is not a valid date',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (to && Number.isNaN(to.getTime())) {
      throw new AppException('AUDIT_INVALID_DATE', '`to` is not a valid date', HttpStatus.BAD_REQUEST);
    }
    if (from && to && from.getTime() > to.getTime()) {
      throw new AppException(
        'AUDIT_INVALID_DATE_RANGE',
        '`from` must be before `to`',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (from && to && to.getTime() - from.getTime() > MAX_RANGE_DAYS * 24 * 60 * 60 * 1000) {
      throw new AppException(
        'AUDIT_DATE_RANGE_TOO_WIDE',
        `Audit queries are limited to ${MAX_RANGE_DAYS} days`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (from || to) {
      const occurredAt: Record<string, Date> = {};
      if (from) {
        occurredAt.$gte = from;
      }
      if (to) {
        occurredAt.$lte = to;
      }
      filter.occurredAt = occurredAt;
    }

    return filter;
  }
}