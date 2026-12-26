import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { ClientSession, Connection, Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import { MembersService } from '../members/members.service';
import type {
  AdjustPointsDto,
  AdminListRewardsAccountsQueryDto,
  AdminListRewardsTransactionsQueryDto,
  ListRewardsTransactionsQueryDto,
  ReversePointsTransactionDto,
} from './dto/wallet.dto';
import type {
  RewardsAccountDto,
  RewardsAccountListResponseDto,
  RewardsAdjustmentResponseDto,
  RewardsTransactionDto,
  RewardsTransactionListResponseDto,
  WalletReconciliationIssueDto,
  RewardsReconciliationReportDto,
} from './dto/wallet-response.dto';
import {
  RewardAdjustmentDirection,
  RewardTransactionDirection,
  RewardTransactionType,
} from './enums/reward-transaction-type.enum';
import { RewardsAccount, RewardsAccountDocument } from './schemas/rewards-account.schema';
import {
  RewardsTransaction,
  RewardsTransactionDocument,
} from './schemas/rewards-transaction.schema';
import {
  generateRewardsAccountReference,
  generateRewardsTransactionReference,
} from './util/wallet-reference.util';
import { paged, toRewardsAccountDto, toRewardsTransactionDto } from './wallet.mapper';

export interface RewardsMember {
  memberId: string;
  memberRef: Types.ObjectId;
}

export interface PointsLedgerInput {
  account: RewardsAccountDocument;
  type: RewardTransactionType;
  direction: RewardTransactionDirection;
  points: number;
  sourceType: string;
  sourceReference: string;
  idempotencyKey: string;
  description: string;
  reason?: string | null;
  referenceTransactionReference?: string | null;
  actorMemberId?: string | null;
  actorRole?: string | null;
  metadata?: Record<string, string | number | boolean | null> | null;
  recordedAt?: Date;
}

/**
 * Renewal rewards points ledger (Phase 7).
 *
 * Points live in their own account and append-only transaction collection and
 * are never convertible to cash, investment capital or commissions. No earning
 * activity, conversion rate or expiry rule is invented here: credits/debits
 * are only exposed through audited administrative adjustments until referral
 * and renewal rules are explicitly defined.
 */
@Injectable()
export class RewardsService {
  private readonly logger = new Logger(RewardsService.name);

  constructor(
    @InjectModel(RewardsAccount.name)
    private readonly accountModel: Model<RewardsAccountDocument>,
    @InjectModel(RewardsTransaction.name)
    private readonly transactionModel: Model<RewardsTransactionDocument>,
    private readonly members: MembersService,
    private readonly audit: AuditService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  // ---- Account -----------------------------------------------------------

  /** Idempotently ensures one rewards account per member. */
  async ensureAccount(
    member: RewardsMember,
    session?: ClientSession,
  ): Promise<RewardsAccountDocument> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const account = await this.accountModel
          .findOneAndUpdate(
            { memberId: member.memberId },
            {
              $setOnInsert: {
                reference: generateRewardsAccountReference(),
                memberId: member.memberId,
                memberRef: member.memberRef,
                pointsBalance: 0,
                totalCreditedPoints: 0,
                totalDebitedPoints: 0,
              },
            },
            { upsert: true, new: true, setDefaultsOnInsert: true, session: session ?? undefined },
          )
          .exec();
        if (account) {
          return account;
        }
      } catch (error) {
        const code = (error as { code?: number } | null)?.code;
        if (code !== 11000) {
          throw error;
        }
        const existing = await this.accountModel
          .findOne({ memberId: member.memberId })
          .session(session ?? null)
          .exec();
        if (existing) {
          return existing;
        }
      }
    }
    throw new AppException(
      'REWARDS_ACCOUNT_NOT_CREATED',
      'The rewards account could not be created; no change was kept',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  // ---- Ledger core -------------------------------------------------------

  /** Appends one immutable points transaction and moves the balance atomically. */
  async appendPointsEntry(
    input: PointsLedgerInput,
    session: ClientSession,
  ): Promise<RewardsTransactionDocument> {
    if (!Number.isInteger(input.points) || input.points <= 0) {
      throw new AppException(
        'INVALID_POINTS_AMOUNT',
        'Points must be positive integers',
        HttpStatus.BAD_REQUEST,
      );
    }
    const existing = await this.transactionModel
      .findOne({ idempotencyKey: input.idempotencyKey })
      .session(session)
      .exec();
    if (existing) {
      return existing;
    }

    const isCredit = input.direction === RewardTransactionDirection.Credit;
    const filter: Record<string, unknown> = { _id: input.account._id };
    if (!isCredit) {
      filter.pointsBalance = { $gte: input.points };
    }
    const updated = await this.accountModel
      .findOneAndUpdate(
        filter,
        {
          $inc: isCredit
            ? { pointsBalance: input.points, totalCreditedPoints: input.points }
            : { pointsBalance: -input.points, totalDebitedPoints: input.points },
        },
        { new: true, session },
      )
      .exec();
    if (!updated) {
      throw new AppException(
        'INSUFFICIENT_POINTS_BALANCE',
        'Insufficient points balance',
        HttpStatus.CONFLICT,
      );
    }
    const created = await this.transactionModel.create(
      [
        {
          reference: generateRewardsTransactionReference(),
          accountReference: updated.reference,
          accountRef: updated._id,
          memberId: updated.memberId,
          type: input.type,
          direction: input.direction,
          points: input.points,
          previousBalancePoints: updated.pointsBalance - (isCredit ? input.points : -input.points),
          newBalancePoints: updated.pointsBalance,
          sourceReference: input.sourceReference.trim().toUpperCase(),
          sourceType: input.sourceType.trim().toUpperCase(),
          idempotencyKey: input.idempotencyKey.trim().toUpperCase(),
          description: input.description,
          reason: input.reason ?? null,
          referenceTransactionReference: input.referenceTransactionReference ?? null,
          actorMemberId: input.actorMemberId ?? null,
          actorRole: input.actorRole ?? null,
          recordedAt: input.recordedAt ?? new Date(),
          metadata: input.metadata ?? null,
        },
      ],
      { session },
    );
    return created[0];
  }

  // ---- Member queries ----------------------------------------------------

  async getOwnAccount(member: AuthenticatedMember): Promise<RewardsAccountDto> {
    const account = await this.requireAccount(member.memberId);
    return toRewardsAccountDto(account);
  }

  async listOwnTransactions(
    member: AuthenticatedMember,
    query: ListRewardsTransactionsQueryDto,
  ): Promise<RewardsTransactionListResponseDto> {
    return this.queryTransactions(
      { ...this.transactionFilter(query), memberId: member.memberId },
      query.page ?? 1,
      query.limit ?? 20,
      false,
    );
  }

  // ---- Administrative queries -------------------------------------------

  async adminListAccounts(
    query: AdminListRewardsAccountsQueryDto,
  ): Promise<RewardsAccountListResponseDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const filter: Record<string, unknown> = {};
    if (query.member?.trim()) filter.memberId = query.member.trim();
    const [items, total] = await Promise.all([
      this.accountModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.accountModel.countDocuments(filter).exec(),
    ]);
    return paged(items.map(toRewardsAccountDto), total, page, limit);
  }

  async adminGetAccount(memberId: string): Promise<RewardsAccountDto> {
    const account = await this.requireAccount(memberId.trim());
    return toRewardsAccountDto(account);
  }

  async adminListTransactions(
    query: AdminListRewardsTransactionsQueryDto,
  ): Promise<RewardsTransactionListResponseDto> {
    const filter: Record<string, unknown> = this.transactionFilter(query);
    if (query.member?.trim()) filter.memberId = query.member.trim();
    return this.queryTransactions(filter, query.page ?? 1, query.limit ?? 20, true);
  }

  private transactionFilter(query: ListRewardsTransactionsQueryDto): Record<string, unknown> {
    const filter: Record<string, unknown> = {};
    if (query.type) filter.type = query.type;
    if (query.from || query.to) {
      const recordedAt: Record<string, Date> = {};
      if (query.from) recordedAt.$gte = new Date(query.from);
      if (query.to) recordedAt.$lte = new Date(query.to);
      filter.recordedAt = recordedAt;
    }
    return filter;
  }

  private async queryTransactions(
    filter: Record<string, unknown>,
    page: number,
    limit: number,
    includeAudit: boolean,
  ): Promise<RewardsTransactionListResponseDto> {
    const [items, total] = await Promise.all([
      this.transactionModel
        .find(filter)
        .sort({ recordedAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.transactionModel.countDocuments(filter).exec(),
    ]);
    return paged(
      items.map((item) => toRewardsTransactionDto(item, { includeAudit })),
      total,
      page,
      limit,
    );
  }

  private async requireAccount(memberId: string): Promise<RewardsAccountDocument> {
    const member = await this.members.findByIdentifier(memberId);
    if (!member) {
      throw new AppException('MEMBER_NOT_FOUND', 'Member not found', HttpStatus.NOT_FOUND);
    }
    return this.ensureAccount({ memberId: member.memberId, memberRef: member._id });
  }

  // ---- Administrative adjustments ---------------------------------------

  /** Audited points adjustment with a mandatory reason. Idempotent on the optional key. */
  async adminAdjust(
    actor: AuthenticatedMember,
    memberId: string,
    dto: AdjustPointsDto,
  ): Promise<RewardsAdjustmentResponseDto> {
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new AppException(
        'POINTS_ADJUSTMENT_REASON_REQUIRED',
        'A reason is required for a points adjustment',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!Number.isInteger(dto.points) || dto.points <= 0) {
      throw new AppException(
        'INVALID_POINTS_AMOUNT',
        'Points must be positive integers',
        HttpStatus.BAD_REQUEST,
      );
    }
    const member = await this.members.findByIdentifier(memberId.trim());
    if (!member) {
      throw new AppException('MEMBER_NOT_FOUND', 'Member not found', HttpStatus.NOT_FOUND);
    }
    const isCredit = dto.direction === RewardAdjustmentDirection.Credit;
    const type = isCredit ? RewardTransactionType.AdminCredit : RewardTransactionType.AdminDebit;
    const direction = isCredit
      ? RewardTransactionDirection.Credit
      : RewardTransactionDirection.Debit;
    const idempotencyKey = (dto.idempotencyKey?.trim() || generateRewardsTransactionReference())
      .toUpperCase();
    const description =
      dto.description?.trim() || `Administrative points ${isCredit ? 'credit' : 'debit'}`;

    const session = await this.connection.startSession();
    try {
      let outcome: { transaction: RewardsTransactionDocument; account: RewardsAccountDocument } | null =
        null;
      await session.withTransaction(async () => {
        const ensured = await this.ensureAccount(
          { memberId: member.memberId, memberRef: member._id },
          session,
        );
        let transaction: RewardsTransactionDocument | null = await this.transactionModel
          .findOne({ idempotencyKey })
          .session(session)
          .exec();
        if (!transaction) {
          transaction = await this.appendPointsEntry(
            {
              account: ensured,
              type,
              direction,
              points: dto.points,
              sourceType: 'ADMIN',
              sourceReference: generateRewardsTransactionReference(),
              idempotencyKey,
              description,
              reason,
              actorMemberId: actor.memberId,
              actorRole: actor.role,
              metadata: { memberId: member.memberId },
            },
            session,
          );
        }
        const account = await this.accountModel
          .findOne({ reference: transaction.accountReference })
          .session(session)
          .exec();
        outcome = { transaction, account: account ?? ensured };
      });
      const result = outcome as {
        transaction: RewardsTransactionDocument;
        account: RewardsAccountDocument;
      } | null;
      if (!result) {
        throw new AppException(
          'REWARDS_NOT_UPDATED',
          'The points adjustment was not applied',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      this.audit.record({
        action: 'rewards.adjusted',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        targetMemberId: member.memberId,
        metadata: {
          type,
          points: dto.points,
          reason,
          idempotencyKey,
          transactionReference: result.transaction.reference,
        },
      });
      return {
        transaction: toRewardsTransactionDto(result.transaction, { includeAudit: true }),
        account: toRewardsAccountDto(result.account),
      };
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }
      this.logger.error(`Points adjustment failed for ${member.memberId}: ${(error as Error).message}`);
      throw new AppException(
        'REWARDS_NOT_UPDATED',
        'The points adjustment could not be applied; no change was kept',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    } finally {
      await session.endSession();
    }
  }

  /**
   * Compensating reversal of an existing points entry with a mandatory reason.
   * The original entry is never touched and can only be reversed once.
   */
  async adminReverse(
    actor: AuthenticatedMember,
    reference: string,
    dto: ReversePointsTransactionDto,
  ): Promise<RewardsAdjustmentResponseDto> {
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new AppException(
        'REVERSAL_REASON_REQUIRED',
        'A reason is required to reverse a points transaction',
        HttpStatus.BAD_REQUEST,
      );
    }
    const normalized = reference.trim().toUpperCase();
    const session = await this.connection.startSession();
    try {
      let outcome: { transaction: RewardsTransactionDocument; account: RewardsAccountDocument } | null =
        null;
      await session.withTransaction(async () => {
        const original = await this.transactionModel
          .findOne({ reference: normalized })
          .session(session)
          .exec();
        if (!original) {
          throw new AppException(
            'REWARDS_TRANSACTION_NOT_FOUND',
            'Rewards transaction not found',
            HttpStatus.NOT_FOUND,
          );
        }
        if (original.type === RewardTransactionType.Reversal) {
          throw new AppException(
            'REVERSAL_NOT_REVERSIBLE',
            'A reversal entry cannot be reversed',
            HttpStatus.CONFLICT,
          );
        }
        const account = await this.accountModel
          .findOne({ reference: original.accountReference })
          .session(session)
          .exec();
        if (!account) {
          throw new AppException(
            'REWARDS_ACCOUNT_NOT_FOUND',
            'Rewards account not found',
            HttpStatus.CONFLICT,
          );
        }
        const existing = await this.transactionModel
          .findOne({ idempotencyKey: `REVERSAL:${original.reference}` })
          .session(session)
          .exec();
        let reversal: RewardsTransactionDocument | null = existing;
        if (!reversal) {
          const reverseCredit = original.direction === RewardTransactionDirection.Debit;
          reversal = await this.appendPointsEntry(
            {
              account,
              type: RewardTransactionType.Reversal,
              direction: reverseCredit
                ? RewardTransactionDirection.Credit
                : RewardTransactionDirection.Debit,
              points: original.points,
              sourceType: 'REVERSAL',
              sourceReference: original.reference,
              idempotencyKey: `REVERSAL:${original.reference}`,
              description: `Reversal of points transaction ${original.reference}`,
              reason,
              referenceTransactionReference: original.reference,
              actorMemberId: actor.memberId,
              actorRole: actor.role,
              metadata: { reversedTransactionReference: original.reference },
            },
            session,
          );
        }
        if (!reversal) {
          throw new AppException(
            'REWARDS_NOT_UPDATED',
            'The points reversal could not be written',
            HttpStatus.SERVICE_UNAVAILABLE,
          );
        }
        const refreshed = await this.accountModel
          .findOne({ reference: reversal.accountReference })
          .session(session)
          .exec();
        outcome = { transaction: reversal, account: refreshed ?? account };
      });
      const result = outcome as {
        transaction: RewardsTransactionDocument;
        account: RewardsAccountDocument;
      } | null;
      if (!result) {
        throw new AppException(
          'REWARDS_NOT_UPDATED',
          'The points reversal was not applied',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      this.audit.record({
        action: 'rewards.reversed',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        targetMemberId: result.account.memberId,
        metadata: {
          transactionReference: result.transaction.reference,
          reversedTransactionReference: normalized,
          points: result.transaction.points,
          reason,
        },
      });
      return {
        transaction: toRewardsTransactionDto(result.transaction, { includeAudit: true }),
        account: toRewardsAccountDto(result.account),
      };
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }
      this.logger.error(`Points reversal failed for ${normalized}: ${(error as Error).message}`);
      throw new AppException(
        'REWARDS_NOT_UPDATED',
        'The points reversal could not be applied; no change was kept',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    } finally {
      await session.endSession();
    }
  }

  // ---- Reconciliation ----------------------------------------------------

  /** Reconciles points accounts against the immutable points ledger. Read-only. */
  async reconciliationReport(actor: AuthenticatedMember): Promise<RewardsReconciliationReportDto> {
    const issues: WalletReconciliationIssueDto[] = [];
    const [accounts, transactions] = await Promise.all([
      this.accountModel.find({}).sort({ createdAt: 1 }).limit(5000).exec(),
      this.transactionModel.find({}).sort({ recordedAt: 1, _id: 1 }).limit(20000).exec(),
    ]);
    const accountByReference = new Map(accounts.map((account) => [account.reference, account]));
    const derived = new Map<string, { balance: number; credited: number; debited: number }>();
    for (const entry of transactions) {
      const bucket = derived.get(entry.accountReference) ?? { balance: 0, credited: 0, debited: 0 };
      if (entry.direction === RewardTransactionDirection.Credit) {
        bucket.balance += entry.points;
        bucket.credited += entry.points;
      } else {
        bucket.balance -= entry.points;
        bucket.debited += entry.points;
      }
      derived.set(entry.accountReference, bucket);
      if (!accountByReference.has(entry.accountReference)) {
        issues.push({
          code: 'LEDGER_ACCOUNT_MISSING',
          memberId: entry.memberId,
          walletReference: entry.accountReference,
          detail: `Points entry ${entry.reference} references an account that does not exist`,
        });
      }
    }
    for (const account of accounts) {
      const bucket = derived.get(account.reference) ?? { balance: 0, credited: 0, debited: 0 };
      if (
        account.pointsBalance !== bucket.balance ||
        account.totalCreditedPoints !== bucket.credited ||
        account.totalDebitedPoints !== bucket.debited
      ) {
        issues.push({
          code: 'POINTS_BALANCE_MISMATCH',
          memberId: account.memberId,
          walletReference: account.reference,
          detail: `Account points (balance ${account.pointsBalance}, credited ${account.totalCreditedPoints}, debited ${account.totalDebitedPoints}) do not match the ledger (balance ${bucket.balance}, credited ${bucket.credited}, debited ${bucket.debited})`,
        });
      }
    }
    this.audit.record({
      action: 'rewards.reconciliation.reported',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: {
        checkedAccounts: accounts.length,
        checkedTransactions: transactions.length,
        issues: issues.length,
      },
    });
    return {
      ok: issues.length === 0,
      checkedAccounts: accounts.length,
      checkedTransactions: transactions.length,
      issues,
    };
  }
}

export type { RewardsTransactionDto };