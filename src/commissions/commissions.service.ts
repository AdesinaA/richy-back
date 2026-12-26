import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { ClientSession, Connection } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import { PayoutsService } from '../wallets/payouts.service';
import { WalletsService } from '../wallets/wallets.service';
import { CommissionEventsService } from './commission-events.service';
import type {
  CancelCommissionDto,
  ListCommissionsQueryDto,
  RecordCommissionPaymentDto,
} from './dto/cycle.dto';
import type {
  CommissionDto,
  CommissionDetailResponseDto,
  CommissionListResponseDto,
} from './dto/cycle-response.dto';
import { toCommissionDetailDto, toCommissionDto } from './commissions.mapper';
import {
  canTransitionCommission,
  CommissionStatus,
} from './enums/commission-status.enum';
import {
  Commission,
  CommissionDocument,
} from './schemas/commission.schema';
import { CommissionEntityType } from './schemas/commission-event.schema';
import {
  CommissionReversal,
  CommissionReversalDocument,
} from './schemas/commission-reversal.schema';
import { generateReversalReference } from './util/commission-id.util';

/**
 * Commission ledger administration (Phase 6). Commission entries are
 * append-only in the sense that matters financially: beneficiary identity,
 * amount, rate and generation are written once at generation time and are
 * never editable. The only mutations are the controlled status transitions
 * PENDING -> APPROVED -> PAID and an audited reversal, each of which is
 * guarded by a conditional update on the current status and recorded as an
 * audit event inside the same transaction.
 *
 * A paid commission is never deleted: reversing it inserts an explicit
 * compensating record and marks the original entry REVERSED with a reason.
 *
 * No wallet or withdrawal functionality exists in this phase: recording a
 * payment only stores the settlement reference against the commission.
 */
@Injectable()
export class CommissionsService {
  private readonly logger = new Logger(CommissionsService.name);

  constructor(
    @InjectModel(Commission.name)
    private readonly commissionModel: Model<CommissionDocument>,
    @InjectModel(CommissionReversal.name)
    private readonly reversalModel: Model<CommissionReversalDocument>,
    private readonly events: CommissionEventsService,
    private readonly audit: AuditService,
    private readonly wallets: WalletsService,
    private readonly payouts: PayoutsService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async list(query: ListCommissionsQueryDto = {}): Promise<CommissionListResponseDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const filter: Record<string, unknown> = {};
    if (query.beneficiary?.trim()) {
      filter.beneficiaryMemberId = query.beneficiary.trim().toUpperCase();
    }
    if (query.sourceInvestor?.trim()) {
      filter.sourceInvestorMemberId = query.sourceInvestor.trim().toUpperCase();
    }
    if (query.investment?.trim()) {
      filter.sourceInvestmentReference = query.investment.trim().toUpperCase();
    }
    if (query.cycleId?.trim()) {
      filter.cycleId = query.cycleId.trim().toUpperCase();
    }
    if (query.generation !== undefined) {
      filter.generation = query.generation;
    }
    if (query.status) {
      filter.status = query.status;
    }
    if (query.currency?.trim()) {
      filter.currency = query.currency.trim().toUpperCase();
    }
    if (query.from || query.to) {
      const createdAt: Record<string, Date> = {};
      if (query.from) createdAt.$gte = new Date(query.from);
      if (query.to) createdAt.$lte = new Date(query.to);
      filter.createdAt = createdAt;
    }

    const [items, total] = await Promise.all([
      this.commissionModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.commissionModel.countDocuments(filter).exec(),
    ]);
    return {
      items: items.map(toCommissionDto),
      total,
      page,
      limit,
      pages: total === 0 ? 0 : Math.ceil(total / limit),
    };
  }

  async getDetail(reference: string): Promise<CommissionDetailResponseDto> {
    const doc = await this.findDocument(reference);
    const events = await this.events.timeline(CommissionEntityType.Commission, doc.reference);
    return toCommissionDetailDto(doc, events);
  }

  private async findDocument(reference: string): Promise<CommissionDocument> {
    const doc = await this.commissionModel
      .findOne({ reference: reference.trim().toUpperCase() })
      .exec();
    if (!doc) {
      throw new AppException('COMMISSION_NOT_FOUND', 'Commission not found', HttpStatus.NOT_FOUND);
    }
    return doc;
  }

