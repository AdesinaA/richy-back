import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { ClientSession, Connection } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import { CommissionEventsService } from './commission-events.service';
import type { CancelCycleDto, CreateCycleDto, ListCyclesQueryDto } from './dto/cycle.dto';
import type { InvestmentCycleDto, InvestmentCycleListResponseDto } from './dto/cycle-response.dto';
import {
  InvestmentCycleStatus,
  canTransitionCycle,
} from './enums/investment-cycle-status.enum';
import { toCycleDto } from './commissions.mapper';
import { CommissionEntityType } from './schemas/commission-event.schema';
import { InvestmentCycle, InvestmentCycleDocument } from './schemas/investment-cycle.schema';
import { generateCycleId } from './util/commission-id.util';

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error as { code?: unknown }).code === 11000;

/**
 * Investment cycle management. Cycles are never deleted: closing or cancelling
 * preserves the record so historical approvals stay auditable. Only an OPEN
 * cycle inside its date window can accept an approval.
 */
@Injectable()
export class InvestmentCyclesService {
  private readonly logger = new Logger(InvestmentCyclesService.name);

  constructor(
    @InjectModel(InvestmentCycle.name)
    private readonly cycleModel: Model<InvestmentCycleDocument>,
    private readonly events: CommissionEventsService,
    private readonly audit: AuditService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async create(actor: AuthenticatedMember, dto: CreateCycleDto): Promise<InvestmentCycleDto> {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
      throw new AppException('INVALID_CYCLE_WINDOW', 'Cycle dates must be valid ISO 8601 dates', HttpStatus.BAD_REQUEST);
    }
    if (endsAt.getTime() <= startsAt.getTime()) {
      throw new AppException(
        'INVALID_CYCLE_WINDOW',
        'Cycle endsAt must be after startsAt',
        HttpStatus.BAD_REQUEST,
      );
    }

    const cycleId = (dto.cycleId ?? generateCycleId()).trim().toUpperCase();
    const existing = await this.cycleModel.findOne({ cycleId }).exec();
    if (existing) {
      throw new AppException('CYCLE_EXISTS', 'An investment cycle with this identifier already exists', HttpStatus.CONFLICT);
    }

    const session = await this.connection.startSession();
    try {
      let created: InvestmentCycleDocument | null = null;
      await session.withTransaction(async () => {
        const [doc] = await this.cycleModel.create(
          [
            {
              cycleId,
              name: dto.name.trim(),
              description: dto.description?.trim() ?? null,
              startsAt,
              endsAt,
              status: InvestmentCycleStatus.Draft,
              createdBy: actor.memberId,
              openedAt: null,
              openedBy: null,
              closedAt: null,
              closedBy: null,
              cancelledAt: null,
              cancelledBy: null,
              cancellationReason: null,
            },
          ],
          { session },
        );
        created = doc;
        await this.events.record(
          {
            entityType: CommissionEntityType.Cycle,
            entityId: doc.cycleId,
            entityRef: doc._id,
            action: 'cycle.created',
            actorMemberId: actor.memberId,
            actorRole: actor.role,
            previousStatus: null,
            newStatus: InvestmentCycleStatus.Draft,
            metadata: { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() },
          },
          session,
        );
      });
      const result = created as InvestmentCycleDocument | null;
      if (!result) {
        throw new AppException('CYCLE_NOT_CREATED', 'The investment cycle was not created', HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.audit.record({
        action: 'investment_cycle.created',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        metadata: { cycleId: result.cycleId, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() },
      });
      return toCycleDto(result);
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }
      if (isDuplicateKeyError(error)) {
        throw new AppException('CYCLE_EXISTS', 'An investment cycle with this identifier already exists', HttpStatus.CONFLICT);
      }
      this.logger.error(`Cycle creation transaction failed: ${(error as Error).message}`);
      throw new AppException(
        'CYCLE_NOT_CREATED',
        'The investment cycle could not be recorded; no cycle was kept',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    } finally {
      await session.endSession();
    }
  }

  async list(query: ListCyclesQueryDto = {}): Promise<InvestmentCycleListResponseDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const filter: Record<string, unknown> = {};
    if (query.status) {
      filter.status = query.status;
    }
    const [items, total] = await Promise.all([
      this.cycleModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.cycleModel.countDocuments(filter).exec(),
    ]);
    return {
      items: items.map(toCycleDto),
      total,
      page,
      limit,
      pages: total === 0 ? 0 : Math.ceil(total / limit),
    };
  }

  async get(cycleId: string): Promise<InvestmentCycleDto> {
    return toCycleDto(await this.findDocument(cycleId));
  }

  /** Finds a cycle document scoped to a transaction session. */
  async findDocument(cycleId: string, session?: ClientSession): Promise<InvestmentCycleDocument> {
    const query = this.cycleModel.findOne({ cycleId: cycleId.trim().toUpperCase() });
    if (session) {
      query.session(session);
    }
    const doc = await query.exec();
    if (!doc) {
      throw new AppException('CYCLE_NOT_FOUND', 'Investment cycle not found', HttpStatus.NOT_FOUND);
    }
    return doc;
  }

  async open(actor: AuthenticatedMember, cycleId: string): Promise<InvestmentCycleDto> {
    return this.transition(actor, cycleId, InvestmentCycleStatus.Open);
  }

  async close(actor: AuthenticatedMember, cycleId: string): Promise<InvestmentCycleDto> {
    return this.transition(actor, cycleId, InvestmentCycleStatus.Closed);
  }

  async cancel(actor: AuthenticatedMember, cycleId: string, dto: CancelCycleDto): Promise<InvestmentCycleDto> {
    if (!dto.reason || dto.reason.trim().length === 0) {
      throw new AppException('REASON_REQUIRED', 'A reason is required to cancel a cycle', HttpStatus.BAD_REQUEST);
    }
    return this.transition(actor, cycleId, InvestmentCycleStatus.Cancelled, dto.reason.trim());
  }

  private async transition(
    actor: AuthenticatedMember,
    cycleId: string,
    target: InvestmentCycleStatus,
    reason?: string,
  ): Promise<InvestmentCycleDto> {
    const session = await this.connection.startSession();
    try {
      let updated: InvestmentCycleDocument | null = null;
      await session.withTransaction(async () => {
        const doc = await this.findDocument(cycleId, session);
        if (doc.status === target) {
          updated = doc;
          return;
        }
        if (!canTransitionCycle(doc.status, target)) {
          throw new AppException(
            'INVALID_CYCLE_TRANSITION',
            `A cycle in status ${doc.status} cannot move to ${target}`,
            HttpStatus.CONFLICT,
          );
        }
        const previous = doc.status;
        const now = new Date();
        doc.status = target;
        if (target === InvestmentCycleStatus.Open) {
          doc.openedAt = now;
          doc.openedBy = actor.memberId;
        } else if (target === InvestmentCycleStatus.Closed) {
          doc.closedAt = now;
          doc.closedBy = actor.memberId;
        } else {
          doc.cancelledAt = now;
          doc.cancelledBy = actor.memberId;
          doc.cancellationReason = reason ?? null;
        }
        await doc.save({ session });
        updated = doc;
        await this.events.record(
          {
            entityType: CommissionEntityType.Cycle,
            entityId: doc.cycleId,
            entityRef: doc._id,
            action: `cycle.${target.toLowerCase()}`,
            actorMemberId: actor.memberId,
            actorRole: actor.role,
            previousStatus: previous,
            newStatus: target,
            at: now,
            ...(reason ? { metadata: { reason } } : {}),
          },
          session,
        );
      });
      const result = updated as InvestmentCycleDocument | null;
      if (!result) {
        throw new AppException('CYCLE_NOT_UPDATED', 'The investment cycle was not updated', HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.audit.record({
        action: `investment_cycle.${target.toLowerCase()}`,
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        metadata: { cycleId: result.cycleId, status: target },
      });
      return toCycleDto(result);
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }
      this.logger.error(`Cycle transition failed for ${cycleId}: ${(error as Error).message}`);
      throw new AppException(
        'CYCLE_NOT_UPDATED',
        'The investment cycle could not be updated; no status change was kept',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    } finally {
      await session.endSession();
    }
  }
}