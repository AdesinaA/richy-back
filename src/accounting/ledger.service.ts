import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Connection, Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import { paged, toFinancialEntryDto } from './accounting.mapper';
import type {
  CompensateFinancialEntryDto,
  CreateFinancialEntryDto,
  ListFinancialEntriesQueryDto,
} from './dto/accounting.dto';
import type {
  FinancialEntryDto,
  FinancialEntryListResponseDto,
} from './dto/accounting-response.dto';
import { AccountingPeriodStatus } from './enums/accounting-period.enum';
import {
  FINANCIAL_ENTRY_DEFAULT_DIRECTION,
  FinancialEntryDirection,
  FinancialEntryStatus,
  FinancialEntryType,
} from './enums/financial-entry.enum';
import { ProjectStatus } from './enums/project.enum';
import { AccountingPeriod, AccountingPeriodDocument } from './schemas/accounting-period.schema';
import {
  ProjectFinancialEntry,
  ProjectFinancialEntryDocument,
} from './schemas/project-financial-entry.schema';
import { generateFinancialEntryReference } from './util/accounting-reference.util';
import { assertPositiveMinor } from './util/accounting-math.util';
import { ProjectsService } from './projects.service';

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;

const ENTRY_ALLOWED_PROJECT_STATUSES: ProjectStatus[] = [
  ProjectStatus.Active,
  ProjectStatus.Paused,
  ProjectStatus.Completed,
];

/**
 * Immutable project financial ledger (Phase 8). Entries are only inserted or
 * transitioned PENDING -> APPROVED/REJECTED; there is no edit or delete path.
 * Corrections are compensating ADJUSTMENT entries that reference the original
 * approved entry. Investment contributions and unrealized asset appreciation
 * have no entry type and can never become project income.
 */
@Injectable()
export class LedgerService {
  private readonly logger = new Logger(LedgerService.name);

