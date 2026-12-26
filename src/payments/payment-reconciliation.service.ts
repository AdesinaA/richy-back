import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import { Member, MemberDocument } from '../members/schemas/member.schema';
import { SettlementApplicationFilter, VerifiedSettlementListQueryDto } from './dto/payment-query.dto';
import type {
  ReconciliationActionDto,
  ReconciliationIssueDto,
  ReconciliationReportDto,
  SettlementRedriveResultDto,
  VerifiedSettlementDto,
  VerifiedSettlementListResponseDto,
} from './dto/payment-response.dto';
import { MembershipPaymentStatus } from './enums/membership-payment-status.enum';
import { PaymentStatus, OPEN_PAYMENT_STATUSES, SETTLED_PAYMENT_STATUSES } from './enums/payment-status.enum';
import { PaymentType } from './enums/payment-type.enum';
import { PaymentVerificationService } from './payment-verification.service';
import { PaymentsService } from './payments.service';
import {
 Payment,
 PaymentDocument,
 SettlementApplicationStatus,
} from './schemas/payment.schema';

/** Payments open longer than this are reported as stuck. */
const STUCK_PAYMENT_MINUTES = 30;

const minutesSince = (value?: Date | null): number =>
  value ? Math.max(0, Math.round((Date.now() - value.getTime()) / 60_000)) : 0;

/**
 * Administrative reconciliation. Read-only detection plus an explicit,
 * audited repair for derived-state drift. Reconciliation never fabricates a
 * successful payment: a payment that is not SUCCEEDED stays that way until the
 * provider returns trusted evidence (see the verification service).
 */
@Injectable()
export class PaymentReconciliationService {
  constructor(
    @InjectModel(Payment.name) private readonly paymentModel: Model<PaymentDocument>,
    @InjectModel(Member.name) private readonly memberModel: Model<MemberDocument>,
    private readonly payments: PaymentsService,
  private readonly verification: PaymentVerificationService,
    private readonly audit: AuditService,
  ) {}

  async report(actor: AuthenticatedMember): Promise<ReconciliationReportDto> {
    const issues = await this.detectIssues();
    this.audit.record({
      action: 'payment.reconciliation.report',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: { issueCount: issues.length },
    });
    return { checkedAt: new Date().toISOString(), issueCount: issues.length, issues };
  }

