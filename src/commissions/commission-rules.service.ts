import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { ClientSession, Connection } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import { CommissionEventsService } from './commission-events.service';
import type { CreateCommissionRuleDto } from './dto/cycle.dto';
import type { CommissionRuleDto, CommissionRuleListResponseDto } from './dto/cycle-response.dto';
import { canTransitionRule, CommissionRuleStatus } from './enums/commission-rule-status.enum';
import { toRuleDto } from './commissions.mapper';
import { CommissionEntityType } from './schemas/commission-event.schema';
import { CommissionRule, CommissionRuleDocument } from './schemas/commission-rule.schema';

const ANY_CURRENCY = '*';

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error as { code?: unknown }).code === 11000;

/**
 * Versioned commission rules. A rule version is immutable once created: there
 * is no endpoint that edits rates, cap or maximum generation. Replacing a
 * scheme means creating a new version (activation automatically supersedes the
 * previous active version for the same currency) so historical commissions
 * keep the version they were calculated with.
 */
@Injectable()
export class CommissionRulesService {
  private readonly logger = new Logger(CommissionRulesService.name);

  constructor(
    @InjectModel(CommissionRule.name)
    private readonly ruleModel: Model<CommissionRuleDocument>,
    private readonly events: CommissionEventsService,
    private readonly audit: AuditService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async create(actor: AuthenticatedMember, dto: CreateCommissionRuleDto): Promise<CommissionRuleDto> {
    const currency = (dto.currency ?? 'USD').trim().toUpperCase();
    const rates = this.validateRates(dto.rates, dto.maxGeneration);

    const latest = await this.ruleModel.findOne().sort({ versionNumber: -1 }).exec();
    const versionNumber = (latest?.versionNumber ?? 0) + 1;
    const versionId = (dto.versionId ?? `CR-${versionNumber}`).trim().toUpperCase();

    const existing = await this.ruleModel.findOne({ versionId }).exec();
    if (existing) {
      throw new AppException(
        'COMMISSION_RULE_EXISTS',
        'A commission rule version with this identifier already exists',
        HttpStatus.CONFLICT,
      );
    }

    const effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : new Date();
    if (Number.isNaN(effectiveFrom.getTime())) {
      throw new AppException('INVALID_EFFECTIVE_DATE', 'effectiveFrom must be a valid ISO 8601 date', HttpStatus.BAD_REQUEST);
    }

    try {
      const created = await this.ruleModel.create({
        versionId,
        versionNumber,
        name: dto.name?.trim() ?? null,
        currency,
        rates,
        maxGeneration: dto.maxGeneration,
        maxAggregateBps: dto.maxAggregateBps,
        effectiveFrom,
        status: CommissionRuleStatus.Draft,
        createdBy: actor.memberId,
        activatedAt: null,
        activatedBy: null,
        deactivatedAt: null,
        deactivatedBy: null,
        used: false,
        firstUsedAt: null,
      });
      await this.events.record({
        entityType: CommissionEntityType.Rule,
        entityId: created.versionId,
        entityRef: created._id,
        action: 'rule.created',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        previousStatus: null,
        newStatus: CommissionRuleStatus.Draft,
        metadata: {
          currency,
          maxGeneration: created.maxGeneration,
          maxAggregateBps: created.maxAggregateBps,
          rates: rates.map((rate) => `${rate.generation}:${rate.rateBps}`).join(','),
        },
      });
      this.audit.record({
        action: 'commission_rule.created',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        metadata: {
          versionId: created.versionId,
          currency,
          maxGeneration: created.maxGeneration,
          maxAggregateBps: created.maxAggregateBps,
        },
      });
      return toRuleDto(created);
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppException(
          'COMMISSION_RULE_EXISTS',
          'A commission rule version with this identifier or number already exists',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  async list(): Promise<CommissionRuleListResponseDto> {
    const items = await this.ruleModel.find().sort({ versionNumber: -1 }).exec();
    return { items: items.map(toRuleDto), total: items.length };
  }

  async get(versionId: string): Promise<CommissionRuleDto> {
    return toRuleDto(await this.findDocument(versionId));
  }

  async findDocument(versionId: string, session?: ClientSession): Promise<CommissionRuleDocument> {
    const query = this.ruleModel.findOne({ versionId: versionId.trim().toUpperCase() });
    if (session) {
      query.session(session);
    }
    const doc = await query.exec();
    if (!doc) {
      throw new AppException('COMMISSION_RULE_NOT_FOUND', 'Commission rule version not found', HttpStatus.NOT_FOUND);
    }
    return doc;
  }

  /**
   * Activates a draft version. An already active version for the same currency
   * is superseded in the same transaction; its stored facts are untouched, so
   * historical commissions keep their exact rule snapshot.
   */
  async activate(actor: AuthenticatedMember, versionId: string): Promise<CommissionRuleDto> {
    const session = await this.connection.startSession();
    try {
      let updated: CommissionRuleDocument | null = null;
      await session.withTransaction(async () => {
        const doc = await this.findDocument(versionId, session);
        if (doc.status === CommissionRuleStatus.Active) {
          updated = doc;
          return;
        }
        if (!canTransitionRule(doc.status, CommissionRuleStatus.Active)) {
          throw new AppException(
            'INVALID_COMMISSION_RULE_TRANSITION',
            `A commission rule in status ${doc.status} cannot move to ${CommissionRuleStatus.Active}`,
            HttpStatus.CONFLICT,
          );
        }
        const previous = doc.status;
        const now = new Date();

        const currentActive = await this.ruleModel.findOne({
          status: CommissionRuleStatus.Active,
          currency: doc.currency,
        }).session(session).exec();
        if (currentActive && String(currentActive._id) !== String(doc._id)) {
          currentActive.status = CommissionRuleStatus.Superseded;
          await currentActive.save({ session });
          await this.events.record(
            {
              entityType: CommissionEntityType.Rule,
              entityId: currentActive.versionId,
              entityRef: currentActive._id,
              action: 'rule.superseded',
              actorMemberId: actor.memberId,
              actorRole: actor.role,
              previousStatus: CommissionRuleStatus.Active,
              newStatus: CommissionRuleStatus.Superseded,
              at: now,
              metadata: { supersededBy: doc.versionId },
            },
            session,
          );
        }

        doc.status = CommissionRuleStatus.Active;
        doc.activatedAt = now;
        doc.activatedBy = actor.memberId;
        await doc.save({ session });
        updated = doc;

        await this.events.record(
          {
            entityType: CommissionEntityType.Rule,
            entityId: doc.versionId,
            entityRef: doc._id,
            action: 'rule.activated',
            actorMemberId: actor.memberId,
            actorRole: actor.role,
            previousStatus: previous,
            newStatus: CommissionRuleStatus.Active,
            at: now,
          },
          session,
        );
      });
      const result = updated as CommissionRuleDocument | null;
      if (!result) {
        throw new AppException('COMMISSION_RULE_NOT_UPDATED', 'The commission rule was not activated', HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.audit.record({
        action: 'commission_rule.activated',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        metadata: { versionId: result.versionId },
      });
      return toRuleDto(result);
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }
      this.logger.error(`Commission rule activation failed for ${versionId}: ${(error as Error).message}`);
      throw new AppException(
        'COMMISSION_RULE_NOT_UPDATED',
        'The commission rule could not be activated; no status change was kept',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    } finally {
      await session.endSession();
    }
  }

  /**
   * Deactivates a rule version that has never been used. A version that has
   * already generated commissions can only be superseded by activating its
   * replacement, so no historical calculation loses its rule definition.
   */
  async deactivate(actor: AuthenticatedMember, versionId: string): Promise<CommissionRuleDto> {
    const session = await this.connection.startSession();
    try {
      let updated: CommissionRuleDocument | null = null;
      await session.withTransaction(async () => {
        const doc = await this.findDocument(versionId, session);
        if (doc.status === CommissionRuleStatus.Inactive) {
          updated = doc;
          return;
        }
        if (doc.used) {
          throw new AppException(
            'COMMISSION_RULE_IN_USE',
            'This rule version has already generated commissions; activate a new version instead',
            HttpStatus.CONFLICT,
          );
        }
        if (!canTransitionRule(doc.status, CommissionRuleStatus.Inactive)) {
          throw new AppException(
            'INVALID_COMMISSION_RULE_TRANSITION',
            `A commission rule in status ${doc.status} cannot be deactivated`,
            HttpStatus.CONFLICT,
          );
        }
        const previous = doc.status;
        const now = new Date();
        doc.status = CommissionRuleStatus.Inactive;
        doc.deactivatedAt = now;
        doc.deactivatedBy = actor.memberId;
        await doc.save({ session });
        updated = doc;
        await this.events.record(
          {
            entityType: CommissionEntityType.Rule,
            entityId: doc.versionId,
            entityRef: doc._id,
            action: 'rule.deactivated',
            actorMemberId: actor.memberId,
            actorRole: actor.role,
            previousStatus: previous,
            newStatus: CommissionRuleStatus.Inactive,
            at: now,
          },
          session,
        );
      });
      const result = updated as CommissionRuleDocument | null;
      if (!result) {
        throw new AppException('COMMISSION_RULE_NOT_UPDATED', 'The commission rule was not deactivated', HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.audit.record({
        action: 'commission_rule.deactivated',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        metadata: { versionId: result.versionId },
      });
      return toRuleDto(result);
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }
      this.logger.error(`Commission rule deactivation failed for ${versionId}: ${(error as Error).message}`);
      throw new AppException(
        'COMMISSION_RULE_NOT_UPDATED',
        'The commission rule could not be deactivated; no status change was kept',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    } finally {
      await session.endSession();
    }
  }

  /**
   * Resolves the active rule version for a currency at a point in time. An
   * exact-currency rule wins over a wildcard (`*`) rule.
   */
  async resolveActiveRule(
    currency: string,
    at: Date,
    session?: ClientSession,
  ): Promise<CommissionRuleDocument | null> {
    const normalized = currency.trim().toUpperCase();
    const query = this.ruleModel
      .find({
        status: CommissionRuleStatus.Active,
        currency: { $in: [normalized, ANY_CURRENCY] },
        effectiveFrom: { $lte: at },
      })
      .sort({ effectiveFrom: -1, versionNumber: -1 });
    if (session) {
      query.session(session);
    }
    const candidates = await query.exec();
    if (candidates.length === 0) {
      return null;
    }
    return candidates.find((rule) => rule.currency === normalized) ?? candidates[0];
  }

  /** Marks a rule version as used; first use is timestamped once. */
  async markUsed(versionId: string, now: Date, session?: ClientSession): Promise<void> {
    await this.ruleModel
      .updateOne(
        { versionId: versionId.trim().toUpperCase() },
        { $set: { used: true, firstUsedAt: now } },
        session ? { session } : {},
      )
      .exec();
  }

  private validateRates(
    rates: Array<{ generation: number; rateBps: number }>,
    maxGeneration: number,
  ): Array<{ generation: number; rateBps: number }> {
    if (!Array.isArray(rates) || rates.length === 0) {
      throw new AppException('INVALID_COMMISSION_RATES', 'At least one generation rate is required', HttpStatus.BAD_REQUEST);
    }
    const seen = new Set<number>();
    const normalized: Array<{ generation: number; rateBps: number }> = [];
    for (const rate of rates) {
      if (!Number.isInteger(rate.generation) || !Number.isInteger(rate.rateBps)) {
        throw new AppException(
          'INVALID_COMMISSION_RATES',
          'Generation and rate must be integer values',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (rate.generation < 1 || rate.generation > maxGeneration) {
        throw new AppException(
          'INVALID_COMMISSION_RATES',
          `Generation ${rate.generation} is outside the configured maximum generation ${maxGeneration}`,
          HttpStatus.BAD_REQUEST,
        );
      }
      if (rate.rateBps < 0 || rate.rateBps > 10_000) {
        throw new AppException(
          'INVALID_COMMISSION_RATES',
          'A commission rate must be between 0 and 10000 basis points',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (seen.has(rate.generation)) {
        throw new AppException(
          'INVALID_COMMISSION_RATES',
          `Generation ${rate.generation} is defined more than once`,
          HttpStatus.BAD_REQUEST,
        );
      }
      seen.add(rate.generation);
      normalized.push({ generation: rate.generation, rateBps: rate.rateBps });
    }
    return normalized.sort((a, b) => a.generation - b.generation);
  }
}