import { forwardRef, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { createHmac } from 'node:crypto';
import { Model, Types } from 'mongoose';
import type { ClientSession, Connection } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { BLOCKED_ACCOUNT_STATUSES } from '../common/enums/account-status.enum';
import { AppException } from '../common/exceptions/app.exception';
import { MemberDocument } from '../members/schemas/member.schema';
import { MembersService } from '../members/members.service';
import { MembershipPaymentStatus } from '../payments/enums/membership-payment-status.enum';
import { PaymentStatus } from '../payments/enums/payment-status.enum';
import { PaymentType } from '../payments/enums/payment-type.enum';
import { PaymentConfigService } from '../payments/payment-config.service';
import { PaymentsService } from '../payments/payments.service';
import { toPaymentResponse } from '../payments/payment.mapper';
import { PaymentDocument } from '../payments/schemas/payment.schema';
import type {
  AdminInvestmentListQueryDto,
  InitiateInvestmentDto,
  InvestmentListQueryDto,
} from './dto/investment-query.dto';
import type {
  InvestmentAdminListResponseDto,
  InvestmentDetailResponseDto,
  InvestmentInitiationResponseDto,
  InvestmentListResponseDto,
} from './dto/investment-response.dto';
import { InvestmentStatus } from './enums/investment-status.enum';
import { InvestmentEventsService } from './investment-events.service';
import { InvestmentPackagesService } from './investment-packages.service';
import {
  toInvestmentAdminResponse,
  toInvestmentEventDto,
  toInvestmentResponse,
} from './investments.mapper';
import { InvestmentEntityType } from './schemas/investment-event.schema';
import { Investment, InvestmentDocument } from './schemas/investment.schema';
import { generateInvestmentReference } from './util/investment-reference.util';

const MAX_REFERENCE_ATTEMPTS = 5;

/**
 * Existing membership eligibility rule carried into Phase 5: only members
 * whose registration fee is verified as PAID may hold investments. Suspended
 * and deactivated accounts are excluded by `BLOCKED_ACCOUNT_STATUSES`.
 */
const INVESTMENT_ELIGIBLE_MEMBERSHIP_STATUSES: MembershipPaymentStatus[] = [MembershipPaymentStatus.Paid];

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error as { code?: unknown }).code === 11000;

const duplicateKeyPattern = (error: unknown): Record<string, unknown> => {
  if (typeof error === 'object' && error !== null && 'keyPattern' in error) {
    return ((error as { keyPattern?: Record<string, unknown> }).keyPattern ?? {}) as Record<string, unknown>;
  }
  return {};
};

/**
 * Investment records. An investment is created PENDING_PAYMENT together with
 * an investment payment of the package amount; it becomes ACTIVE only through
 * `PaymentVerificationService` settlement (trusted provider evidence) inside
 * the same MongoDB transaction that marks the payment SUCCEEDED.
 *
 * Nothing here accepts a client-supplied amount, currency or status.
 */
@Injectable()
export class InvestmentsService {
  private readonly logger = new Logger(InvestmentsService.name);

