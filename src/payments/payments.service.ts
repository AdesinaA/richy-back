import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { createHmac } from 'node:crypto';
import { Model, Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { BLOCKED_ACCOUNT_STATUSES } from '../common/enums/account-status.enum';
import { AppException } from '../common/exceptions/app.exception';
import { Member, MemberDocument } from '../members/schemas/member.schema';
import { MembersService } from '../members/members.service';
import type {
  AdminPaymentListQueryDto,
  InitiateRegistrationPaymentDto,
  PaymentListQueryDto,
} from './dto/payment-query.dto';
import type {
  PaymentResponseDto,
  PaymentDetailResponseDto,
  PaymentInitiationResponseDto,
  PaymentListResponseDto,
} from './dto/payment-response.dto';
import { MembershipPaymentStatus } from './enums/membership-payment-status.enum';
import { PaymentStatus, OPEN_PAYMENT_STATUSES } from './enums/payment-status.enum';
import { PaymentType } from './enums/payment-type.enum';
import type { PaymentProvider } from './interfaces/payment-provider.interface';
import { PAYMENT_PROVIDER } from './interfaces/payment-provider.interface';
import { PaymentConfigService } from './payment-config.service';
import { toPaymentDetail, toPaymentListResponse, toPaymentResponse } from './payment.mapper';
import { Payment, PaymentDocument } from './schemas/payment.schema';
import { PaymentEvent, PaymentEventDocument } from './schemas/payment-event.schema';
import { generatePaymentReference } from './util/payment-reference.util';

const MAX_REFERENCE_ATTEMPTS = 5;

/**
* Server-controlled facts for an investment payment. The amount and currency
* come from the stored investment package, never from the request body.
*/
export interface InvestmentPaymentInput {
investmentReference: string;
packageId: string;
packageVersion: number;
amountMinor: number;
currency: string;
description: string;
idempotencyKeyHash: string | null;
}

/**
 * Pending network choices captured at registration and applied only once the
 * registration payment is verified (never at initiation).
 */
export interface RegistrationIntent {
  sponsorCode?: string;
  preferredSide?: 'LEFT' | 'RIGHT';
}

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
 * Payment lifecycle: server-priced payment initiation and read access to
 * payment records (member-scoped and administrative).
 *
 * Nothing in this service can mark a payment SUCCEEDED: only the verification
 * service may do that, from trusted provider evidence. Initiation never
 * activates a membership.
 */
@Injectable()
export class PaymentsService {
  constructor(
    @InjectModel(Payment.name) private readonly paymentModel: Model<PaymentDocument>,
    @InjectModel(PaymentEvent.name) private readonly eventModel: Model<PaymentEventDocument>,
    @InjectModel(Member.name) private readonly memberModel: Model<MemberDocument>,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly config: PaymentConfigService,
    private readonly configService: ConfigService,
    private readonly members: MembersService,
    private readonly audit: AuditService,
  ) {}

  // ---- Initiation ----------------------------------------------------------

  /**
   * Creates (or reuses) the mandatory registration payment for the
   * authenticated member. The amount and currency are always taken from
   * server configuration; any client-supplied amount is ignored.
   */
  async initiateRegistrationPayment(
    actor: AuthenticatedMember,
    dto: InitiateRegistrationPaymentDto = {},
    registration?: RegistrationIntent,
  ): Promise<PaymentInitiationResponseDto> {
    const member = await this.members.findById(actor.id);
    if (!member) {
      throw new AppException('MEMBER_NOT_FOUND', 'Member not found', HttpStatus.NOT_FOUND);
    }
    if (BLOCKED_ACCOUNT_STATUSES.includes(member.status)) {
      throw new AppException(
        'MEMBER_NOT_ELIGIBLE',
        'Registration payments cannot be initiated for a suspended or deactivated account',
        HttpStatus.FORBIDDEN,
      );
    }
    if (member.membershipPaymentStatus === MembershipPaymentStatus.Paid) {
      return {
        payment: await this.requiredRegistrationPayment(member),
        providerConfigured: this.provider.live,
        checkoutUrl: null,
        message: 'The registration fee has already been paid.',
      };
    }

    const { amountMinor, currency } = this.config.registrationFee();
    const idempotencyKeyHash = dto.idempotencyKey ? this.hashIdempotencyKey(member, dto.idempotencyKey) : null;

    const existing = await this.findReusable(member, amountMinor, currency, idempotencyKeyHash);
    if (existing) {
      return this.toInitiationResponse(existing);
    }

    const payment = await this.createInitiatedPayment(
      member,
      amountMinor,
      currency,
      idempotencyKeyHash,
      registration,
    );
    await this.members.updateMembershipPaymentStatus(
      String(member._id),
      MembershipPaymentStatus.PaymentPending,
    );
    return this.toInitiationResponse(payment);
  }

  /** Reuses an open payment, or an idempotency-key match, when present. */
  private async findReusable(
    member: MemberDocument,
    amountMinor: number,
    currency: string,
    idempotencyKeyHash: string | null,
  ): Promise<PaymentDocument | null> {
    if (idempotencyKeyHash) {
      const match = await this.paymentModel
        .findOne({
          memberRef: member._id,
          paymentType: PaymentType.MembershipRegistration,
          idempotencyKeyHash,
        })
        .exec();
      if (match) {
        if (match.status === PaymentStatus.Succeeded) {
          throw new AppException(
            'PAYMENT_ALREADY_SETTLED',
            'This idempotency key has already been used to settle the payment',
            HttpStatus.CONFLICT,
          );
        }
        return match;
      }
    }
    return this.paymentModel
      .findOne({
        memberRef: member._id,
        paymentType: PaymentType.MembershipRegistration,
        status: { $in: OPEN_PAYMENT_STATUSES },
        amountMinor,
        currency,
      })
      .sort({ createdAt: -1 })
      .exec();
  }

  private async createInitiatedPayment(
    member: MemberDocument,
    amountMinor: number,
    currency: string,
    idempotencyKeyHash: string | null,
    registration?: RegistrationIntent,
  ): Promise<PaymentDocument> {
    const providerName = this.config.providerName();

    for (let attempt = 1; attempt <= MAX_REFERENCE_ATTEMPTS; attempt += 1) {
      const reference = generatePaymentReference();
      try {
        const initiation = await this.provider.initiatePayment({
          paymentReference: reference,
          memberId: member.memberId,
          amountMinor,
          currency,
          paymentType: PaymentType.MembershipRegistration,
          description: 'RICHKRIS membership registration fee',
          ...(this.configService.get<string>('mail.appPublicUrl')
            ? { returnUrl: `${this.configService.get<string>('mail.appPublicUrl')}/membership/payment/${reference}` }
            : {}),
        });

        const [created] = await this.paymentModel.create([
          {
            reference,
            memberRef: member._id,
            memberPublicId: member.memberId,
            paymentType: PaymentType.MembershipRegistration,
            amountMinor,
            currency,
            provider: providerName,
            providerTransactionReference: initiation.providerTransactionReference,
            status: initiation.status,
            idempotencyKeyHash,
            initiatedAt: new Date(),
            lastStatusAt: new Date(),
            confirmedAt: null,
            failedAt: null,
            cancelledAt: null,
            refundedAt: null,
            disputedAt: null,
            refundedAmountMinor: 0,
            failureReasonCode: null,
            metadata: {
              ...(initiation.metadata ?? {}),
              ...(initiation.checkoutUrl ? { checkoutUrl: initiation.checkoutUrl } : {}),
              ...(registration &&
              (registration.sponsorCode !== undefined || registration.preferredSide !== undefined)
                ? {
                    registration: {
                      ...(registration.sponsorCode ? { sponsorCode: registration.sponsorCode } : {}),
                      ...(registration.preferredSide ? { preferredSide: registration.preferredSide } : {}),
                    },
                  }
                : {}),
            },
            verification: null,
          },
        ]);

        this.audit.record({
          action: 'payment.initiated',
          outcome: 'success',
          actorMemberId: member.memberId,
          actorRole: member.role,
          metadata: {
            paymentReference: reference,
            amountMinor,
            currency,
            paymentType: PaymentType.MembershipRegistration,
            provider: providerName,
            providerConfigured: this.provider.live,
          },
        });
	await this.audit.recordFinancial({
	module: 'payments',
	entityType: 'PAYMENT',
	entityReference: reference,
	eventType: 'payment.initiated',
	outcome: 'success',
	actorMemberId: member.memberId,
	actorRole: member.role,
	newState: {
	status: initiation.status,
	amountMinor,
	currency,
	paymentType: PaymentType.MembershipRegistration,
	},
	relatedReferences: [member.memberId],
	metadata: {
	provider: providerName,
	providerConfigured: this.provider.live,
	},
	});
        return created;
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          const pattern = duplicateKeyPattern(error);
          if (pattern.reference !== undefined) {
            continue;
          }
          if (pattern.idempotencyKeyHash !== undefined) {
            throw new AppException(
              'PAYMENT_CONFLICT',
              'A payment already exists for this idempotency key',
              HttpStatus.CONFLICT,
            );
          }
        }
        throw error;
      }
    }
    throw new AppException(
      'CONFLICT',
      'Unable to allocate a unique payment reference',
      HttpStatus.CONFLICT,
    );
  }

  private async toInitiationResponse(payment: PaymentDocument): Promise<PaymentInitiationResponseDto> {
    const view = toPaymentResponse(payment);
    return {
      payment: view,
      providerConfigured: this.provider.live,
      checkoutUrl: view.checkoutUrl,
      message: this.provider.live
        ? 'Complete the payment through the configured provider.'
        : 'No payment provider is configured; the payment remains pending until one is connected.',
    };
  }

  private async requiredRegistrationPayment(member: MemberDocument): Promise<PaymentResponseDto> {
    const payment = await this.paymentModel
      .findOne({
        memberRef: member._id,
        paymentType: PaymentType.MembershipRegistration,
        status: PaymentStatus.Succeeded,
      })
      .sort({ confirmedAt: -1 })
      .exec();
    if (!payment) {
      throw new AppException(
        'PAYMENT_RECORD_MISSING',
        'No settled registration payment was found for this member',
        HttpStatus.CONFLICT,
      );
    }
    return toPaymentResponse(payment);
  }

 // ---- Investment payments (Phase 5) --------------------------------------

 /**
 * Creates a pending payment for an investment package, using the amount and
 * currency supplied by the caller from the stored package. The payment is
 * recorded in the caller's transaction (if any) so the investment row and the
 * payment row are created atomically. No investment is activated here.
 */
 async initiateInvestmentPayment(
 member: MemberDocument,
 input: InvestmentPaymentInput,
 session?: ClientSession,
 ): Promise<PaymentDocument> {
 const providerName = this.config.providerName();

 for (let attempt = 1; attempt <= MAX_REFERENCE_ATTEMPTS; attempt += 1) {
 const reference = generatePaymentReference();
 try {
 const initiation = await this.provider.initiatePayment({
 paymentReference: reference,
 memberId: member.memberId,
 amountMinor: input.amountMinor,
 currency: input.currency,
 paymentType: PaymentType.Investment,
 description: input.description,
 ...(this.configService.get<string>('mail.appPublicUrl')
 ? { returnUrl: `${this.configService.get<string>('mail.appPublicUrl')}/investments/payment/${reference}` }
 : {}),
 });

 const [created] = await this.paymentModel.create(
 [
 {
 reference,
 memberRef: member._id,
 memberPublicId: member.memberId,
 paymentType: PaymentType.Investment,
 amountMinor: input.amountMinor,
 currency: input.currency,
 provider: providerName,
 providerTransactionReference: initiation.providerTransactionReference,
 status: initiation.status,
 idempotencyKeyHash: input.idempotencyKeyHash,
 initiatedAt: new Date(),
 lastStatusAt: new Date(),
 confirmedAt: null,
 failedAt: null,
 cancelledAt: null,
 refundedAt: null,
 disputedAt: null,
 refundedAmountMinor: 0,
 failureReasonCode: null,
 metadata: {
 ...(initiation.metadata ?? {}),
 ...(initiation.checkoutUrl ? { checkoutUrl: initiation.checkoutUrl } : {}),
 investment: {
 investmentReference: input.investmentReference,
 packageId: input.packageId,
 packageVersion: input.packageVersion,
 amountMinor: input.amountMinor,
 currency: input.currency,
 },
 },
 verification: null,
 },
 ],
 session ? { session } : {},
 );

 this.audit.record({
 action: 'payment.initiated',
 outcome: 'success',
 actorMemberId: member.memberId,
 actorRole: member.role,
 metadata: {
 paymentReference: reference,
 amountMinor: input.amountMinor,
 currency: input.currency,
 paymentType: PaymentType.Investment,
 provider: providerName,
 providerConfigured: this.provider.live,
 investmentReference: input.investmentReference,
 },
 });
	await this.audit.recordFinancial(
	{
	module: 'payments',
	entityType: 'PAYMENT',
	entityReference: reference,
	eventType: 'payment.initiated',
	outcome: 'success',
	actorMemberId: member.memberId,
	actorRole: member.role,
	newState: {
	status: initiation.status,
	amountMinor: input.amountMinor,
	currency: input.currency,
	paymentType: PaymentType.Investment,
	},
	relatedReferences: [member.memberId, input.investmentReference],
	metadata: {
	provider: providerName,
	providerConfigured: this.provider.live,
	},
	},
	session ? { session } : {},
	);
 return created;
 } catch (error) {
 if (isDuplicateKeyError(error)) {
 const pattern = duplicateKeyPattern(error);
 if (pattern.reference !== undefined) {
 continue;
 }
 if (pattern.idempotencyKeyHash !== undefined) {
 throw new AppException(
 'PAYMENT_CONFLICT',
 'A payment already exists for this idempotency key',
 HttpStatus.CONFLICT,
 );
 }
 }
 throw error;
 }
 }
 throw new AppException(
 'CONFLICT',
 'Unable to allocate a unique payment reference',
 HttpStatus.CONFLICT,
 );
 }

 /** Finds the investment payment created for a member with a given idempotency key hash. */
 async findInvestmentPaymentByIdempotencyKey(
 member: MemberDocument,
 idempotencyKeyHash: string,
 ): Promise<PaymentDocument | null> {
 return this.paymentModel
 .findOne({
 memberRef: member._id,
 paymentType: PaymentType.Investment,
 idempotencyKeyHash,
 })
 .exec();
 }

  /** Hash of the idempotency key, scoped to the member so keys cannot be replayed across accounts. */
  private hashIdempotencyKey(member: MemberDocument, key: string): string {
    const pepper = this.configService.getOrThrow<string>('auth.tokenPepper');
    return createHmac('sha256', pepper)
      .update(`payment:${String(member._id)}:${key.trim()}`)
      .digest('hex');
  }

  // ---- Member-facing reads -------------------------------------------------

  async listOwnPayments(actor: AuthenticatedMember, query: PaymentListQueryDto): Promise<PaymentListResponseDto> {
    return this.listPayments({ memberRef: new Types.ObjectId(actor.id) }, query);
  }

  async getOwnPayment(actor: AuthenticatedMember, reference: string): Promise<PaymentDetailResponseDto> {
    const doc = await this.paymentModel.findOne({ reference: reference.trim().toUpperCase() }).exec();
    // Members only ever see their own records; other references are a 404.
    if (!doc || String(doc.memberRef) !== actor.id) {
      throw new AppException('PAYMENT_NOT_FOUND', 'Payment not found', HttpStatus.NOT_FOUND);
    }
    const events = await this.eventModel.find({ paymentRef: doc._id }).sort({ receivedAt: 1 }).exec();
    return toPaymentDetail(doc, events);
  }

  // ---- Administrative reads ------------------------------------------------

  async adminListPayments(query: AdminPaymentListQueryDto): Promise<PaymentListResponseDto> {
    const filter: Record<string, unknown> = {};
    if (query.status) filter.status = query.status;
    if (query.paymentType) filter.paymentType = query.paymentType;
    if (query.memberId?.trim()) filter.memberPublicId = query.memberId.trim().toUpperCase();
    if (query.reference?.trim()) filter.reference = query.reference.trim().toUpperCase();
    return this.listPayments(filter, query);
  }

  async adminGetPayment(reference: string): Promise<PaymentDetailResponseDto> {
    const doc = await this.findByReference(reference);
    const events = await this.eventModel.find({ paymentRef: doc._id }).sort({ receivedAt: 1 }).exec();
    return toPaymentDetail(doc, events);
  }

  /** Lookup helper shared by the reconciliation and verification services. */
  async findByReference(reference: string): Promise<PaymentDocument> {
    const doc = await this.paymentModel.findOne({ reference: reference.trim().toUpperCase() }).exec();
    if (!doc) {
      throw new AppException('PAYMENT_NOT_FOUND', 'Payment not found', HttpStatus.NOT_FOUND);
    }
    return doc;
  }

  private async listPayments(
    filter: Record<string, unknown>,
    query: PaymentListQueryDto,
  ): Promise<PaymentListResponseDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [items, total] = await Promise.all([
      this.paymentModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.paymentModel.countDocuments(filter).exec(),
    ]);
    return toPaymentListResponse(items, total, page, limit);
  }

}