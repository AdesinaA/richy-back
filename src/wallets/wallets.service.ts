import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { ClientSession, Connection, Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import { MembersService } from '../members/members.service';
import type {
  AdjustWalletDto,
  AdminListWalletTransactionsQueryDto,
  AdminListWalletsQueryDto,
  ListWalletTransactionsQueryDto,
} from './dto/wallet.dto';
import type {
  WalletDto,
  WalletListResponseDto,
  WalletReconciliationIssueDto,
  WalletReconciliationReportDto,
  WalletTransactionDto,
  WalletTransactionListResponseDto,
} from './dto/wallet-response.dto';
import {
  isSupportedWalletCurrency,
  SUPPORTED_WALLET_CURRENCIES,
  WalletTransactionDirection,
  WALLET_TRANSACTION_DIRECTIONS,
  WalletTransactionType,
} from './enums/wallet-transaction-type.enum';
import {
  paged,
  toWalletDto,
  toWalletTransactionDto,
} from './wallet.mapper';
import { PayoutRecord, PayoutRecordDocument } from './schemas/payout.schema';
import { WalletTransaction, WalletTransactionDocument } from './schemas/wallet-transaction.schema';
import { Wallet, WalletDocument } from './schemas/wallet.schema';
import {
  commissionCreditKey,
  commissionReversalKey,
  generateWalletReference,
  generateWalletTransactionReference,
} from './util/wallet-reference.util';
import {
  assertPositiveMinor,
  previousWalletBalances,
  WalletBalanceError,
  walletDelta,
} from './util/wallet-balance.util';

/** Minimal member identity needed to own a wallet. */
export interface WalletMember {
  memberId: string;
  memberRef: Types.ObjectId;
}

/** Commission facts required to build the wallet credit entry. */
export interface CommissionWalletFacts {
  reference: string;
  beneficiaryMemberId: string;
  beneficiaryRef: Types.ObjectId;
  commissionAmountMinor: number;
  currency: string;
  sourceInvestmentReference: string;
  investmentApprovalReference: string;
  commissionRuleVersion: string;
  generation: number;
}

/** Distribution entitlement facts required to build the wallet credit entry. */
export interface DistributionWalletFacts {
  entitlementReference: string;
  batchReference: string;
  projectReference: string;
  memberId: string;
  memberRef: Types.ObjectId;
  amountMinor: number;
  currency: string;
  investmentReferences: string[];
}

export interface WalletLedgerInput {
  wallet: WalletDocument;
  type: WalletTransactionType;
  amountMinor: number;
  sourceType: string;
  sourceReference: string;
  idempotencyKey: string;
  description: string;
  reason?: string | null;
  actorMemberId?: string | null;
  actorRole?: string | null;
  metadata?: Record<string, string | number | boolean | null> | null;
  recordedAt?: Date;
  /**
   * Public reference override (used for administrative adjustments where the
   * source is the transaction itself). Generated when omitted.
   */
  reference?: string;
}

const DEFAULT_CURRENCY = SUPPORTED_WALLET_CURRENCIES[0];

function isDuplicateKeyError(error: unknown): boolean {
  const candidate = error as { code?: number; name?: string } | null;
  return Boolean(
    candidate &&
      (candidate.code === 11000 ||
        candidate.name === 'MongoServerError' ||
        candidate.name === 'MongoBulkWriteError'),
  );
}

/**
 * Member cash wallet and immutable ledger (Phase 7).
 *
 * Every balance change is a single atomic `findOneAndUpdate` guarded by the
 * balance precondition, paired with one ledger insert inside the same MongoDB
 * transaction. Balances can never be edited directly: there is no update path
 * other than `appendLedgerEntry`, corrections are compensating entries and
 * every administrative adjustment carries a mandatory reason and actor.
 */
@Injectable()
export class WalletsService {
  private readonly logger = new Logger(WalletsService.name);

  constructor(
    @InjectModel(Wallet.name)
    private readonly walletModel: Model<WalletDocument>,
    @InjectModel(WalletTransaction.name)
    private readonly transactionModel: Model<WalletTransactionDocument>,
    @InjectModel(PayoutRecord.name)
    private readonly payoutModel: Model<PayoutRecordDocument>,
    private readonly members: MembersService,
    private readonly audit: AuditService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  // ---- Wallet creation ---------------------------------------------------

  /**
   * Idempotently ensures exactly one wallet per member and currency. Uses a
   * `$setOnInsert` upsert on the unique `{memberId, currency}` index so
   * concurrent callers converge on the same document.
   */
  async ensureWallet(
    member: WalletMember,
    currency: string,
    session?: ClientSession,
  ): Promise<WalletDocument> {
    const normalized = currency.trim().toUpperCase();
    if (!isSupportedWalletCurrency(normalized)) {
      throw new AppException(
        'UNSUPPORTED_WALLET_CURRENCY',
        `Currency ${normalized} is not supported by the wallet`,
        HttpStatus.BAD_REQUEST,
      );
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const wallet = await this.walletModel
          .findOneAndUpdate(
            { memberId: member.memberId, currency: normalized },
            {
              $setOnInsert: {
                reference: generateWalletReference(),
                memberId: member.memberId,
                memberRef: member.memberRef,
                currency: normalized,
                availableMinor: 0,
                reservedMinor: 0,
                totalCreditedMinor: 0,
                totalDebitedMinor: 0,
              },
            },
            { upsert: true, new: true, setDefaultsOnInsert: true, session: session ?? undefined },
          )
          .exec();
        if (wallet) {
          return wallet;
        }
      } catch (error) {
        if (!isDuplicateKeyError(error)) {
          throw error;
        }
        // Unique reference or concurrent upsert: re-read the existing wallet.
        const existing = await this.walletModel
          .findOne({ memberId: member.memberId, currency: normalized })
          .session(session ?? null)
          .exec();
        if (existing) {
          return existing;
        }
      }
    }
    throw new AppException(
      'WALLET_NOT_CREATED',
      'The wallet could not be created; no change was kept',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  // ---- Ledger core -------------------------------------------------------

  /**
   * Appends one immutable ledger entry and moves the wallet balances
   * atomically inside the caller's transaction. Returns the existing entry
   * when the idempotency key was already used.
   */
  async appendLedgerEntry(
    input: WalletLedgerInput,
    session: ClientSession,
  ): Promise<WalletTransactionDocument> {
    try {
      assertPositiveMinor(input.amountMinor);
    } catch (error) {
      if (error instanceof WalletBalanceError) {
        throw new AppException(error.code, error.message, HttpStatus.BAD_REQUEST);
      }
      throw error;
    }

    const existing = await this.transactionModel
      .findOne({ idempotencyKey: input.idempotencyKey })
      .session(session)
      .exec();
    if (existing) {
      return existing;
    }

    let delta;
    try {
      delta = walletDelta(input.type, input.amountMinor);
    } catch (error) {
      if (error instanceof WalletBalanceError) {
        throw new AppException(error.code, error.message, HttpStatus.BAD_REQUEST);
      }
      throw error;
    }

    const filter: Record<string, unknown> = { _id: input.wallet._id };
    if (delta.requires === 'availableMinor') {
      filter.availableMinor = { $gte: input.amountMinor };
    } else if (delta.requires === 'reservedMinor') {
      filter.reservedMinor = { $gte: input.amountMinor };
    }
    const increment: Record<string, number> = {};
    if (delta.availableMinor !== 0) increment.availableMinor = delta.availableMinor;
    if (delta.reservedMinor !== 0) increment.reservedMinor = delta.reservedMinor;
    if (delta.totalCreditedMinor !== 0) increment.totalCreditedMinor = delta.totalCreditedMinor;
    if (delta.totalDebitedMinor !== 0) increment.totalDebitedMinor = delta.totalDebitedMinor;

    const updated = await this.walletModel
      .findOneAndUpdate(filter, { $inc: increment }, { new: true, session })
      .exec();
    if (!updated) {
      if (delta.requires === 'reservedMinor') {
        throw new AppException(
          'INSUFFICIENT_RESERVED_FUNDS',
          'Insufficient reserved wallet balance',
          HttpStatus.CONFLICT,
        );
      }
      throw new AppException(
        'INSUFFICIENT_WALLET_BALANCE',
        'Insufficient available wallet balance',
        HttpStatus.CONFLICT,
      );
    }

    const previous = previousWalletBalances(
      {
        availableMinor: updated.availableMinor,
        reservedMinor: updated.reservedMinor,
        totalCreditedMinor: updated.totalCreditedMinor,
        totalDebitedMinor: updated.totalDebitedMinor,
      },
      input.type,
      input.amountMinor,
    );

    const created = await this.transactionModel.create(
      [
        {
          reference: input.reference ?? generateWalletTransactionReference(),
          walletReference: updated.reference,
          walletRef: updated._id,
          memberId: updated.memberId,
          type: input.type,
          amountMinor: input.amountMinor,
          currency: updated.currency,
          direction: WALLET_TRANSACTION_DIRECTIONS[input.type],
          previousAvailableMinor: previous.availableMinor,
          newAvailableMinor: updated.availableMinor,
          previousReservedMinor: previous.reservedMinor,
          newReservedMinor: updated.reservedMinor,
          sourceReference: input.sourceReference.trim().toUpperCase(),
          sourceType: input.sourceType.trim().toUpperCase(),
          idempotencyKey: input.idempotencyKey.trim().toUpperCase(),
          description: input.description,
          reason: input.reason ?? null,
          actorMemberId: input.actorMemberId ?? null,
          actorRole: input.actorRole ?? null,
          recordedAt: input.recordedAt ?? new Date(),
          metadata: input.metadata ?? null,
        },
      ],
      { session },
    );
	const entry = created[0];
	// Every ledger append is part of the persistent financial audit trail; the
	// write shares the caller's transaction so a rollback removes both.
	await this.audit.recordFinancial(
	{
	module: 'wallets',
	entityType: 'WALLET_TRANSACTION',
	entityReference: entry.reference,
	eventType: `wallet.transaction.${entry.type.toLowerCase()}`,
	outcome: 'success',
	actorMemberId: input.actorMemberId ?? null,
	actorRole: input.actorRole ?? null,
	sourceReference: entry.idempotencyKey,
	previousState: {
	availableMinor: previous.availableMinor,
	reservedMinor: previous.reservedMinor,
	},
	newState: {
	availableMinor: updated.availableMinor,
	reservedMinor: updated.reservedMinor,
	},
	reason: input.reason ?? null,
	relatedReferences: [updated.reference, entry.sourceReference],
	metadata: {
	type: entry.type,
	amountMinor: entry.amountMinor,
	currency: entry.currency,
	memberId: entry.memberId,
	sourceType: entry.sourceType,
	},
	},
	{ session },
	);
	return entry;
  }

  // ---- Commission integration -------------------------------------------

  /**
   * Creates exactly one COMMISSION_CREDIT wallet entry for an APPROVED
   * commission inside the commission-approval transaction. Idempotent on the
   * deterministic `COMMISSION:<ref>:CREDIT` key.
   */
  async creditCommission(
    session: ClientSession,
    commission: CommissionWalletFacts,
    actor: AuthenticatedMember,
    now: Date,
  ): Promise<WalletTransactionDocument> {
    const key = commissionCreditKey(commission.reference);
    const existing = await this.transactionModel
      .findOne({ idempotencyKey: key })
      .session(session)
      .exec();
    if (existing) {
      return existing;
    }
    const wallet = await this.ensureWallet(
      { memberId: commission.beneficiaryMemberId, memberRef: commission.beneficiaryRef },
      commission.currency,
      session,
    );
    return this.appendLedgerEntry(
      {
        wallet,
        type: WalletTransactionType.CommissionCredit,
        amountMinor: commission.commissionAmountMinor,
        sourceType: 'COMMISSION',
        sourceReference: commission.reference,
        idempotencyKey: key,
        description: `Commission credit for ${commission.reference}`,
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        metadata: {
          commissionReference: commission.reference,
          investmentReference: commission.sourceInvestmentReference,
          approvalReference: commission.investmentApprovalReference,
          commissionRuleVersion: commission.commissionRuleVersion,
          generation: commission.generation,
        },
        recordedAt: now,
      },
      session,
    );
  }

  /**
   * Compensating wallet reversal for a commission that was credited but never
   * settled. Requires sufficient available balance: a reversal never creates a
   * negative balance. Returns null when no credit exists (commission was never
   * approved) or when a reversal was already written.
   */
  async reverseCommissionCredit(
    session: ClientSession,
    commission: { reference: string },
    reason: string,
    actor: AuthenticatedMember,
    now: Date,
  ): Promise<WalletTransactionDocument | null> {
    const key = commissionReversalKey(commission.reference);
    const existing = await this.transactionModel
      .findOne({ idempotencyKey: key })
      .session(session)
      .exec();
    if (existing) {
      return existing;
    }
    const credit = await this.transactionModel
      .findOne({
        sourceType: 'COMMISSION',
        sourceReference: commission.reference.trim().toUpperCase(),
        type: WalletTransactionType.CommissionCredit,
      })
      .session(session)
      .exec();
    if (!credit) {
      return null;
    }
    const wallet = await this.walletModel
      .findOne({ reference: credit.walletReference })
      .session(session)
      .exec();
    if (!wallet) {
      throw new AppException(
        'WALLET_NOT_FOUND',
        `Wallet ${credit.walletReference} for commission ${commission.reference} was not found`,
        HttpStatus.CONFLICT,
      );
    }
    return this.appendLedgerEntry(
      {
        wallet,
        type: WalletTransactionType.Reversal,
        amountMinor: credit.amountMinor,
        sourceType: 'COMMISSION',
        sourceReference: commission.reference,
        idempotencyKey: key,
        description: `Reversal of commission credit ${commission.reference}`,
        reason,
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        metadata: {
          commissionReference: commission.reference,
          reversedTransactionReference: credit.reference,
        },
        recordedAt: now,
      },
      session,
    );
  }

  /** True when the commission already has its single COMMISSION_CREDIT entry. */
 // ---- Distribution integration (Phase 8) -------------------------------

 /**
 * Credits one APPROVED distribution entitlement to the member wallet inside
 * the entitlement-approval/credit transaction. Uses the distinct
 * INVESTMENT_DISTRIBUTION_CREDIT type (never a commission) and is idempotent
 * on the deterministic `DISTRIBUTION:<ref>:CREDIT` key.
 */
 async creditDistributionEntitlement(
 session: ClientSession,
 entitlement: DistributionWalletFacts,
 actor: { memberId: string; role: string },
 now: Date,
 ): Promise<WalletTransactionDocument> {
 const key = `DISTRIBUTION:${entitlement.entitlementReference.trim().toUpperCase()}:CREDIT`;
 const existing = await this.transactionModel
 .findOne({ idempotencyKey: key })
 .session(session)
 .exec();
 if (existing) {
 return existing;
 }
 const wallet = await this.ensureWallet(
 { memberId: entitlement.memberId, memberRef: entitlement.memberRef },
 entitlement.currency,
 session,
 );
 return this.appendLedgerEntry(
 {
 wallet,
 type: WalletTransactionType.InvestmentDistributionCredit,
 amountMinor: entitlement.amountMinor,
 sourceType: 'DISTRIBUTION_ENTITLEMENT',
 sourceReference: entitlement.entitlementReference,
 idempotencyKey: key,
 description: `Investment distribution credit for ${entitlement.entitlementReference}`,
 actorMemberId: actor.memberId,
 actorRole: actor.role,
 metadata: {
 entitlementReference: entitlement.entitlementReference,
 batchReference: entitlement.batchReference,
 projectReference: entitlement.projectReference,
 investmentReferences: entitlement.investmentReferences.join(','),
 },
 recordedAt: now,
 },
 session,
 );
 }

  async hasCommissionCredit(reference: string, session?: ClientSession): Promise<boolean> {
    const credit = await this.transactionModel
      .findOne({
        sourceType: 'COMMISSION',
        sourceReference: reference.trim().toUpperCase(),
        type: WalletTransactionType.CommissionCredit,
      })
      .session(session ?? null)
      .exec();
    return credit !== null;
  }

  // ---- Member queries ----------------------------------------------------

  async getOwnWallet(member: AuthenticatedMember): Promise<WalletDto> {
    const wallet = await this.requireMemberWallet(member.memberId, DEFAULT_CURRENCY);
    return toWalletDto(wallet);
  }

  async listOwnTransactions(
    member: AuthenticatedMember,
    query: ListWalletTransactionsQueryDto,
  ): Promise<WalletTransactionListResponseDto> {
    return this.queryTransactions(
      { ...this.transactionFilter(query), memberId: member.memberId },
      query.page ?? 1,
      query.limit ?? 20,
      false,
    );
  }

  // ---- Administrative queries -------------------------------------------

  async adminListWallets(query: AdminListWalletsQueryDto): Promise<WalletListResponseDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const filter: Record<string, unknown> = {};
    if (query.member?.trim()) filter.memberId = query.member.trim();
    if (query.currency?.trim()) filter.currency = query.currency.trim().toUpperCase();
    const [items, total] = await Promise.all([
      this.walletModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.walletModel.countDocuments(filter).exec(),
    ]);
    return paged(items.map(toWalletDto), total, page, limit);
  }

  async adminGetWallet(memberId: string): Promise<WalletDto> {
    const wallet = await this.requireMemberWallet(memberId.trim(), DEFAULT_CURRENCY);
    return toWalletDto(wallet);
  }

  async adminListTransactions(
    query: AdminListWalletTransactionsQueryDto,
  ): Promise<WalletTransactionListResponseDto> {
    const filter: Record<string, unknown> = this.transactionFilter(query);
    if (query.member?.trim()) filter.memberId = query.member.trim();
    if (query.wallet?.trim()) filter.walletReference = query.wallet.trim().toUpperCase();
    if (query.sourceReference?.trim()) {
      filter.sourceReference = query.sourceReference.trim().toUpperCase();
    }
    return this.queryTransactions(filter, query.page ?? 1, query.limit ?? 20, true);
  }

  private transactionFilter(query: ListWalletTransactionsQueryDto): Record<string, unknown> {
    const filter: Record<string, unknown> = {};
    if (query.type) filter.type = query.type;
    if (query.currency?.trim()) filter.currency = query.currency.trim().toUpperCase();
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
  ): Promise<WalletTransactionListResponseDto> {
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
      items.map((item) => toWalletTransactionDto(item, { includeAudit })),
      total,
      page,
      limit,
    );
  }

  private async requireMemberWallet(memberId: string, currency: string): Promise<WalletDocument> {
    const member = await this.members.findByIdentifier(memberId);
    if (!member) {
      throw new AppException('MEMBER_NOT_FOUND', 'Member not found', HttpStatus.NOT_FOUND);
    }
    return this.ensureWallet({ memberId: member.memberId, memberRef: member._id }, currency);
  }

  // ---- Administrative adjustment ----------------------------------------

  /**
   * Audited administrative wallet adjustment. Only ADMIN_CREDIT and ADMIN_DEBIT
   * are accepted, an amount in minor units and a mandatory reason are required,
   * and the whole change happens inside one transaction with a ledger entry.
   */
  async adjustWallet(
    actor: AuthenticatedMember,
    memberId: string,
    dto: AdjustWalletDto,
  ): Promise<WalletDto> {
    if (
      dto.type !== WalletTransactionType.AdminCredit &&
      dto.type !== WalletTransactionType.AdminDebit
    ) {
      throw new AppException(
        'INVALID_WALLET_ADJUSTMENT_TYPE',
        'Only ADMIN_CREDIT and ADMIN_DEBIT adjustments are permitted',
        HttpStatus.BAD_REQUEST,
      );
    }
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new AppException(
        'WALLET_ADJUSTMENT_REASON_REQUIRED',
        'A reason is required for a wallet adjustment',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!Number.isInteger(dto.amountMinor) || dto.amountMinor <= 0) {
      throw new AppException(
        'INVALID_WALLET_AMOUNT',
        'Wallet amounts must be positive integers in minor units',
        HttpStatus.BAD_REQUEST,
      );
    }
    const member = await this.members.findByIdentifier(memberId.trim());
    if (!member) {
      throw new AppException('MEMBER_NOT_FOUND', 'Member not found', HttpStatus.NOT_FOUND);
    }
    const idempotencyKey = (dto.idempotencyKey?.trim() || generateWalletTransactionReference())
      .toUpperCase();
    const description = dto.description?.trim() || `Administrative wallet ${dto.type.toLowerCase()}`;

    const session = await this.connection.startSession();
    try {
      let wallet: WalletDocument | null = null;
	let entryReference: string | null = null as string | null;
      await session.withTransaction(async () => {
        const ensured = await this.ensureWallet(
          { memberId: member.memberId, memberRef: member._id },
          DEFAULT_CURRENCY,
          session,
        );
        let entry: WalletTransactionDocument | null = await this.transactionModel
          .findOne({ idempotencyKey })
          .session(session)
          .exec();
        if (!entry) {
          const reference = generateWalletTransactionReference();
          entry = await this.appendLedgerEntry(
            {
              wallet: ensured,
              type: dto.type,
              amountMinor: dto.amountMinor,
              sourceType: 'ADMIN',
              sourceReference: reference,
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
        if (!entry) {
          throw new AppException(
            'WALLET_NOT_UPDATED',
            'The wallet adjustment could not be written',
            HttpStatus.SERVICE_UNAVAILABLE,
          );
        }
	entryReference = entry.reference;
        const refreshed = await this.walletModel
          .findOne({ reference: entry.walletReference })
          .session(session)
          .exec();
        wallet = refreshed ?? ensured;
      });
      const result = wallet as WalletDocument | null;
      if (!result) {
        throw new AppException(
          'WALLET_NOT_UPDATED',
          'The wallet adjustment was not applied',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      this.audit.record({
        action: 'wallet.adjusted',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        targetMemberId: member.memberId,
        metadata: {
          type: dto.type,
          amountMinor: dto.amountMinor,
          currency: result.currency,
          reason,
          idempotencyKey,
        },
      });
	await this.audit.recordFinancial({
	module: 'wallets',
	entityType: 'WALLET',
	entityReference: result.reference,
	eventType: 'wallet.adjusted',
	outcome: 'success',
	actorMemberId: actor.memberId,
	actorRole: actor.role,
	sourceReference: idempotencyKey,
	newState: {
	availableMinor: result.availableMinor,
	reservedMinor: result.reservedMinor,
	totalCreditedMinor: result.totalCreditedMinor,
	totalDebitedMinor: result.totalDebitedMinor,
	},
	reason,
	relatedReferences: [entryReference].filter((value): value is string => Boolean(value)),
	metadata: {
	type: dto.type,
	amountMinor: dto.amountMinor,
	currency: result.currency,
	memberId: member.memberId,
	},
	});
      return toWalletDto(result);
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }
      this.logger.error(`Wallet adjustment failed for ${member.memberId}: ${(error as Error).message}`);
      throw new AppException(
        'WALLET_NOT_UPDATED',
        'The wallet adjustment could not be applied; no change was kept',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    } finally {
      await session.endSession();
    }
  }

  // ---- Reconciliation ----------------------------------------------------

  /**
   * Reconciles wallets against the immutable ledger, commissions and payouts.
   * Read-only: it reports issues, it never mutates financial data.
 *
 * Completeness (H-3): every eligible ledger transaction is processed. The
 * ledger, wallets, payouts and approved commissions are streamed in cursor
 * batches, so memory stays bounded by the batch size instead of the collection
 * size; no silent row cap exists. If processing is interrupted (e.g. the
 * database becomes unreachable mid-scan), the report is marked `truncated`
 * with the failure reason and `ok` is false — an incomplete scan never reports
 * a definitive balance mismatch.
   */
  async reconciliationReport(actor: AuthenticatedMember): Promise<WalletReconciliationReportDto> {
 const issues: WalletReconciliationIssueDto[] = [];
 const derived = new Map<string, { available: number; reserved: number; credited: number; debited: number }>();
 const creditSources = new Set<string>();
 const settlementByPayout = new Map<string, string>();
 const walletReferences = new Set<string>();
 // Balance comparisons are collected here and only published once every scan
 // completed: an incomplete scan must never assert a definitive mismatch.
 const pendingBalanceIssues: WalletReconciliationIssueDto[] = [];
 let checkedWallets = 0;
 let checkedTransactions = 0;
 let checkedPayouts = 0;
 let batches = 0;
 let interrupted: string | null = null;

 // Pass 1 — ledger. Streamed in cursor batches ordered by (recordedAt, _id),
 // so every ledger entry is read exactly once for any ledger size while memory
 // stays bounded by the batch size plus one aggregate row per wallet.
 try {
 const ledgerCursor = this.transactionModel
 .find({})
 .sort({ recordedAt: 1, _id: 1 })
 .batchSize(WALLET_RECONCILIATION_LEDGER_BATCH)
 .cursor();
 let batch: WalletTransactionDocument[] = [];
 for await (const entry of ledgerCursor) {
 batch.push(entry);
 if (batch.length < WALLET_RECONCILIATION_LEDGER_BATCH) continue;
 checkedTransactions += applyLedgerBatch(batch, derived, creditSources, settlementByPayout);
 batches += 1;
 batch = [];
 }
 if (batch.length > 0) {
 checkedTransactions += applyLedgerBatch(batch, derived, creditSources, settlementByPayout);
 batches += 1;
 }
 } catch (error) {
 interrupted = `LEDGER_SCAN_INTERRUPTED:${(error as Error).name}`;
 this.logger.warn(`Wallet reconciliation ledger scan interrupted: ${(error as Error).message}`);
 }

 // Pass 2 — wallets. Each wallet is compared with the ledger totals derived
 // above; the wallet reference set is collected here so orphan ledger entries
 // can be reported once both sides are known.
 try {
 const walletCursor = this.walletModel
 .find({})
 .sort({ createdAt: 1, _id: 1 })
 .batchSize(WALLET_RECONCILIATION_WALLET_BATCH)
 .cursor();
 let batch: WalletDocument[] = [];
 for await (const wallet of walletCursor) {
 batch.push(wallet);
 if (batch.length < WALLET_RECONCILIATION_WALLET_BATCH) continue;
 checkedWallets += applyWalletBatch(batch, derived, walletReferences, pendingBalanceIssues);
 batches += 1;
 batch = [];
 }
 if (batch.length > 0) {
 checkedWallets += applyWalletBatch(batch, derived, walletReferences, pendingBalanceIssues);
 batches += 1;
 }
 } catch (error) {
 interrupted = interrupted ?? `WALLET_SCAN_INTERRUPTED:${(error as Error).name}`;
 this.logger.warn(`Wallet reconciliation wallet scan interrupted: ${(error as Error).message}`);
 }

 // Pass 3 — payouts. Settlement ledger entries were indexed during pass 1.
 try {
 const payoutCursor = this.payoutModel
 .find({})
 .sort({ createdAt: 1, _id: 1 })
 .batchSize(WALLET_RECONCILIATION_PAYOUT_BATCH)
 .cursor();
 let batch: PayoutRecordDocument[] = [];
 for await (const payout of payoutCursor) {
 batch.push(payout);
 if (batch.length < WALLET_RECONCILIATION_PAYOUT_BATCH) continue;
 checkedPayouts += applyPayoutBatch(batch, settlementByPayout, issues);
 batches += 1;
 batch = [];
 }
 if (batch.length > 0) {
 checkedPayouts += applyPayoutBatch(batch, settlementByPayout, issues);
 batches += 1;
 }
 } catch (error) {
 interrupted = interrupted ?? `PAYOUT_SCAN_INTERRUPTED:${(error as Error).name}`;
 this.logger.warn(`Wallet reconciliation payout scan interrupted: ${(error as Error).message}`);
 }

 // Pass 4 — commissions. Every APPROVED/PAID commission must have a wallet
 // credit; streamed so the credit-source set is complete for the ledger.
 try {
 const commissionCursor = this.transactionModel.db
 .collection('commissions')
 .find(
 { status: { $in: ['APPROVED', 'PAID'] } },
 { projection: { reference: 1, status: 1, beneficiaryMemberId: 1, settlementReference: 1 } },
 )
 .sort({ _id: 1 })
 .batchSize(WALLET_RECONCILIATION_COMMISSION_BATCH)
 ;
 let batch: Record<string, unknown>[] = [];
 for await (const commission of commissionCursor) {
 batch.push(commission as Record<string, unknown>);
 if (batch.length < WALLET_RECONCILIATION_COMMISSION_BATCH) continue;
 applyCommissionBatch(batch, creditSources, issues);
 batches += 1;
 batch = [];
 }
 if (batch.length > 0) {
 applyCommissionBatch(batch, creditSources, issues);
 batches += 1;
 }
 } catch (error) {
 interrupted = interrupted ?? `COMMISSION_SCAN_INTERRUPTED:${(error as Error).name}`;
 this.logger.warn(`Wallet reconciliation commission scan interrupted: ${(error as Error).message}`);
 }

 // Orphan ledger entries need both scans; skipped when either was interrupted
 // so an incomplete report never definitively flags a wallet.
 if (!interrupted) {
 for (const [walletReference, bucket] of derived.entries()) {
 if (walletReferences.has(walletReference)) continue;
 issues.push({
 code: 'LEDGER_WALLET_MISSING',
 memberId: null,
 walletReference,
 detail: `Ledger entries reference wallet ${walletReference} which does not exist (derived available ${bucket.available}, reserved ${bucket.reserved}, credited ${bucket.credited}, debited ${bucket.debited})`,
 });
 }
 }
 // Publish balance comparisons only for a complete scan.
 if (!interrupted) {
  issues.push(...pendingBalanceIssues);
 }

 const truncated = interrupted !== null;
 this.audit.record({
 action: 'wallet.reconciliation.reported',
 outcome: truncated ? 'failure' : 'success',
 actorMemberId: actor.memberId,
 actorRole: actor.role,
 metadata: {
 checkedWallets,
 checkedTransactions,
 checkedPayouts,
 issues: issues.length,
 truncated,
 batches,
 ...(interrupted ? { interruption: interrupted } : {}),
 },
 });

 return {
 ok: !truncated && issues.length === 0,
 truncated,
 checkedWallets,
 checkedTransactions,
 checkedPayouts,
 processedBatches: batches,
 ...(interrupted ? { interruptionReason: interrupted } : {}),
 issues,
 };
 }

 /** Direction helper re-exported for tests and documentation. */
 static directionFor(type: WalletTransactionType): WalletTransactionDirection {
 return WALLET_TRANSACTION_DIRECTIONS[type];
 }
}

/** Cursor read size only — never a cap on scanned rows. */
const WALLET_RECONCILIATION_LEDGER_BATCH = 500;
const WALLET_RECONCILIATION_WALLET_BATCH = 200;
const WALLET_RECONCILIATION_PAYOUT_BATCH = 200;
const WALLET_RECONCILIATION_COMMISSION_BATCH = 200;

function applyLedgerBatch(
 entries: WalletTransactionDocument[],
 derived: Map<string, { available: number; reserved: number; credited: number; debited: number }>,
 creditSources: Set<string>,
 settlementByPayout: Map<string, string>,
): number {
 for (const entry of entries) {
 const bucket = derived.get(entry.walletReference) ?? { available: 0, reserved: 0, credited: 0, debited: 0 };
 if (entry.type === WalletTransactionType.CommissionCredit) {
 creditSources.add(entry.sourceReference);
 }
 const applied = walletDelta(entry.type, entry.amountMinor);
 bucket.available += applied.availableMinor;
 bucket.reserved += applied.reservedMinor;
 bucket.credited += applied.totalCreditedMinor;
 bucket.debited += applied.totalDebitedMinor;
 derived.set(entry.walletReference, bucket);
 if (entry.type === WalletTransactionType.PayoutSettlement) {
 settlementByPayout.set(entry.sourceReference, entry.reference);
 }
 }
 return entries.length;
}

function applyWalletBatch(
 wallets: WalletDocument[],
 derived: Map<string, { available: number; reserved: number; credited: number; debited: number }>,
 walletReferences: Set<string>,
 issues: WalletReconciliationIssueDto[],
): number {
 for (const wallet of wallets) {
 walletReferences.add(wallet.reference);
 const bucket = derived.get(wallet.reference) ?? { available: 0, reserved: 0, credited: 0, debited: 0 };
 if (
 wallet.availableMinor !== bucket.available ||
 wallet.reservedMinor !== bucket.reserved ||
 wallet.totalCreditedMinor !== bucket.credited ||
 wallet.totalDebitedMinor !== bucket.debited
 ) {
 issues.push({
 code: 'BALANCE_MISMATCH',
 memberId: wallet.memberId,
 walletReference: wallet.reference,
 detail: `Wallet balances (available ${wallet.availableMinor}, reserved ${wallet.reservedMinor}, credited ${wallet.totalCreditedMinor}, debited ${wallet.totalDebitedMinor}) do not match the ledger (available ${bucket.available}, reserved ${bucket.reserved}, credited ${bucket.credited}, debited ${bucket.debited})`,
 });
 }
 }
 return wallets.length;
}

function applyPayoutBatch(
 payouts: PayoutRecordDocument[],
 settlementByPayout: Map<string, string>,
 issues: WalletReconciliationIssueDto[],
): number {
 for (const payout of payouts) {
 const settlementReference = settlementByPayout.get(payout.reference);
 if (!settlementReference) {
 issues.push({
 code: 'PAYOUT_NOT_SETTLED_IN_LEDGER',
 memberId: payout.memberId,
 walletReference: payout.walletReference,
 detail: `Payout ${payout.reference} has no PAYOUT_SETTLEMENT ledger entry`,
 });
 } else if (payout.settlementTransactionReference !== settlementReference) {
 issues.push({
 code: 'PAYOUT_SETTLEMENT_MISMATCH',
 memberId: payout.memberId,
 walletReference: payout.walletReference,
 detail: `Payout ${payout.reference} points at settlement entry ${String(payout.settlementTransactionReference)} but the ledger holds ${settlementReference}`,
 });
 }
 }
 return payouts.length;
}

function applyCommissionBatch(
 rows: Record<string, unknown>[],
 creditSources: Set<string>,
 issues: WalletReconciliationIssueDto[],
): void {
 for (const commission of rows) {
 const reference = String(commission.reference ?? '');
 if (!creditSources.has(reference)) {
 issues.push({
 code: 'COMMISSION_NOT_CREDITED',
 memberId: String(commission.beneficiaryMemberId ?? '') || null,
 walletReference: null,
 detail: `Commission ${reference} is ${String(commission.status)} without a wallet credit`,
 });
 }
 if (commission.status === 'PAID' && !commission.settlementReference) {
 issues.push({
 code: 'PAID_COMMISSION_WITHOUT_SETTLEMENT',
 memberId: String(commission.beneficiaryMemberId ?? '') || null,
 walletReference: null,
 detail: `Commission ${reference} is PAID without a settlement reference`,
 });
 }
 }
}
export type { WalletTransactionDto };