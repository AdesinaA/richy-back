import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import { paged, toPeriodDto } from './accounting.mapper';
import type { CreatePeriodDto, ListPeriodsQueryDto } from './dto/accounting.dto';
import type { PeriodDto, PeriodListResponseDto } from './dto/accounting-response.dto';
import {
  AccountingPeriodStatus,
  canTransitionPeriodStatus,
} from './enums/accounting-period.enum';
import { AccountingPeriod, AccountingPeriodDocument } from './schemas/accounting-period.schema';
import { quarterWindow, rangesOverlap } from './util/accounting-math.util';
import { periodReference } from './util/accounting-reference.util';

/**
 * Quarterly accounting periods (Phase 8). Periods are calendar quarters and
 * non-overlapping. Entries can only be created/approved while a period is
 * OPEN; closed periods are immutable and require compensating entries in an
 * open period.
 */
@Injectable()
export class PeriodsService {
  constructor(
    @InjectModel(AccountingPeriod.name)
    private readonly periodModel: Model<AccountingPeriodDocument>,
    private readonly audit: AuditService,
  ) {}

  async create(actor: AuthenticatedMember, dto: CreatePeriodDto): Promise<PeriodDto> {
    const window = quarterWindow(dto.year, dto.quarter);
    if (!window) {
      throw new AppException('INVALID_PERIOD', 'year and quarter must describe a valid calendar quarter', HttpStatus.BAD_REQUEST);
    }
    const reference = periodReference(dto.year, dto.quarter);
    const existing = await this.periodModel.findOne({ reference }).exec();
    if (existing) {
      throw new AppException('PERIOD_ALREADY_EXISTS', `Period ${reference} already exists`, HttpStatus.CONFLICT);
    }
    const overlap = await this.periodModel
      .findOne({
        startDate: { $lte: window.endDate },
        endDate: { $gte: window.startDate },
      })
      .exec();
    if (overlap && rangesOverlap(window.startDate, window.endDate, overlap.startDate, overlap.endDate)) {
      throw new AppException('PERIOD_OVERLAP', `Period ${reference} overlaps ${overlap.reference}`, HttpStatus.CONFLICT);
    }
    const doc = await this.periodModel.create({
      reference,
      year: dto.year,
      quarter: dto.quarter,
      startDate: window.startDate,
      endDate: window.endDate,
      status: AccountingPeriodStatus.Draft,
      createdBy: actor.memberId,
    });
    this.audit.record({
      action: 'accounting.period.created',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: { periodReference: doc.reference },
    });
    return toPeriodDto(doc, true);
  }

  async list(query: ListPeriodsQueryDto): Promise<PeriodListResponseDto> {
    const filter: Record<string, unknown> = {};
    if (query.year !== undefined) filter.year = query.year;
    if (query.status) filter.status = query.status;
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [items, total] = await Promise.all([
      this.periodModel.find(filter).sort({ startDate: -1 }).skip((page - 1) * limit).limit(limit).exec(),
      this.periodModel.countDocuments(filter).exec(),
    ]);
    return paged(items.map((item) => toPeriodDto(item, true)), total, page, limit);
  }

  async get(reference: string): Promise<PeriodDto> {
    return toPeriodDto(await this.requirePeriod(reference), true);
  }

  async open(actor: AuthenticatedMember, reference: string): Promise<PeriodDto> {
    return this.transition(actor, reference, AccountingPeriodStatus.Open, 'accounting.period.opened');
  }

  async submitForReview(actor: AuthenticatedMember, reference: string): Promise<PeriodDto> {
    return this.transition(
      actor,
      reference,
      AccountingPeriodStatus.UnderReview,
      'accounting.period.submitted_for_review',
    );
  }

  async close(actor: AuthenticatedMember, reference: string): Promise<PeriodDto> {
    return this.transition(actor, reference, AccountingPeriodStatus.Closed, 'accounting.period.closed');
  }

  private async transition(
    actor: AuthenticatedMember,
    reference: string,
    target: AccountingPeriodStatus,
    action: string,
  ): Promise<PeriodDto> {
    const period = await this.requirePeriod(reference);
    if (period.status === target) {
      return toPeriodDto(period, true);
    }
    if (!canTransitionPeriodStatus(period.status, target)) {
      throw new AppException(
        'PERIOD_STATUS_TRANSITION_INVALID',
        `Period cannot transition from ${period.status} to ${target}`,
        HttpStatus.CONFLICT,
      );
    }
    const now = new Date();
    const set: Record<string, unknown> = { status: target };
    if (target === AccountingPeriodStatus.Open) {
      set.openedAt = period.openedAt ?? now;
      set.openedBy = period.openedBy ?? actor.memberId;
    }
    if (target === AccountingPeriodStatus.Closed) {
      set.closedAt = now;
      set.closedBy = actor.memberId;
    }
    const updated = await this.periodModel
      .findOneAndUpdate({ _id: period._id, status: period.status }, { $set: set }, { new: true })
      .exec();
    if (!updated) {
      throw new AppException('PERIOD_STATUS_CONFLICT', 'Period status changed concurrently', HttpStatus.CONFLICT);
    }
    this.audit.record({
      action,
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: { periodReference: updated.reference, from: period.status, to: target },
    });
    return toPeriodDto(updated, true);
  }

  async requirePeriod(identifier: string, session?: import('mongoose').ClientSession): Promise<AccountingPeriodDocument> {
    const period = await this.periodModel
      .findOne({ reference: identifier.trim().toUpperCase() })
      .session(session ?? null)
      .exec();
    if (!period) {
      throw new AppException('PERIOD_NOT_FOUND', 'Accounting period not found', HttpStatus.NOT_FOUND);
    }
    return period;
  }
}