  private async detectIssues(): Promise<ReconciliationIssueDto[]> {
    const issues: ReconciliationIssueDto[] = [];

    const openPayments = await this.paymentModel
      .find({ status: { $in: OPEN_PAYMENT_STATUSES } })
      .sort({ createdAt: 1 })
      .limit(500)
      .exec();
    for (const payment of openPayments) {
      const ageMinutes = minutesSince(payment.initiatedAt ?? payment.createdAt ?? null);
      if (ageMinutes >= STUCK_PAYMENT_MINUTES) {
        issues.push({
          type: 'PAYMENT_STUCK_OPEN',
          severity: 'WARNING',
          paymentReference: payment.reference,
          memberId: payment.memberPublicId,
          details: { status: payment.status, ageMinutes },
        });
      }
    }

    const settledPayments = await this.paymentModel
      .find({
        paymentType: PaymentType.MembershipRegistration,
        status: { $in: SETTLED_PAYMENT_STATUSES },
      })
      .limit(500)
      .exec();
    const memberIds = [...new Set(settledPayments.map((payment) => String(payment.memberRef)))];
    const members = await this.memberModel
      .find({ _id: { $in: memberIds } })
      .exec();
    const membersById = new Map(members.map((member) => [String(member._id), member]));

    for (const payment of settledPayments) {
      const member = membersById.get(String(payment.memberRef));
      if (!member) {
        issues.push({
          type: 'PAYMENT_MEMBER_MISSING',
          severity: 'ERROR',
          paymentReference: payment.reference,
          memberId: payment.memberPublicId,
          details: { status: payment.status },
        });
        continue;
      }
      if (member.membershipPaymentStatus !== MembershipPaymentStatus.Paid) {
        issues.push({
          type: 'PAYMENT_SUCCEEDED_MEMBERSHIP_NOT_PAID',
          severity: 'ERROR',
          paymentReference: payment.reference,
          memberId: payment.memberPublicId,
          details: {
            paymentStatus: payment.status,
            membershipPaymentStatus: member.membershipPaymentStatus,
          },
        });
      }
    }

    const paidMembers = await this.memberModel
      .find({ membershipPaymentStatus: MembershipPaymentStatus.Paid })
      .limit(500)
      .exec();
    const paidMemberIds = paidMembers.map((member) => member._id);
    const successfulPayments = await this.paymentModel
      .find({
        memberRef: { $in: paidMemberIds },
        paymentType: PaymentType.MembershipRegistration,
        status: { $in: SETTLED_PAYMENT_STATUSES },
      })
      .exec();
    const paidReferenceSet = new Set(successfulPayments.map((payment) => String(payment.memberRef)));

    for (const member of paidMembers) {
      if (!paidReferenceSet.has(String(member._id))) {
        issues.push({
          type: 'MEMBERSHIP_PAID_WITHOUT_PAYMENT',
          severity: 'ERROR',
          memberId: member.memberId,
          details: { membershipPaymentStatus: member.membershipPaymentStatus },
        });
      }
    }

    // Duplicate successful registration payments for the same member are not
    // blocked by an index (history is preserved), so they are surfaced here.
    const successCounts = new Map<string, number>();
    for (const payment of successfulPayments) {
      const key = String(payment.memberRef);
      successCounts.set(key, (successCounts.get(key) ?? 0) + 1);
    }
    for (const [memberId, count] of successCounts.entries()) {
      if (count > 1) {
        const member = membersById.get(memberId);
        issues.push({
          type: 'DUPLICATE_SETTLED_PAYMENT',
          severity: 'WARNING',
          ...(member ? { memberId: member.memberId } : {}),
          details: { successfulPayments: count },
        });
      }
    }

    // Refunded or disputed payments that did not revoke eligibility.
    const refundedPayments = await this.paymentModel
      .find({
        paymentType: PaymentType.MembershipRegistration,
        status: { $in: [PaymentStatus.Refunded, PaymentStatus.Disputed] },
      })
      .limit(500)
      .exec();
    for (const payment of refundedPayments) {
      const member = await this.memberModel.findById(payment.memberRef).exec();
      if (!member) {
        continue;
      }
      const expected =
        payment.status === PaymentStatus.Refunded
          ? MembershipPaymentStatus.Refunded
          : MembershipPaymentStatus.Disputed;
      if (member.membershipPaymentStatus === MembershipPaymentStatus.Paid) {
        issues.push({
          type: 'REFUND_NOT_APPLIED_TO_MEMBERSHIP',
          severity: 'ERROR',
          paymentReference: payment.reference,
          memberId: member.memberId,
          details: { paymentStatus: payment.status, expectedMembershipStatus: expected },
        });
      }
    }

    // Provider transaction references reported at different providers.
    const duplicateProviderRefs = await this.paymentModel
      .aggregate<{ _id: string; count: number }>([
        { $match: { providerTransactionReference: { $type: 'string' } } },
        { $group: { _id: '$providerTransactionReference', count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
        { $limit: 50 },
      ])
      .exec();
    for (const duplicate of duplicateProviderRefs) {
      issues.push({
        type: 'DUPLICATE_PROVIDER_REFERENCE',
        severity: 'ERROR',
        details: { providerTransactionReference: duplicate._id, occurrences: duplicate.count },
      });
    }

    return issues;
  }

  /**
   * Administrative repair for a single payment. It only corrects the derived
   * membership eligibility to match the payment record (or flags a missing
   * record); it never changes a payment status and never fabricates a success.
   */
  async reconcile(actor: AuthenticatedMember, reference: string): Promise<ReconciliationActionDto> {
    const payment = await this.payments.findByReference(reference);
    const member = await this.memberModel.findById(payment.memberRef).exec();

    if (!member) {
      this.audit.record({
        action: 'payment.reconciliation.reconciled',
        outcome: 'failure',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        metadata: { paymentReference: payment.reference, action: 'MEMBER_MISSING' },
      });
      throw new AppException(
        'PAYMENT_MEMBER_MISSING',
        'The member for this payment no longer exists',
        HttpStatus.CONFLICT,
      );
    }

    if (payment.status === PaymentStatus.Succeeded) {
      if (member.membershipPaymentStatus === MembershipPaymentStatus.Paid) {
        return {
          reference: payment.reference,
          action: 'NOTHING_TO_DO',
          message: 'Payment record and membership eligibility are consistent',
        };
      }
      await this.memberModel
        .updateOne({ _id: member._id }, { $set: { membershipPaymentStatus: MembershipPaymentStatus.Paid } })
        .exec();
      this.audit.record({
        action: 'payment.reconciliation.reconciled',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        targetMemberId: member.memberId,
        metadata: {
          paymentReference: payment.reference,
          action: 'MEMBERSHIP_STATUS_SYNCED',
          from: member.membershipPaymentStatus,
          to: MembershipPaymentStatus.Paid,
        },
      });
      return {
        reference: payment.reference,
        action: 'MEMBERSHIP_STATUS_SYNCED',
        message: 'Membership payment status was aligned with the settled payment record',
      };
    }

    if (payment.status === PaymentStatus.Refunded || payment.status === PaymentStatus.Disputed) {
      const target =
        payment.status === PaymentStatus.Refunded
          ? MembershipPaymentStatus.Refunded
          : MembershipPaymentStatus.Disputed;
      if (member.membershipPaymentStatus === target) {
        return {
          reference: payment.reference,
          action: 'NOTHING_TO_DO',
          message: 'Payment record and membership eligibility are consistent',
        };
      }
      await this.memberModel
        .updateOne({ _id: member._id }, { $set: { membershipPaymentStatus: target } })
        .exec();
      this.audit.record({
        action: 'payment.reconciliation.reconciled',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        targetMemberId: member.memberId,
        metadata: {
          paymentReference: payment.reference,
          action: 'MEMBERSHIP_STATUS_SYNCED',
          from: member.membershipPaymentStatus,
          to: target,
        },
      });
      return {
        reference: payment.reference,
        action: 'MEMBERSHIP_STATUS_SYNCED',
        message: 'Membership payment status was aligned with the refund/dispute record',
      };
    }

    this.audit.record({
      action: 'payment.reconciliation.reconciled',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      targetMemberId: member.memberId,
      metadata: { paymentReference: payment.reference, action: 'AWAITING_PROVIDER_EVIDENCE' },
    });
    return {
      reference: payment.reference,
      action: 'AWAITING_PROVIDER_EVIDENCE',
      message:
        'The payment is not settled yet; it remains pending until the provider returns trusted evidence',
    };
  }

 // ---- Verified-but-unapplied settlement recovery (H-2) ------------------

 /**
  * Lists settlements whose provider evidence has been verified. `status`
  * selects the settlement application state, not the provider-facing payment
  * status: `UNAPPLIED` (verified but FAILED or IN_PROGRESS) is the default.
  */
 async listVerifiedSettlements(query: VerifiedSettlementListQueryDto): Promise<VerifiedSettlementListResponseDto> {
  const page = query.page ?? 1;
  const limit = query.limit ?? 20;
  const filter: Record<string, unknown> = {};

  const applicationStatus =
   query.status === SettlementApplicationFilter.Applied
    ? SettlementApplicationStatus.Applied
    : SettlementApplicationStatus.Failed;
  filter['settlementApplication.status'] =
   query.status === SettlementApplicationFilter.Applied
    ? { $in: [SettlementApplicationStatus.Applied] }
    : { $in: [SettlementApplicationStatus.Failed, SettlementApplicationStatus.InProgress] };
  void applicationStatus;

  if (query.paymentType) filter.paymentType = query.paymentType;
  if (query.memberId?.trim()) filter.memberPublicId = query.memberId.trim().toUpperCase();
  if (query.reference?.trim()) filter.reference = query.reference.trim().toUpperCase();
  if (query.providerTransactionReference?.trim()) {
   filter['settlementApplication.providerTransactionReference'] =
    query.providerTransactionReference.trim();
  }
  const upperBound: Record<string, unknown> = {};
  if (query.minAgeMinutes !== undefined) {
   upperBound.$lte = new Date(Date.now() - query.minAgeMinutes * 60_000);
  }
  if (query.maxAgeMinutes !== undefined) {
   upperBound.$gte = new Date(Date.now() - query.maxAgeMinutes * 60_000);
  }
  if (Object.keys(upperBound).length > 0) {
   filter['settlementApplication.lastAttemptAt'] = upperBound;
  }

  const [documents, total] = await Promise.all([
   this.paymentModel
    .find(filter)
    .sort({ 'settlementApplication.lastAttemptAt': 1, createdAt: 1 })
    .skip((page - 1) * limit)
    .limit(limit)
    .exec(),
   this.paymentModel.countDocuments(filter).exec(),
  ]);

  return {
   items: documents.map((doc) => this.toVerifiedSettlement(doc)),
   total,
   page,
   limit,
   pages: total === 0 ? 0 : Math.ceil(total / limit),
  };
 }

 /**
  * Administrative re-drive of a single verified-but-unapplied settlement.
  * Applies the provider evidence already captured on the payment; the provider
  * is not contacted and no new financial effect can be created: the settlement
  * transaction is guarded by an atomic status transition and the
  * `settlementApplication` claim, so a duplicate or concurrent re-drive is a
  * no-op. Never fabricates success for a payment without verified evidence.
  */
 async redriveSettlement(
  actor: AuthenticatedMember,
  reference: string,
  note?: string,
 ): Promise<SettlementRedriveResultDto> {
  const payment = await this.payments.findByReference(reference);
  if (!this.hasVerifiedEvidence(payment)) {
   this.audit.record({
    action: 'payment.settlement.redrive_failed',
    outcome: 'failure',
    actorMemberId: actor.memberId,
    actorRole: actor.role,
    targetMemberId: payment.memberPublicId,
    metadata: { paymentReference: payment.reference, reason: 'PAYMENT_NOT_VERIFIED' },
   });
   throw new AppException(
    'PAYMENT_NOT_VERIFIED',
    'The payment has no verified-provider evidence to apply; it stays pending until the provider confirms',
    HttpStatus.CONFLICT,
   );
  }

  const result = await this.verification.redriveSettlement(payment, {
   memberId: actor.memberId,
   role: actor.role,
  });

  this.audit.record({
   action: 'payment.settlement.redrive',
   outcome: 'success',
   actorMemberId: actor.memberId,
   actorRole: actor.role,
   targetMemberId: payment.memberPublicId,
   metadata: {
    paymentReference: payment.reference,
    outcome: result.outcome,
    attemptCount: result.attemptCount,
    ...(note ? { note } : {}),
   },
  });

  return {
   reference: payment.reference,
   outcome: result.outcome,
   attemptCount: result.attemptCount,
   appliedAt: new Date().toISOString(),
   message:
    result.outcome === 'applied'
     ? 'Settlement applied from the verified provider evidence'
     : 'The payment was already settled; no further financial effect was created',
  };
 }

 private hasVerifiedEvidence(payment: PaymentDocument): boolean {
  if (SETTLED_PAYMENT_STATUSES.includes(payment.status)) {
   return true;
  }
  if (payment.status === PaymentStatus.Refunded || payment.status === PaymentStatus.Disputed) {
   return false;
  }
  const attempt = payment.settlementApplication;
  if (attempt && SETTLED_PAYMENT_STATUSES.includes(attempt.providerStatus as PaymentStatus)) {
   return true;
  }
  const verification = payment.verification;
  return Boolean(verification && SETTLED_PAYMENT_STATUSES.includes(verification.providerStatus as PaymentStatus));
 }

 private toVerifiedSettlement(doc: PaymentDocument): VerifiedSettlementDto {
  const attempt = doc.settlementApplication ?? null;
  const lastAttemptAt = attempt?.lastAttemptAt ?? null;
  return {
   reference: doc.reference,
   amountMinor: doc.amountMinor,
   currency: doc.currency,
   paymentType: doc.paymentType,
   provider: doc.provider,
   providerTransactionReference: doc.providerTransactionReference ?? null,
   status: doc.status,
   initiatedAt: doc.initiatedAt ? doc.initiatedAt.toISOString() : null,
   confirmedAt: doc.confirmedAt ? doc.confirmedAt.toISOString() : null,
   failedAt: doc.failedAt ? doc.failedAt.toISOString() : null,
   refundedAt: doc.refundedAt ? doc.refundedAt.toISOString() : null,
   failureReasonCode: doc.failureReasonCode ?? null,
   checkoutUrl: null,
   isFinal: false,
   memberId: doc.memberPublicId,
   settlementApplicationStatus: attempt?.status ?? 'NOT_TRACKED',
   settlementSource: attempt?.source ?? doc.verification?.source ?? 'unknown',
   settlementVerifiedAt: attempt?.verifiedAt
    ? attempt.verifiedAt.toISOString()
    : doc.verification?.verifiedAt
      ? doc.verification.verifiedAt.toISOString()
      : null,
   settlementLastAttemptAt: lastAttemptAt ? lastAttemptAt.toISOString() : null,
   settlementAttemptCount: attempt?.attemptCount ?? 0,
   settlementLastErrorCode: attempt?.lastErrorCode ?? null,
   settlementLastErrorMessage: attempt?.lastErrorMessage ?? null,
   settlementLastActorMemberId: attempt?.lastActorMemberId ?? null,
   ageMinutes: lastAttemptAt ? Math.max(0, Math.round((Date.now() - lastAttemptAt.getTime()) / 60_000)) : 0,
  };
 }
}