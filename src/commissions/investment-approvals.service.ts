import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { ClientSession, Connection } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import { InvestmentStatus } from '../investments/enums/investment-status.enum';
import { Investment, InvestmentDocument } from '../investments/schemas/investment.schema';
import { PaymentStatus } from '../payments/enums/payment-status.enum';
import { Payment, PaymentDocument } from '../payments/schemas/payment.schema';
import { CommissionCalculationService } from './commission-calculation.service';
import { CommissionEventsService } from './commission-events.service';
import { CommissionRulesService } from './commission-rules.service';
import type { ApproveInvestmentDto, EligibleInvestmentsQueryDto } from './dto/cycle.dto';
import type {
  CommissionGenerationSummaryDto,
  EligibleInvestmentDto,
  EligibleInvestmentListResponseDto,
  InvestmentApprovalDto,
  InvestmentApprovalListResponseDto,
} from './dto/cycle-response.dto';
import { toApprovalDto, toCommissionDto } from './commissions.mapper';
import { CommissionStatus } from './enums/commission-status.enum';
import { isCycleApprovalEligible } from './enums/investment-cycle-status.enum';
import { Commission, CommissionDocument } from './schemas/commission.schema';
import { CommissionEntityType } from './schemas/commission-event.schema';
import {
  InvestmentApproval,
  InvestmentApprovalDocument,
  InvestmentApprovalStatus,
} from './schemas/investment-approval.schema';
import { InvestmentCyclesService } from './investment-cycles.service';
import { commissionGenerationKey, generateApprovalReference } from './util/commission-id.util';
import { generateCommissionReference } from './util/commission-reference.util';

const MAX_REFERENCE_ATTEMPTS = 5;

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error as { code?: unknown }).code === 11000;

/**
 * Investment cycle approval + automatic commission generation (Phase 6).
 *
 * The approval record, every commission ledger entry, the rule-usage marker
 * and the audit events are written in a SINGLE MongoDB transaction. If
 * commission generation fails the approval is rolled back with it, so an
 * investment can never be approved without its commission-generation result.
 *
 * Payment verification (Phase 4/5) never calls into this service: approval is
 * an explicit administrative act and commission generation happens only here.
 */
@Injectable()
export class InvestmentApprovalsService {
  private readonly logger = new Logger(InvestmentApprovalsService.name);