  /** PENDING -> APPROVED. Idempotent on an already APPROVED commission. */
  async approveCommission(actor: AuthenticatedMember, reference: string): Promise<CommissionDto> {
    return this.transition(actor, reference, CommissionStatus.Approved, async (doc, session, now) => {
      const result = await this.commissionModel
        .findOneAndUpdate(
          { _id: doc._id, status: CommissionStatus.Pending },
          { $set: { status: CommissionStatus.Approved, approvedBy: actor.memberId, approvedAt: now } },
          { new: true, session },
        )
        .exec();
      if (result) {
        // Credit the member wallet exactly once, inside the same transaction.
        const credit = await this.wallets.creditCommission(
          session,
          {
            reference: result.reference,
            beneficiaryMemberId: result.beneficiaryMemberId,
            beneficiaryRef: result.beneficiaryRef,
            commissionAmountMinor: result.commissionAmountMinor,
            currency: result.currency,
            sourceInvestmentReference: result.sourceInvestmentReference,
            investmentApprovalReference: result.investmentApprovalReference,
            commissionRuleVersion: result.commissionRuleVersion,
            generation: result.generation,
          },
          actor,
          now,
        );
        const metadata: Record<string, string | number | boolean | null> = {
          walletTransactionReference: credit.reference,
        };
        return { doc: result, previousStatus: CommissionStatus.Pending, metadata };
      }
      const current = await this.commissionModel.findById(doc._id).session(session).exec();
      if (current?.status === CommissionStatus.Approved) {
        const empty: Record<string, string | number | boolean | null> = {};
        return { doc: current, previousStatus: null, metadata: empty };
      }
      throw new AppException(
        'INVALID_COMMISSION_TRANSITION',
        `A commission in status ${current?.status ?? 'UNKNOWN'} cannot be approved`,
        HttpStatus.CONFLICT,
      );
    });
  }