  constructor(
    @InjectModel(Investment.name) private readonly investmentModel: Model<InvestmentDocument>,
    @Inject(forwardRef(() => PaymentsService)) private readonly payments: PaymentsService,
    private readonly members: MembersService,
    private readonly packages: InvestmentPackagesService,
    private readonly events: InvestmentEventsService,
    private readonly paymentConfig: PaymentConfigService,
    private readonly configService: ConfigService,
    private readonly audit: AuditService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  // ---- Initiation ---------------------------------------------------------

  /**
   * Creates a PENDING_PAYMENT investment record plus the matching investment
   * payment. The amount and currency come from the stored package, never from
   * the request. Initiation never activates an investment.
   */
  async initiateInvestment(
    actor: AuthenticatedMember,
    dto: InitiateInvestmentDto,
  ): Promise<InvestmentInitiationResponseDto> {
    const member = await this.members.findById(actor.id);
    if (!member) {
      throw new AppException('MEMBER_NOT_FOUND', 'Member not found', HttpStatus.NOT_FOUND);
    }
    if (BLOCKED_ACCOUNT_STATUSES.includes(member.status)) {
      throw new AppException(
        'MEMBER_NOT_ELIGIBLE',
        'Investments cannot be initiated for a suspended or deactivated account',
        HttpStatus.FORBIDDEN,
      );
    }
    if (!INVESTMENT_ELIGIBLE_MEMBERSHIP_STATUSES.includes(member.membershipPaymentStatus)) {
      throw new AppException(
        'MEMBER_NOT_ELIGIBLE',
        'The membership registration fee must be paid before an investment can be initiated',
        HttpStatus.FORBIDDEN,
      );
    }

    const pkg = await this.packages.findActiveDocument(dto.packageId);
    const idempotencyKeyHash = dto.idempotencyKey ? this.hashIdempotencyKey(member, dto.idempotencyKey) : null;

    if (idempotencyKeyHash) {
      const replay = await this.findIdempotentReplay(member, idempotencyKeyHash);
      if (replay) {
        return this.toInitiationResponse(replay.investment, replay.payment);
      }
    }

    const now = new Date();
    for (let attempt = 1; attempt <= MAX_REFERENCE_ATTEMPTS; attempt += 1) {
      const reference = generateInvestmentReference();
      const session = await this.connection.startSession();
      try {
        let created: { investment: InvestmentDocument; payment: PaymentDocument } | null = null;
        await session.withTransaction(async () => {
          const payment = await this.payments.initiateInvestmentPayment(
            member,
            {
              investmentReference: reference,
              packageId: pkg.packageId,
              packageVersion: pkg.version,
              amountMinor: pkg.amountMinor,
              currency: pkg.currency,
              description: `RICHKRIS investment package ${pkg.packageId}`,
              idempotencyKeyHash,
            },
            session,
          );

          const [investment] = await this.investmentModel.create(
            [
              {
                reference,
                memberRef: member._id,
                memberPublicId: member.memberId,
                packageRef: pkg._id,
                packageId: pkg.packageId,
                packageVersion: pkg.version,
                packageName: pkg.name,
                amountMinor: pkg.amountMinor,
                currency: pkg.currency,
                status: InvestmentStatus.PendingPayment,
                paymentReference: payment.reference,
                paymentRef: payment._id,
                initiatedAt: now,
                lastStatusAt: now,
                activatedAt: null,
                failedAt: null,
                cancelledAt: null,
                failureReasonCode: null,
                metadata: { paymentType: PaymentType.Investment },
              },
            ],
            { session },
          );

          await this.events.record(
            {
              entityType: InvestmentEntityType.Investment,
              entityId: reference,
              entityRef: investment._id,
              action: 'investment.created',
              actorMemberId: member.memberId,
              actorRole: member.role,
              previousStatus: null,
              newStatus: InvestmentStatus.PendingPayment,
              at: now,
              metadata: {
                packageId: pkg.packageId,
                packageVersion: pkg.version,
                amountMinor: pkg.amountMinor,
                currency: pkg.currency,
                paymentReference: payment.reference,
              },
            },
            session,
          );
          created = { investment, payment };
        });

        if (!created) {
          throw new AppException(
            'INVESTMENT_NOT_RECORDED',
            'The investment could not be recorded',
            HttpStatus.SERVICE_UNAVAILABLE,
          );
        }
        const { investment, payment } = created as { investment: InvestmentDocument; payment: PaymentDocument };

        this.audit.record({
          action: 'investment.initiated',
          outcome: 'success',
          actorMemberId: member.memberId,
          actorRole: member.role,
          metadata: {
            investmentReference: investment.reference,
            packageId: pkg.packageId,
            amountMinor: pkg.amountMinor,
            currency: pkg.currency,
            paymentReference: payment.reference,
          },
        });
        return this.toInitiationResponse(investment, payment);
      } catch (error) {
        if (error instanceof AppException) {
          throw error;
        }
        if (isDuplicateKeyError(error)) {
          const pattern = duplicateKeyPattern(error);
          if (pattern.reference !== undefined && pattern.paymentRef === undefined) {
            continue;
          }
          if (pattern.idempotencyKeyHash !== undefined) {
            throw new AppException(
              'PAYMENT_CONFLICT',
              'A payment already exists for this idempotency key',
              HttpStatus.CONFLICT,
            );
          }
          throw new AppException(
            'INVESTMENT_CONFLICT',
            'The investment could not be recorded uniquely',
            HttpStatus.CONFLICT,
          );
        }
        this.logger.error(
          `Investment initiation transaction failed for member ${member.memberId}: ${(error as Error).message}`,
        );
        this.audit.record({
          action: 'investment.initiation_failed',
          outcome: 'failure',
          actorMemberId: member.memberId,
          actorRole: member.role,
          metadata: { packageId: pkg.packageId, reason: (error as Error).name },
        });
        throw new AppException(
          'INVESTMENT_NOT_RECORDED',
          'The investment could not be recorded; no investment or payment record was kept',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      } finally {
        await session.endSession();
      }
    }
    throw new AppException('CONFLICT', 'Unable to allocate a unique investment reference', HttpStatus.CONFLICT);
  }

  private async findIdempotentReplay(
    member: MemberDocument,
    idempotencyKeyHash: string,
  ): Promise<{ investment: InvestmentDocument; payment: PaymentDocument } | null> {
    const payment = await this.payments.findInvestmentPaymentByIdempotencyKey(member, idempotencyKeyHash);
    if (!payment) {
      return null;
    }
    const investment = await this.investmentModel.findOne({ paymentRef: payment._id }).exec();
    if (!investment) {
      throw new AppException(
        'INVESTMENT_CONFLICT',
        'A payment exists for this idempotency key without an investment record',
        HttpStatus.CONFLICT,
      );
    }
    return { investment, payment };
  }

  private async toInitiationResponse(
    investment: InvestmentDocument,
    payment: PaymentDocument,
  ): Promise<InvestmentInitiationResponseDto> {
    const view = toPaymentResponse(payment);
    return {
      investment: toInvestmentResponse(investment),
      payment: {
        reference: view.reference,
        amountMinor: view.amountMinor,
        currency: view.currency,
        status: view.status,
        provider: view.provider,
        checkoutUrl: view.checkoutUrl,
      },
      providerConfigured: this.paymentConfig.providerConfigured(),
      checkoutUrl: view.checkoutUrl,
      message: this.paymentConfig.providerConfigured()
        ? 'Complete the payment through the configured provider. The investment activates only after trusted verification.'
        : 'No payment provider is configured; the investment remains PENDING_PAYMENT until a trusted payment verification succeeds.',
    };
  }

  /** Hash of the idempotency key, scoped to the member so keys cannot be replayed across accounts. */
  private hashIdempotencyKey(member: MemberDocument, key: string): string {
    const pepper = this.configService.getOrThrow<string>('auth.tokenPepper');
    return createHmac('sha256', pepper)
      .update(`payment:${String(member._id)}:${key.trim()}`)
      .digest('hex');
  }

  // ---- Settlement hooks (called by payment verification only) -------------

  /**
   * Activates the investment linked to a verified payment inside the payment
   * settlement transaction. Idempotent: an already ACTIVE investment is a
   * no-op; any other status is refused so a FAILED/CANCELLED investment can
   * never be activated.
   */
  async activateFromVerifiedPayment(
    payment: PaymentDocument,
    now: Date,
    session: ClientSession,
  ): Promise<boolean> {
    const investment = await this.investmentModel.findOne({ paymentRef: payment._id }).session(session).exec();
    if (!investment) {
      throw new AppException(
        'INVESTMENT_MISSING_FOR_PAYMENT',
        'No investment record is linked to this payment',
        HttpStatus.CONFLICT,
      );
    }

    const result = await this.investmentModel
      .updateOne(
        { _id: investment._id, status: InvestmentStatus.PendingPayment },
        {
          $set: {
            status: InvestmentStatus.Active,
            activatedAt: now,
            lastStatusAt: now,
            failureReasonCode: null,
          },
        },
        { session },
      )
      .exec();
    if (result.modifiedCount === 0) {
      const current = await this.investmentModel.findById(investment._id).session(session).exec();
      if (current?.status === InvestmentStatus.Active) {
        return false;
      }
      throw new AppException(
        'INVESTMENT_NOT_ACTIVATABLE',
        `An investment in status ${current?.status ?? 'UNKNOWN'} cannot be activated`,
        HttpStatus.CONFLICT,
      );
    }

    await this.events.record(
      {
        entityType: InvestmentEntityType.Investment,
        entityId: investment.reference,
        entityRef: investment._id,
        action: 'investment.activated',
        actorMemberId: payment.memberPublicId,
        previousStatus: InvestmentStatus.PendingPayment,
        newStatus: InvestmentStatus.Active,
        at: now,
        metadata: {
          paymentReference: payment.reference,
          amountMinor: investment.amountMinor,
          currency: investment.currency,
        },
      },
      session,
    );
    this.audit.record({
      action: 'investment.activated',
      outcome: 'success',
      actorMemberId: payment.memberPublicId,
      metadata: {
        investmentReference: investment.reference,
        paymentReference: payment.reference,
        packageId: investment.packageId,
        amountMinor: investment.amountMinor,
        currency: investment.currency,
      },
    });
    return true;
  }

  /**
   * Mirrors a terminal non-success payment outcome (FAILED / CANCELLED) onto
   * the linked PENDING_PAYMENT investment. Never touches an ACTIVE investment.
   */
  async failFromPayment(
    payment: PaymentDocument,
    target: PaymentStatus,
    source: string,
  ): Promise<boolean> {
    const investmentStatus =
      target === PaymentStatus.Failed ? InvestmentStatus.Failed : InvestmentStatus.Cancelled;
    const investment = await this.investmentModel.findOne({ paymentRef: payment._id }).exec();
    if (!investment) {
      return false;
    }

    const now = new Date();
    const update: Record<string, unknown> = {
      status: investmentStatus,
      lastStatusAt: now,
      failureReasonCode: target === PaymentStatus.Failed ? 'PAYMENT_FAILED' : 'PAYMENT_CANCELLED',
    };
    if (investmentStatus === InvestmentStatus.Failed) {
      update.failedAt = now;
    } else {
      update.cancelledAt = now;
    }

    const result = await this.investmentModel
      .updateOne({ _id: investment._id, status: InvestmentStatus.PendingPayment }, { $set: update })
      .exec();
    if (result.modifiedCount === 0) {
      return false;
    }

    await this.events.record({
      entityType: InvestmentEntityType.Investment,
      entityId: investment.reference,
      entityRef: investment._id,
      action: investmentStatus === InvestmentStatus.Failed ? 'investment.failed' : 'investment.cancelled',
      actorMemberId: payment.memberPublicId,
      previousStatus: InvestmentStatus.PendingPayment,
      newStatus: investmentStatus,
      at: now,
      metadata: { paymentReference: payment.reference, source },
    });
    this.audit.record({
      action: investmentStatus === InvestmentStatus.Failed ? 'investment.failed' : 'investment.cancelled',
      outcome: 'success',
      actorMemberId: payment.memberPublicId,
      metadata: { investmentReference: investment.reference, paymentReference: payment.reference, source },
    });
    return true;
  }

  // ---- Member-facing reads -------------------------------------------------

  async listOwnInvestments(
    actor: AuthenticatedMember,
    query: InvestmentListQueryDto,
  ): Promise<InvestmentListResponseDto> {
    return this.listInvestments({ memberRef: new Types.ObjectId(actor.id) }, query);
  }

  async getOwnInvestment(actor: AuthenticatedMember, reference: string): Promise<InvestmentDetailResponseDto> {
    const doc = await this.investmentModel.findOne({ reference: reference.trim().toUpperCase() }).exec();
    // Members only ever see their own records; other references are a 404.
    if (!doc || String(doc.memberRef) !== actor.id) {
      throw new AppException('INVESTMENT_NOT_FOUND', 'Investment not found', HttpStatus.NOT_FOUND);
    }
    const events = await this.events.timeline(InvestmentEntityType.Investment, doc.reference);
    return { ...toInvestmentAdminResponse(doc), events: events.map(toInvestmentEventDto) };
  }

  // ---- Administrative reads ------------------------------------------------

  async adminListInvestments(query: AdminInvestmentListQueryDto): Promise<InvestmentAdminListResponseDto> {
    const filter: Record<string, unknown> = {};
    if (query.status) filter.status = query.status;
    if (query.currency?.trim()) filter.currency = query.currency.trim().toUpperCase();
    if (query.memberId?.trim()) filter.memberPublicId = query.memberId.trim().toUpperCase();
    if (query.packageId?.trim()) filter.packageId = query.packageId.trim().toUpperCase();
    if (query.from || query.to) {
      const createdAt: Record<string, Date> = {};
      if (query.from) createdAt.$gte = new Date(query.from);
      if (query.to) createdAt.$lte = new Date(query.to);
      filter.createdAt = createdAt;
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [items, total] = await Promise.all([
      this.investmentModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.investmentModel.countDocuments(filter).exec(),
    ]);
    return {
      items: items.map(toInvestmentAdminResponse),
      total,
      page,
      limit,
      pages: total === 0 ? 0 : Math.ceil(total / limit),
    };
  }

  async adminGetInvestment(reference: string): Promise<InvestmentDetailResponseDto> {
    const doc = await this.investmentModel.findOne({ reference: reference.trim().toUpperCase() }).exec();
    if (!doc) {
      throw new AppException('INVESTMENT_NOT_FOUND', 'Investment not found', HttpStatus.NOT_FOUND);
    }
    const events = await this.events.timeline(InvestmentEntityType.Investment, doc.reference);
    return { ...toInvestmentAdminResponse(doc), events: events.map(toInvestmentEventDto) };
  }

  private async listInvestments(
    filter: Record<string, unknown>,
    query: InvestmentListQueryDto,
  ): Promise<InvestmentListResponseDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [items, total] = await Promise.all([
      this.investmentModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.investmentModel.countDocuments(filter).exec(),
    ]);
    return {
      items: items.map(toInvestmentResponse),
      total,
      page,
      limit,
      pages: total === 0 ? 0 : Math.ceil(total / limit),
    };
  }
}