  constructor(
    @InjectModel(InvestmentApproval.name)
    private readonly approvalModel: Model<InvestmentApprovalDocument>,
    @InjectModel(Commission.name)
    private readonly commissionModel: Model<CommissionDocument>,
    @InjectModel(Investment.name)
    private readonly investmentModel: Model<InvestmentDocument>,
    @InjectModel(Payment.name)
    private readonly paymentModel: Model<PaymentDocument>,
    private readonly cycles: InvestmentCyclesService,
    private readonly rules: CommissionRulesService,
    private readonly calculation: CommissionCalculationService,
    private readonly events: CommissionEventsService,
    private readonly audit: AuditService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  /**
   * Approves an investment for a specific cycle and generates its commissions.
   * Idempotent: approving the same investment for the same cycle again returns
   * the original approval and never creates additional commissions.
   */
  async approveInvestment(
    actor: AuthenticatedMember,
    investmentReference: string,
    dto: ApproveInvestmentDto,
  ): Promise<InvestmentApprovalDto> {
    const reference = investmentReference.trim().toUpperCase();
    const cycleId = dto.cycleId.trim().toUpperCase();

    const investment = await this.investmentModel.findOne({ reference }).exec();
    if (!investment) {
      throw new AppException('INVESTMENT_NOT_FOUND', 'Investment not found', HttpStatus.NOT_FOUND);
    }
    if (String(investment.memberRef) === actor.id) {
      throw new AppException(
        'SELF_APPROVAL_FORBIDDEN',
        'An administrator cannot approve their own investment',
        HttpStatus.FORBIDDEN,
      );
    }
    const cycle = await this.cycles.findDocument(cycleId);

    const replay = await this.approvalModel
      .findOne({ investmentRef: investment._id, cycleRef: cycle._id })
      .exec();
    if (replay) {
      return toApprovalDto(replay);
    }

    if (investment.status !== InvestmentStatus.Active) {
      throw new AppException(
        'INVESTMENT_NOT_ELIGIBLE',
        `Only an ACTIVE investment can be approved for a cycle (current status ${investment.status})`,
        HttpStatus.CONFLICT,
      );
    }
    const payment = await this.assertVerifiedPayment(investment);
    if (!payment) {
      throw new AppException(
        'INVESTMENT_PAYMENT_NOT_VERIFIED',
        'The investment payment has not been verified as settled',
        HttpStatus.CONFLICT,
      );
    }

    const now = new Date();
    if (!isCycleApprovalEligible(cycle.status, cycle.startsAt, cycle.endsAt, now)) {
      throw new AppException(
        'CYCLE_NOT_ELIGIBLE',
        `The investment cycle ${cycle.cycleId} is not open for approval`,
        HttpStatus.CONFLICT,
      );
    }

    for (let attempt = 1; attempt <= MAX_REFERENCE_ATTEMPTS; attempt += 1) {
      const session = await this.connection.startSession();
      try {
        const approval = await this.runApprovalTransaction(
          actor,
          investment,
          cycleId,
          payment,
        session,
      new Date(),
      reference,
      );
      const created = approval;
      return toApprovalDto(created);
      } catch (error) {
        if (error instanceof AppException) {
          throw error;
        }
        if (isDuplicateKeyError(error)) {
          const existing = await this.approvalModel
            .findOne({ investmentRef: investment._id, cycleRef: cycle._id })
            .exec();
          if (existing) {
            return toApprovalDto(existing);
          }
          continue;
        }
        this.logger.error(
          `Approval transaction failed for investment ${reference}: ${(error as Error).message}`,
        );
        throw new AppException(
          'INVESTMENT_NOT_APPROVED',
          'The investment could not be approved; no approval or commission record was kept',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      } finally {
        await session.endSession();
      }
    }
    throw new AppException('CONFLICT', 'Unable to allocate a unique approval reference', HttpStatus.CONFLICT);
  }

  private async runApprovalTransaction(
    actor: AuthenticatedMember,
    investment: InvestmentDocument,
    cycleId: string,
    payment: PaymentDocument,
    session: ClientSession,
    now: Date,
    investmentReference: string,
  ): Promise<InvestmentApprovalDocument> {
    let approval: InvestmentApprovalDocument | null = null;
    await session.withTransaction(async () => {
      const cycle = await this.cycles.findDocument(cycleId, session);
      if (!isCycleApprovalEligible(cycle.status, cycle.startsAt, cycle.endsAt, now)) {
        throw new AppException(
          'CYCLE_NOT_ELIGIBLE',
          `The investment cycle ${cycle.cycleId} is not open for approval`,
          HttpStatus.CONFLICT,
        );
      }

      const existing = await this.approvalModel
        .findOne({ investmentRef: investment._id, cycleRef: cycle._id })
        .session(session)
        .exec();
      if (existing) {
        approval = existing;
        return;
      }

      const rule = await this.rules.resolveActiveRule(investment.currency, now, session);
      if (!rule) {
        throw new AppException(
          'COMMISSION_RULE_NOT_CONFIGURED',
          `No active commission rule version applies to currency ${investment.currency}`,
          HttpStatus.CONFLICT,
        );
      }

      const calculation = await this.calculation.calculate({
        investorRef: investment.memberRef,
        amountMinor: investment.amountMinor,
        currency: investment.currency,
        rule,
        session,
      });

      const generationKey = commissionGenerationKey(investmentReference, rule.versionId);
      const [createdApproval] = await this.approvalModel.create(
        [
          {
            approvalReference: generateApprovalReference(),
            investmentReference: investment.reference,
            investmentRef: investment._id,
            cycleId: cycle.cycleId,
            cycleRef: cycle._id,
            status: InvestmentApprovalStatus.Approved,
            investorMemberId: investment.memberPublicId,
            amountMinor: investment.amountMinor,
            currency: investment.currency,
            packageId: investment.packageId,
            packageVersion: investment.packageVersion,
            commissionRuleVersion: rule.versionId,
            maxAggregateBps: rule.maxAggregateBps,
            aggregateCapMinor: calculation.aggregateCapMinor,
            commissionGenerationReference: generationKey,
            approvedBy: actor.memberId,
            approvedAt: now,
            generationsTraversed: calculation.generationsTraversed,
            eligibleBeneficiaries: calculation.entries.length,
            aggregateCommissionMinor: calculation.aggregateCommissionMinor,
            remainingCapMinor: calculation.remainingCapMinor,
            skippedGenerations: calculation.skipped.map((skip) => ({
              generation: skip.generation,
              reason: skip.reason,
              sponsorPublicId: skip.sponsorMemberId,
            })),
          },
        ],
        { session },
      );
      approval = createdApproval;

      if (calculation.entries.length > 0) {
        const ruleSnapshot = {
          maxGeneration: rule.maxGeneration,
          maxAggregateBps: rule.maxAggregateBps,
          rates: [...(rule.rates ?? [])]
            .sort((a, b) => a.generation - b.generation)
            .map((rate) => ({ generation: rate.generation, rateBps: rate.rateBps })),
        };
        await this.commissionModel.create(
          calculation.entries.map((entry) => ({
            reference: generateCommissionReference(),
            sourceInvestmentReference: investment.reference,
            sourceInvestmentRef: investment._id,
            investmentApprovalReference: createdApproval.approvalReference,
            investmentApprovalRef: createdApproval._id,
            cycleId: cycle.cycleId,
            beneficiaryMemberId: entry.beneficiaryMemberId,
            beneficiaryRef: entry.beneficiaryRef,
            sourceInvestorMemberId: investment.memberPublicId,
            generation: entry.generation,
            originalAmountMinor: investment.amountMinor,
            commissionRateBps: entry.rateBps,
            commissionAmountMinor: entry.commissionAmountMinor,
            currency: investment.currency,
            commissionRuleVersion: rule.versionId,
            ruleSnapshot,
            status: CommissionStatus.Pending,
            idempotencyKey: `${generationKey}#g${entry.generation}`.toUpperCase(),
            approvedBy: null,
            approvedAt: null,
            paidBy: null,
            paidAt: null,
            settlementReference: null,
            reversedBy: null,
            reversedAt: null,
            reversalReason: null,
            compensatingReference: null,
          })),
      { session, ordered: true },
        );
        await this.rules.markUsed(rule.versionId, now, session);
      }

      await this.events.record(
        {
          entityType: CommissionEntityType.Approval,
          entityId: createdApproval.approvalReference,
          entityRef: createdApproval._id,
          action: 'investment.approved_for_cycle',
          actorMemberId: actor.memberId,
          actorRole: actor.role,
          previousStatus: null,
          newStatus: InvestmentApprovalStatus.Approved,
          at: now,
          metadata: {
            investmentReference: investment.reference,
            cycleId: cycle.cycleId,
            paymentReference: payment.reference,
            commissionRuleVersion: rule.versionId,
            commissions: calculation.entries.length,
            aggregateCommissionMinor: calculation.aggregateCommissionMinor,
          },
        },
        session,
      );
    });

    const result = approval as InvestmentApprovalDocument | null;
    if (!result) {
      throw new AppException('INVESTMENT_NOT_APPROVED', 'The approval was not recorded', HttpStatus.SERVICE_UNAVAILABLE);
    }
    return result;
  }

  /**
   * A verified payment is a SUCCEEDED (or settled) investment payment linked to
   * the investment. The investment only becomes ACTIVE through that settlement,
   * so this is a defence-in-depth check on the payment record itself.
   */
  private async assertVerifiedPayment(investment: InvestmentDocument): Promise<PaymentDocument | null> {
    if (!investment.paymentRef) {
      return null;
    }
    const payment = await this.paymentModel.findById(investment.paymentRef).exec();
    if (!payment) {
      return null;
    }
    if (payment.status !== PaymentStatus.Succeeded) {
      return null;
    }
    return payment;
  }

  // ---- Administrative reads ------------------------------------------------

  /** ACTIVE investments that can be approved for the given cycle. */
  async listEligibleInvestments(
    query: EligibleInvestmentsQueryDto,
  ): Promise<EligibleInvestmentListResponseDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const filter: Record<string, unknown> = { status: InvestmentStatus.Active };
    if (query.currency?.trim()) {
      filter.currency = query.currency.trim().toUpperCase();
    }
    if (query.memberId?.trim()) {
      filter.memberPublicId = query.memberId.trim().toUpperCase();
    }

    let approvedInvestmentIds = new Set<string>();
    if (query.cycleId?.trim()) {
      const cycle = await this.cycles.findDocument(query.cycleId);
      const approvals = await this.approvalModel
        .find({ cycleRef: cycle._id })
        .select({ investmentRef: 1 })
        .exec();
      approvedInvestmentIds = new Set(approvals.map((doc) => String(doc.investmentRef)));
    }

    const [items, total] = await Promise.all([
      this.investmentModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.investmentModel.countDocuments(filter).exec(),
    ]);

    const eligible: EligibleInvestmentDto[] = items.map((doc) => ({
      reference: doc.reference,
      memberId: doc.memberPublicId,
      packageId: doc.packageId,
      amountMinor: doc.amountMinor,
      currency: doc.currency,
      status: doc.status,
      activatedAt: doc.activatedAt ? doc.activatedAt.toISOString() : null,
      approved: approvedInvestmentIds.has(String(doc._id)),
    }));

    return {
      items: eligible,
      total,
      page,
      limit,
      pages: total === 0 ? 0 : Math.ceil(total / limit),
    };
  }

  /** Every cycle approval recorded for an investment, oldest first. */
  async getApprovalHistory(investmentReference: string): Promise<InvestmentApprovalListResponseDto> {
    const reference = investmentReference.trim().toUpperCase();
    const investment = await this.investmentModel.findOne({ reference }).exec();
    if (!investment) {
      throw new AppException('INVESTMENT_NOT_FOUND', 'Investment not found', HttpStatus.NOT_FOUND);
    }
    const items = await this.approvalModel
      .find({ investmentRef: investment._id })
      .sort({ approvedAt: 1 })
      .exec();
    return { items: items.map(toApprovalDto), total: items.length };
  }

  /**
   * Commission-generation summary for an approval: original amount, currency,
   * rule version, generations traversed, beneficiaries, skipped generations,
   * individual commission amounts, aggregate amount and remaining cap.
   */
  async getGenerationSummary(approvalReference: string): Promise<CommissionGenerationSummaryDto> {
    const approval = await this.approvalModel
      .findOne({ approvalReference: approvalReference.trim().toUpperCase() })
      .exec();
    if (!approval) {
      throw new AppException('APPROVAL_NOT_FOUND', 'Investment approval not found', HttpStatus.NOT_FOUND);
    }
    const commissions = await this.commissionModel
      .find({ investmentApprovalRef: approval._id })
      .sort({ generation: 1 })
      .exec();

    return {
      approval: toApprovalDto(approval),
      originalAmountMinor: approval.amountMinor,
      currency: approval.currency,
      commissionRuleVersion: approval.commissionRuleVersion,
      maxAggregateBps: approval.maxAggregateBps,
      aggregateCapMinor: approval.aggregateCapMinor,
      aggregateCommissionMinor: approval.aggregateCommissionMinor,
      remainingCapMinor: approval.remainingCapMinor,
      commissions: commissions.map(toCommissionDto),
      skippedGenerations: (approval.skippedGenerations ?? []).map((skip) => ({
        generation: skip.generation,
        reason: skip.reason,
        sponsorMemberId: skip.sponsorPublicId ?? null,
      })),
    };
  }

  /** Commission entries generated for one approval, ordered by generation. */
  async listCommissionsForApproval(approvalReference: string): Promise<CommissionDocument[]> {
    const approval = await this.approvalModel
      .findOne({ approvalReference: approvalReference.trim().toUpperCase() })
      .exec();
    if (!approval) {
      return [];
    }
    return this.commissionModel.find({ investmentApprovalRef: approval._id }).sort({ generation: 1 }).exec();
  }
}