  constructor(
    @InjectModel(ProjectFinancialEntry.name)
    private readonly entryModel: Model<ProjectFinancialEntryDocument>,
    @InjectModel(AccountingPeriod.name)
    private readonly periodModel: Model<AccountingPeriodDocument>,
    private readonly projects: ProjectsService,
    private readonly audit: AuditService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async record(actor: AuthenticatedMember, dto: CreateFinancialEntryDto): Promise<FinancialEntryDto> {
    const amountMinor = dto.amountMinor;
    try {
      assertPositiveMinor(amountMinor);
    } catch {
      throw new AppException('INVALID_FINANCIAL_AMOUNT', 'amountMinor must be a positive integer', HttpStatus.BAD_REQUEST);
    }
    const idempotencyKey = dto.idempotencyKey?.trim().toUpperCase() || null;
    const session = await this.connection.startSession();
    try {
      let result: ProjectFinancialEntryDocument | null = null;
      let replayed = false;
      await session.withTransaction(async () => {
        if (idempotencyKey) {
          const existing = await this.entryModel
            .findOne({ idempotencyKey })
            .session(session)
            .exec();
          if (existing) {
            result = existing;
            replayed = true;
            return;
          }
        }
        const entry = await this.createEntryInSession(actor, dto, session);
        result = entry;
      });
      if (!result) {
        throw new AppException('FINANCIAL_ENTRY_NOT_RECORDED', 'The financial entry could not be recorded', HttpStatus.SERVICE_UNAVAILABLE);
      }
      const saved = result as ProjectFinancialEntryDocument;
      if (!replayed) {
        this.audit.record({
          action: 'financial_entry.recorded',
          outcome: 'success',
          actorMemberId: actor.memberId,
          actorRole: actor.role,
          metadata: {
            entryReference: saved.reference,
            projectReference: saved.projectReference,
            periodReference: saved.periodReference,
            entryType: saved.entryType,
            amountMinor: saved.amountMinor,
            currency: saved.currency,
          },
        });
	await this.audit.recordFinancial({
	module: 'accounting',
	entityType: 'PROJECT_FINANCIAL_ENTRY',
	entityReference: saved.reference,
	eventType: 'financial_entry.recorded',
	outcome: 'success',
	actorMemberId: actor.memberId,
	actorRole: actor.role,
	sourceReference: idempotencyKey,
	newState: {
	status: saved.status,
	entryType: saved.entryType,
	amountMinor: saved.amountMinor,
	currency: saved.currency,
	projectReference: saved.projectReference,
	periodReference: saved.periodReference,
	},
	relatedReferences: [
	saved.projectReference,
	saved.periodReference,
	...(saved.compensatingForReference ? [saved.compensatingForReference] : []),
	],
	reason: saved.reason ?? null,
	metadata: saved.compensatingForReference
	? { compensatingForReference: saved.compensatingForReference }
	: null,
	});
      }
      return toFinancialEntryDto(saved, true);
    } catch (error) {
      if (error instanceof AppException) throw error;
      if (isDuplicateKeyError(error)) {
        throw new AppException(
          'DUPLICATE_FINANCIAL_ENTRY',
          'This project source transaction has already been recorded',
          HttpStatus.CONFLICT,
        );
      }
      this.logger.error(`Financial entry failed: ${(error as Error).message}`);
      throw new AppException('FINANCIAL_ENTRY_NOT_RECORDED', 'The financial entry could not be recorded; no change was kept', HttpStatus.SERVICE_UNAVAILABLE);
    } finally {
      await session.endSession();
    }
  }

  private async createEntryInSession(
    actor: AuthenticatedMember,
    dto: CreateFinancialEntryDto,
    session: ClientSession,
  ): Promise<ProjectFinancialEntryDocument> {
    const amountMinor = dto.amountMinor;
    const project = await this.projects.findByReference(dto.projectReference);
    if (!project) {
      throw new AppException('PROJECT_NOT_FOUND', 'Project not found', HttpStatus.NOT_FOUND);
    }
    if (!ENTRY_ALLOWED_PROJECT_STATUSES.includes(project.status)) {
      throw new AppException(
        'PROJECT_NOT_ELIGIBLE_FOR_ENTRY',
        `Project ${project.reference} is ${project.status}; financial entries cannot be recorded`,
        HttpStatus.CONFLICT,
      );
    }
    const period = await this.periodModel
      .findOne({ reference: dto.periodReference.trim().toUpperCase() })
      .session(session)
      .exec();
    if (!period) {
      throw new AppException('PERIOD_NOT_FOUND', 'Accounting period not found', HttpStatus.NOT_FOUND);
    }
    if (period.status !== AccountingPeriodStatus.Open) {
      throw new AppException(
        'PERIOD_NOT_OPEN',
        `Period ${period.reference} is ${period.status}; entries can only be recorded in an OPEN period`,
        HttpStatus.CONFLICT,
      );
    }
    const currency = (dto.currency ?? project.currency).trim().toUpperCase();
    if (currency !== project.currency) {
      throw new AppException(
        'ENTRY_CURRENCY_MISMATCH',
        `Entry currency ${currency} does not match project currency ${project.currency}`,
        HttpStatus.CONFLICT,
      );
    }
    const transactionDate = new Date(dto.transactionDate);
    if (Number.isNaN(transactionDate.getTime())) {
      throw new AppException('INVALID_TRANSACTION_DATE', 'transactionDate must be a valid date', HttpStatus.BAD_REQUEST);
    }
    if (transactionDate < period.startDate || transactionDate > period.endDate) {
      throw new AppException(
        'TRANSACTION_DATE_OUTSIDE_PERIOD',
        `transactionDate must fall inside ${period.reference}`,
        HttpStatus.BAD_REQUEST,
      );
    }
    const sourceReference = dto.sourceReference.trim().toUpperCase();
    if (!sourceReference) {
      throw new AppException('SOURCE_REFERENCE_REQUIRED', 'A financial entry requires an identifiable source reference', HttpStatus.BAD_REQUEST);
    }
    const reason = dto.reason?.trim() || null;
    if (dto.entryType === FinancialEntryType.Adjustment && !reason) {
      throw new AppException('ADJUSTMENT_REASON_REQUIRED', 'Adjustment entries require a mandatory reason', HttpStatus.BAD_REQUEST);
    }
    const defaultDirection = FINANCIAL_ENTRY_DEFAULT_DIRECTION[dto.entryType];
    let direction: FinancialEntryDirection;
    if (defaultDirection === null) {
      if (!dto.direction) {
        throw new AppException('ADJUSTMENT_DIRECTION_REQUIRED', 'Adjustment entries require a direction', HttpStatus.BAD_REQUEST);
      }
      direction = dto.direction;
    } else {
      if (dto.direction && dto.direction !== defaultDirection) {
        throw new AppException(
          'ENTRY_DIRECTION_INVALID',
          `Entry type ${dto.entryType} always uses direction ${defaultDirection}`,
          HttpStatus.BAD_REQUEST,
        );
      }
      direction = defaultDirection;
    }

    const compensatingForReference = dto.compensatingForReference?.trim().toUpperCase() || null;
    if (compensatingForReference) {
      if (dto.entryType !== FinancialEntryType.Adjustment) {
        throw new AppException('COMPENSATION_TYPE_INVALID', 'Compensating entries must use the ADJUSTMENT entry type', HttpStatus.BAD_REQUEST);
      }
      const original = await this.entryModel
        .findOne({ reference: compensatingForReference })
        .session(session)
        .exec();
      if (!original) {
        throw new AppException('ORIGINAL_ENTRY_NOT_FOUND', 'The referenced original entry was not found', HttpStatus.NOT_FOUND);
      }
      if (original.projectReference !== project.reference) {
        throw new AppException('COMPENSATION_PROJECT_MISMATCH', 'Compensating entries must belong to the same project', HttpStatus.CONFLICT);
      }
      if (original.status !== FinancialEntryStatus.Approved) {
        throw new AppException('COMPENSATION_TARGET_NOT_APPROVED', 'Only APPROVED entries can be compensated', HttpStatus.CONFLICT);
      }
      if (original.currency !== currency) {
        throw new AppException('COMPENSATION_CURRENCY_MISMATCH', 'Compensating entries must use the original currency', HttpStatus.CONFLICT);
      }
      const already = await this.entryModel
        .findOne({
          compensatingForReference: original.reference,
          status: { $in: [FinancialEntryStatus.Pending, FinancialEntryStatus.Approved] },
        })
        .session(session)
        .exec();
      if (amountMinor > original.amountMinor) {
        throw new AppException('COMPENSATION_AMOUNT_TOO_HIGH', 'A compensating entry cannot exceed the original amount', HttpStatus.BAD_REQUEST);
      }
      const requiredDirection =
        original.direction === FinancialEntryDirection.Credit
          ? FinancialEntryDirection.Debit
          : FinancialEntryDirection.Credit;
      if (direction !== requiredDirection) {
        throw new AppException(
          'COMPENSATION_DIRECTION_INVALID',
          `The compensating entry must use direction ${requiredDirection}`,
          HttpStatus.BAD_REQUEST,
        );
      }
      if (already) {
        throw new AppException(
          'DUPLICATE_COMPENSATION',
          `Entry ${original.reference} is already compensated by ${already.reference}`,
          HttpStatus.CONFLICT,
        );
      }
    }

    const duplicate = await this.entryModel
      .findOne({ projectReference: project.reference, sourceReference, entryType: dto.entryType })
      .session(session)
      .exec();
    if (duplicate) {
      throw new AppException(
        'DUPLICATE_FINANCIAL_ENTRY',
        `Source ${sourceReference} was already recorded for this project and entry type`,
        HttpStatus.CONFLICT,
      );
    }

    const [doc] = await this.entryModel.create(
      [
        {
          reference: generateFinancialEntryReference(),
          projectReference: project.reference,
          projectRef: project._id,
          cycleId: dto.cycleId?.trim().toUpperCase() || null,
          periodReference: period.reference,
          periodRef: period._id,
          entryType: dto.entryType,
          direction,
          amountMinor,
          currency,
          transactionDate,
          recordedAt: new Date(),
          sourceReference,
          supportingReference: dto.supportingReference?.trim() || null,
          description: dto.description.trim(),
          reason,
          compensatingForReference,
          enteredBy: actor.memberId,
          approvedBy: null,
          approvedAt: null,
          status: FinancialEntryStatus.Pending,
          rejectionReason: null,
          idempotencyKey: dto.idempotencyKey?.trim().toUpperCase() || null,
        },
      ],
      { session },
    );
    return doc;
  }

  async approve(actor: AuthenticatedMember, reference: string): Promise<FinancialEntryDto> {
    const session = await this.connection.startSession();
    try {
      let result: ProjectFinancialEntryDocument | null = null;
      await session.withTransaction(async () => {
        const entry = await this.requireEntry(reference, session);
        if (entry.status === FinancialEntryStatus.Approved) {
          result = entry;
          return;
        }
        if (entry.status !== FinancialEntryStatus.Pending) {
          throw new AppException(
            'FINANCIAL_ENTRY_NOT_APPROVABLE',
            `Entry ${entry.reference} is ${entry.status} and cannot be approved`,
            HttpStatus.CONFLICT,
          );
        }
        const period = await this.periodModel.findById(entry.periodRef).session(session).exec();
        if (!period || period.status !== AccountingPeriodStatus.Open) {
          throw new AppException(
            'PERIOD_NOT_OPEN',
            'Financial entries can only be approved while their period is OPEN',
            HttpStatus.CONFLICT,
          );
        }
        const updated = await this.entryModel
          .findOneAndUpdate(
            { _id: entry._id, status: FinancialEntryStatus.Pending },
            {
              $set: {
                status: FinancialEntryStatus.Approved,
                approvedBy: actor.memberId,
                approvedAt: new Date(),
              },
            },
            { new: true, session },
          )
          .exec();
        if (!updated) {
          throw new AppException('FINANCIAL_ENTRY_CONFLICT', 'Entry status changed concurrently', HttpStatus.CONFLICT);
        }
        result = updated;
      });
      const saved = result as ProjectFinancialEntryDocument | null;
      if (!saved) {
        throw new AppException('FINANCIAL_ENTRY_NOT_APPROVED', 'The entry could not be approved', HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.audit.record({
        action: 'financial_entry.approved',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        metadata: {
          entryReference: saved.reference,
          projectReference: saved.projectReference,
          amountMinor: saved.amountMinor,
        },
      });
	await this.audit.recordFinancial({
	module: 'accounting',
	entityType: 'PROJECT_FINANCIAL_ENTRY',
	entityReference: saved.reference,
	eventType: 'financial_entry.approved',
	outcome: 'success',
	actorMemberId: actor.memberId,
	actorRole: actor.role,
	previousState: { status: FinancialEntryStatus.Pending },
	newState: { status: FinancialEntryStatus.Approved },
	relatedReferences: [saved.projectReference, saved.periodReference],
	});
      return toFinancialEntryDto(saved, true);
    } catch (error) {
      if (error instanceof AppException) throw error;
      this.logger.error(`Entry approval failed: ${(error as Error).message}`);
      throw new AppException('FINANCIAL_ENTRY_NOT_APPROVED', 'The entry could not be approved; no change was kept', HttpStatus.SERVICE_UNAVAILABLE);
    } finally {
      await session.endSession();
    }
  }

  async reject(actor: AuthenticatedMember, reference: string, reason: string): Promise<FinancialEntryDto> {
    const trimmedReason = reason?.trim();
    if (!trimmedReason) {
      throw new AppException('REJECTION_REASON_REQUIRED', 'A rejection reason is required', HttpStatus.BAD_REQUEST);
    }
    const session = await this.connection.startSession();
    try {
      let result: ProjectFinancialEntryDocument | null = null;
      await session.withTransaction(async () => {
        const entry = await this.requireEntry(reference, session);
        if (entry.status === FinancialEntryStatus.Rejected) {
          result = entry;
          return;
        }
        if (entry.status !== FinancialEntryStatus.Pending) {
          throw new AppException(
            'FINANCIAL_ENTRY_NOT_REJECTABLE',
            `Entry ${entry.reference} is ${entry.status} and cannot be rejected`,
            HttpStatus.CONFLICT,
          );
        }
        const updated = await this.entryModel
          .findOneAndUpdate(
            { _id: entry._id, status: FinancialEntryStatus.Pending },
            {
              $set: {
                status: FinancialEntryStatus.Rejected,
                approvedBy: actor.memberId,
                approvedAt: new Date(),
                rejectionReason: trimmedReason,
              },
            },
            { new: true, session },
          )
          .exec();
        if (!updated) {
          throw new AppException('FINANCIAL_ENTRY_CONFLICT', 'Entry status changed concurrently', HttpStatus.CONFLICT);
        }
        result = updated;
      });
      const saved = result as ProjectFinancialEntryDocument | null;
      if (!saved) {
        throw new AppException('FINANCIAL_ENTRY_NOT_REJECTED', 'The entry could not be rejected', HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.audit.record({
        action: 'financial_entry.rejected',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        metadata: { entryReference: saved.reference, reason: trimmedReason },
      });
	await this.audit.recordFinancial({
	module: 'accounting',
	entityType: 'PROJECT_FINANCIAL_ENTRY',
	entityReference: saved.reference,
	eventType: 'financial_entry.rejected',
	outcome: 'success',
	actorMemberId: actor.memberId,
	actorRole: actor.role,
	previousState: { status: FinancialEntryStatus.Pending },
	newState: { status: FinancialEntryStatus.Rejected },
	reason: trimmedReason,
	relatedReferences: [saved.projectReference, saved.periodReference],
	});
      return toFinancialEntryDto(saved, true);
    } catch (error) {
      if (error instanceof AppException) throw error;
      this.logger.error(`Entry rejection failed: ${(error as Error).message}`);
      throw new AppException('FINANCIAL_ENTRY_NOT_REJECTED', 'The entry could not be rejected; no change was kept', HttpStatus.SERVICE_UNAVAILABLE);
    } finally {
      await session.endSession();
    }
  }

  async compensate(
    actor: AuthenticatedMember,
    reference: string,
    dto: CompensateFinancialEntryDto,
  ): Promise<FinancialEntryDto> {
    const original = await this.requireEntry(reference);
    const direction =
      original.direction === FinancialEntryDirection.Credit
        ? FinancialEntryDirection.Debit
        : FinancialEntryDirection.Credit;
    return this.record(actor, {
      projectReference: original.projectReference,
      periodReference: dto.periodReference,
      entryType: FinancialEntryType.Adjustment,
      direction,
      amountMinor: dto.amountMinor ?? original.amountMinor,
      currency: original.currency,
      transactionDate: dto.transactionDate,
      sourceReference: `COMP:${original.reference}`,
      supportingReference: original.sourceReference,
      description: `Compensating entry for ${original.reference}`,
      reason: dto.reason,
      compensatingForReference: original.reference,
    });
  }

  async get(reference: string): Promise<FinancialEntryDto> {
    return toFinancialEntryDto(await this.requireEntry(reference), true);
  }

  async list(query: ListFinancialEntriesQueryDto): Promise<FinancialEntryListResponseDto> {
    const filter: Record<string, unknown> = {};
    if (query.project?.trim()) filter.projectReference = query.project.trim().toUpperCase();
    if (query.period?.trim()) filter.periodReference = query.period.trim().toUpperCase();
    if (query.entryType) filter.entryType = query.entryType;
    if (query.status) filter.status = query.status;
    if (query.currency?.trim()) filter.currency = query.currency.trim().toUpperCase();
    if (query.from || query.to) {
      const transactionDate: Record<string, Date> = {};
      if (query.from) transactionDate.$gte = new Date(query.from);
      if (query.to) transactionDate.$lte = new Date(query.to);
      filter.transactionDate = transactionDate;
    }
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [items, total] = await Promise.all([
      this.entryModel.find(filter).sort({ recordedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).exec(),
      this.entryModel.countDocuments(filter).exec(),
    ]);
    return paged(items.map((item) => toFinancialEntryDto(item, true)), total, page, limit);
  }

  async requireEntry(
    reference: string,
    session?: ClientSession,
  ): Promise<ProjectFinancialEntryDocument> {
    const doc = await this.entryModel
      .findOne({ reference: reference.trim().toUpperCase() })
      .session(session ?? null)
      .exec();
    if (!doc) {
      throw new AppException('FINANCIAL_ENTRY_NOT_FOUND', 'Financial entry not found', HttpStatus.NOT_FOUND);
    }
    return doc;
  }
}