  /** APPROVED -> PAID with a mandatory settlement reference. PENDING can never be paid directly. */
  async recordPayment(
    actor: AuthenticatedMember,
    reference: string,
    dto: RecordCommissionPaymentDto,
  ): Promise<CommissionDto> {
    const settlementReference = dto.settlementReference?.trim();
    if (!settlementReference) {
      throw new AppException(
        'SETTLEMENT_REFERENCE_REQUIRED',
        'A settlement reference is required to record a commission payment',
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.transition(
      actor,
      reference,
      CommissionStatus.Paid,
      async (
        doc,
        session,
        now,
      ): Promise<{
        doc: CommissionDocument;
        previousStatus: CommissionStatus | null;
        metadata: Record<string, string | number | boolean | null>;
      }> => {
      if (doc.status === CommissionStatus.Paid) {
        return { doc, previousStatus: null, metadata: {} };
      }
      if (!canTransitionCommission(doc.status, CommissionStatus.Paid)) {
        throw new AppException(
          'INVALID_COMMISSION_TRANSITION',
          `A commission in status ${doc.status} cannot be paid; it must be APPROVED first`,
          HttpStatus.CONFLICT,
        );
      }
        // A commission can only be marked PAID against a recorded payout
        // settlement for the same member and currency. The payout settlement
        // has already moved the cash out of the wallet once, so marking the
        // commission PAID never debits the wallet a second time.
        const payout = await this.payouts.findBySettlementReference(settlementReference, session);
        if (!payout) {
          throw new AppException(
            'PAYOUT_SETTLEMENT_REQUIRED',
            'A commission can only be marked PAID against a recorded payout settlement',
            HttpStatus.CONFLICT,
          );
        }
        if (payout.memberId !== doc.beneficiaryMemberId) {
          throw new AppException(
            'PAYOUT_MEMBER_MISMATCH',
            'The payout settlement belongs to a different member',
            HttpStatus.CONFLICT,
          );
        }
        if (payout.currency !== doc.currency) {
          throw new AppException(
            'PAYOUT_CURRENCY_MISMATCH',
            'The payout settlement currency does not match the commission',
            HttpStatus.CONFLICT,
          );
        }
        const allocated = payout.commissionReferences ?? [];
        if (allocated.length > 0 && !allocated.includes(doc.reference)) {
          throw new AppException(
            'PAYOUT_COMMISSION_MISMATCH',
            'The payout settlement is allocated to different commissions',
            HttpStatus.CONFLICT,
          );
        }
        if (allocated.length === 0 && payout.amountMinor < doc.commissionAmountMinor) {
          throw new AppException(
            'PAYOUT_AMOUNT_TOO_LOW',
            'The payout settlement does not cover the commission amount',
            HttpStatus.CONFLICT,
          );
        }
        if (doc.payoutReference && doc.payoutReference !== payout.reference) {
          throw new AppException(
            'COMMISSION_ALREADY_ALLOCATED',
            `The commission is already allocated to payout ${doc.payoutReference}`,
            HttpStatus.CONFLICT,
          );
        }
        const credited = await this.wallets.hasCommissionCredit(doc.reference, session);
        if (!credited) {
          throw new AppException(
            'COMMISSION_NOT_CREDITED',
            'The commission has no wallet credit and cannot be settled',
            HttpStatus.CONFLICT,
          );
        }
      const result = await this.commissionModel
        .findOneAndUpdate(
          { _id: doc._id, status: CommissionStatus.Approved },
          {
            $set: {
              status: CommissionStatus.Paid,
              paidBy: actor.memberId,
              paidAt: now,
              settlementReference,
                payoutReference: payout.reference,
                payoutAllocatedAt: doc.payoutAllocatedAt ?? payout.settlementDate,
            },
          },
          { new: true, session },
        )
        .exec();
      if (!result) {
        throw new AppException(
          'INVALID_COMMISSION_TRANSITION',
          'The commission could not be marked as paid from its current status',
          HttpStatus.CONFLICT,
        );
      }
        return {
          doc: result,
          previousStatus: CommissionStatus.Approved,
          metadata: {
            settlementReference,
            payoutReference: payout.reference,
          },
        };
      },
    );
  }

  /**
   * Audited reversal with a mandatory reason. PENDING and APPROVED reversals
   * simply close the entry; a PAID reversal additionally writes an explicit
   * compensating record so the original record and the money movement are both
   * preserved.
   */
  async reverseCommission(
    actor: AuthenticatedMember,
    reference: string,
    dto: CancelCommissionDto,
  ): Promise<CommissionDto> {
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new AppException(
        'REVERSAL_REASON_REQUIRED',
        'A reason is required to reverse a commission',
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.transition(actor, reference, CommissionStatus.Reversed, async (doc, session, now) => {
      if (doc.status === CommissionStatus.Reversed) {
        return { doc, previousStatus: null, metadata: {} };
      }
      if (!canTransitionCommission(doc.status, CommissionStatus.Reversed)) {
        throw new AppException(
          'INVALID_COMMISSION_TRANSITION',
          `A commission in status ${doc.status} cannot be reversed`,
          HttpStatus.CONFLICT,
        );
      }

      let compensatingReference: string | null = null;
      let walletReversalReference: string | null = null;
      if (doc.status === CommissionStatus.Paid) {
        const [reversal] = await this.reversalModel.create(
          [
            {
              reference: generateReversalReference(),
              commissionReference: doc.reference,
              commissionRef: doc._id,
              beneficiaryMemberId: doc.beneficiaryMemberId,
              amountMinor: doc.commissionAmountMinor,
              currency: doc.currency,
              previousStatus: doc.status,
              reason,
              reversedBy: actor.memberId,
              reversedAt: now,
              metadata: {
                settlementReference: doc.settlementReference ?? null,
                sourceInvestmentReference: doc.sourceInvestmentReference,
              },
            },
          ],
          { session },
        );
        compensatingReference = reversal.reference;
      } else if (doc.status === CommissionStatus.Approved) {
        // APPROVED commissions were credited to the wallet: reverse that credit
        // with a compensating ledger entry inside the same transaction.
        const reversal = await this.wallets.reverseCommissionCredit(
          session,
          { reference: doc.reference },
          reason,
          actor,
          now,
        );
        walletReversalReference = reversal?.reference ?? null;
      }

      const result = await this.commissionModel
        .findOneAndUpdate(
          {
            _id: doc._id,
            status: {
              $in: [CommissionStatus.Pending, CommissionStatus.Approved, CommissionStatus.Paid],
            },
          },
          {
            $set: {
              status: CommissionStatus.Reversed,
              reversedBy: actor.memberId,
              reversedAt: now,
              reversalReason: reason,
              compensatingReference,
            },
          },
          { new: true, session },
        )
        .exec();
      if (!result) {
        throw new AppException(
          'INVALID_COMMISSION_TRANSITION',
          'The commission could not be reversed from its current status',
          HttpStatus.CONFLICT,
        );
      }
      return {
        doc: result,
        previousStatus: doc.status,
        metadata: {
          ...(compensatingReference ? { compensatingReference } : {}),
          ...(walletReversalReference ? { walletReversalReference } : {}),
          reason,
        },
      };
    });
  }

  private async transition(
    actor: AuthenticatedMember,
    reference: string,
    target: CommissionStatus,
    apply: (
      doc: CommissionDocument,
      session: ClientSession,
      now: Date,
    ) => Promise<{
      doc: CommissionDocument;
      previousStatus: CommissionStatus | null;
      metadata: Record<string, string | number | boolean | null>;
    }>,
  ): Promise<CommissionDto> {
    const session = await this.connection.startSession();
    try {
      let updated: CommissionDocument | null = null;
      let previous: CommissionStatus | null = null;
      let eventMetadata: Record<string, string | number | boolean | null> = {};
      await session.withTransaction(async () => {
        const doc = await this.commissionModel
          .findOne({ reference: reference.trim().toUpperCase() })
          .session(session)
          .exec();
        if (!doc) {
          throw new AppException('COMMISSION_NOT_FOUND', 'Commission not found', HttpStatus.NOT_FOUND);
        }
        const now = new Date();
        const outcome = await apply(doc, session, now);
        updated = outcome.doc;
        previous = outcome.previousStatus;
        eventMetadata = outcome.metadata;
        if (outcome.previousStatus === null) {
          return;
        }
        await this.events.record(
          {
            entityType: CommissionEntityType.Commission,
            entityId: outcome.doc.reference,
            entityRef: outcome.doc._id,
            action:
              target === CommissionStatus.Approved
                ? 'commission.approved'
                : target === CommissionStatus.Paid
                  ? 'commission.paid'
                  : 'commission.reversed',
            actorMemberId: actor.memberId,
            actorRole: actor.role,
            previousStatus: outcome.previousStatus,
            newStatus: target,
            at: now,
            metadata: {
              commissionAmountMinor: outcome.doc.commissionAmountMinor,
              currency: outcome.doc.currency,
              generation: outcome.doc.generation,
              ...outcome.metadata,
            },
          },
          session,
        );
      });
      const result = updated as CommissionDocument | null;
      if (!result) {
        throw new AppException('COMMISSION_NOT_UPDATED', 'The commission was not updated', HttpStatus.SERVICE_UNAVAILABLE);
      }
      if (previous !== null) {
	const persistedEventType =
	target === CommissionStatus.Approved
	? 'commission.approved'
	: target === CommissionStatus.Paid
	? 'commission.paid'
	: 'commission.reversed';
        this.audit.record({
          action:
            target === CommissionStatus.Approved
              ? 'commission.approved'
              : target === CommissionStatus.Paid
                ? 'commission.paid'
                : 'commission.reversed',
          outcome: 'success',
          actorMemberId: actor.memberId,
          actorRole: actor.role,
          metadata: {
            commissionReference: result.reference,
            previousStatus: previous,
            status: target,
            ...eventMetadata,
          },
        });
	await this.audit.recordFinancial({
	module: 'commissions',
	entityType: 'COMMISSION',
	entityReference: result.reference,
	eventType: persistedEventType,
	outcome: 'success',
	actorMemberId: actor.memberId,
	actorRole: actor.role,
	previousState: { status: previous },
	newState: { status: target },
	relatedReferences: [result.beneficiaryMemberId],
	metadata: {
	commissionAmountMinor: result.commissionAmountMinor,
	currency: result.currency,
	generation: result.generation,
	...eventMetadata,
	},
	});
      }
      return toCommissionDto(result);
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }
      this.logger.error(`Commission transition failed for ${reference}: ${(error as Error).message}`);
      throw new AppException(
        'COMMISSION_NOT_UPDATED',
        'The commission status could not be updated; no change was kept',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    } finally {
      await session.endSession();
    }
  }
}