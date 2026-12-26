import { forwardRef, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { ClientSession, Connection } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AccountStatus, BLOCKED_ACCOUNT_STATUSES } from '../common/enums/account-status.enum';
import { AppException } from '../common/exceptions/app.exception';
import { InvestmentsService } from '../investments/investments.service';
import { Member, MemberDocument } from '../members/schemas/member.schema';
import { MembersService } from '../members/members.service';
import { PlacementSide } from '../network/enums/placement-side.enum';
import { BinaryPlacementService } from '../network/services/binary-placement.service';
import { NetworkEnrolmentService } from '../network/services/network-enrolment.service';
import { SponsorGenealogyService } from '../network/services/sponsor-genealogy.service';
import type { PaymentDetailResponseDto } from './dto/payment-response.dto';
import { MembershipPaymentStatus } from './enums/membership-payment-status.enum';
import { PaymentStatus, SETTLED_PAYMENT_STATUSES } from './enums/payment-status.enum';
import { PaymentType } from './enums/payment-type.enum';
import type { PaymentProvider, ProviderPaymentSnapshot } from './interfaces/payment-provider.interface';
import { PAYMENT_PROVIDER } from './interfaces/payment-provider.interface';
import type { VerificationResult } from './interfaces/payment-verification.interface';
import { PaymentConfigService } from './payment-config.service';
import { toPaymentDetail } from './payment.mapper';
import { validateProviderSnapshot } from './payment-verification.util';
import { PaymentsService } from './payments.service';
import {
  Payment,
  PaymentDocument,
  PaymentSettlementAttempt,
  SettlementApplicationStatus,
} from './schemas/payment.schema';
import { PaymentEvent, PaymentEventDocument, PaymentEventOutcome } from './schemas/payment-event.schema';

/**
 * Trusted evidence sources. `provider_verification` is the server-to-server
 * verify/status query; `provider_webhook` is a signature-verified provider
 * webhook. Browser redirects are never evidence.
 */
export type VerificationSource = 'provider_verification' | 'provider_webhook';

/** How long an `IN_PROGRESS` claim may stay un-cleared before it is considered abandoned. */
export const SETTLEMENT_CLAIM_TTL_MS = 5 * 60_000;

/**
 * Provider evidence re-used when an administrator re-drives an
 * already-verified settlement. Shape-compatible with `ProviderPaymentSnapshot`
 * so the same `settleInTransaction` path applies it.
 */
export interface SettlementEvidenceSnapshot {
  status: PaymentStatus;
  providerTransactionReference: string | null;
  amountMinor: number | null;
  currency: string | null;
  paymentType: PaymentType | null;
  memberId: string | null;
  metadata?: Record<string, string | number | boolean | null>;
}

/**
 * Payment verification. A payment may only become SUCCEEDED here, from a
 * snapshot returned by the configured provider adapter, after the reference,
 * member, payment type, amount, currency and provider status all match the
 * server-side record.
 *
 * Settlement runs in a MongoDB transaction that atomically updates the
 * payment, flips membership eligibility to PAID and — for the registration fee
 * of a member who has not yet been enrolled — creates the sponsor link and
 * binary placement. If the transaction cannot run (standalone mongod) the
 * payment is left in a recoverable, verified-but-unapplied state and the
 * reconciliation service can re-apply it.
 */
@Injectable()
export class PaymentVerificationService {
  private readonly logger = new Logger(PaymentVerificationService.name);

  constructor(
    @InjectModel(Payment.name) private readonly paymentModel: Model<PaymentDocument>,
    @InjectModel(PaymentEvent.name) private readonly eventModel: Model<PaymentEventDocument>,
    @InjectModel(Member.name) private readonly memberModel: Model<MemberDocument>,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
    private readonly payments: PaymentsService,
    private readonly config: PaymentConfigService,
    private readonly members: MembersService,
    private readonly network: NetworkEnrolmentService,
    private readonly sponsors: SponsorGenealogyService,
    private readonly placements: BinaryPlacementService,
    private readonly audit: AuditService,
 @Inject(forwardRef(() => InvestmentsService)) private readonly investments: InvestmentsService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  // ---- Member-initiated verification --------------------------------------

  /**
   * Asks the provider whether a pending payment has succeeded. The client only
   * names the payment; the outcome always comes from the provider adapter.
   */
  async verifyOwnPayment(actor: AuthenticatedMember, reference: string): Promise<PaymentDetailResponseDto> {
    const normalized = reference.trim().toUpperCase();
    const payment = await this.paymentModel.findOne({ reference: normalized }).exec();
    if (!payment || String(payment.memberRef) !== actor.id) {
      throw new AppException('PAYMENT_NOT_FOUND', 'Payment not found', HttpStatus.NOT_FOUND);
    }

    if (!this.provider.live) {
      this.audit.record({
        action: 'payment.verification_unavailable',
        outcome: 'failure',
        actorMemberId: actor.memberId,
        metadata: { paymentReference: normalized },
      });
      throw new AppException(
        'PAYMENT_PROVIDER_NOT_CONFIGURED',
        'Payment verification is unavailable until a payment provider is configured',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    if (!payment.providerTransactionReference) {
      throw new AppException(
        'PAYMENT_REFERENCE_MISSING',
        'The provider has not issued a transaction reference for this payment yet',
        HttpStatus.CONFLICT,
      );
    }

    let snapshot: ProviderPaymentSnapshot;
    try {
      snapshot = await this.provider.verifyPayment({
        paymentReference: payment.reference,
        providerTransactionReference: payment.providerTransactionReference,
      });
    } catch (error) {
      this.audit.record({
        action: 'payment.verification_failed',
        outcome: 'failure',
        actorMemberId: actor.memberId,
        metadata: { paymentReference: normalized, reason: 'provider_unavailable' },
      });
      throw new AppException(
        'PAYMENT_PROVIDER_UNAVAILABLE',
        'The payment provider could not be reached for verification',
        HttpStatus.BAD_GATEWAY,
      );
    }
    await this.applyProviderSnapshot(payment, snapshot, 'provider_verification');

    const refreshed = await this.payments.findByReference(payment.reference);
    const events = await this.eventModel.find({ paymentRef: refreshed._id }).sort({ receivedAt: 1 }).exec();
    return toPaymentDetail(refreshed, events);
  }

  // ---- Shared verification ------------------------------------------------

  /**
   * Validates a provider snapshot against the local payment record and applies
   * the transition when it is a trusted success. Never falls back to
   * non-transactional activation.
   */
  async applyProviderSnapshot(
    payment: PaymentDocument,
    snapshot: ProviderPaymentSnapshot,
    source: VerificationSource,
    eventId?: string,
  ): Promise<VerificationResult> {
    const mismatch = validateProviderSnapshot(
      {
        amountMinor: payment.amountMinor,
        currency: payment.currency,
        memberPublicId: payment.memberPublicId,
        paymentType: payment.paymentType,
        providerTransactionReference: payment.providerTransactionReference,
      },
      snapshot,
 // Only the registration fee has a configured server-side price. An
 // investment payment is priced by its own stored amount (taken from the
 // package snapshot at initiation), so the stored record is authoritative.
 payment.paymentType === PaymentType.MembershipRegistration ? this.config.registrationFee() : null,
    );
    if (mismatch) {
      await this.recordMismatch(payment, snapshot, source, mismatch, eventId);
      return { outcome: 'mismatch', paymentReference: payment.reference, mismatchReason: mismatch, evidence: snapshot };
    }

    if (SETTLED_PAYMENT_STATUSES.includes(snapshot.status)) {
      return this.settle(payment, snapshot, source, eventId);
    }

    // Non-success provider states: apply only the transitions the state table
    // allows. A FAILED or CANCELLED payment is never moved back.
    const applied = await this.applyNonSuccessStatus(payment, snapshot, source, eventId);
    return {
      outcome: applied ? 'applied' : 'already_applied',
      paymentReference: payment.reference,
      evidence: snapshot,
    };
  }

  private async recordMismatch(
    payment: PaymentDocument,
    snapshot: ProviderPaymentSnapshot,
    source: VerificationSource,
    reason: string,
    eventId?: string,
  ): Promise<void> {
    await this.paymentModel
      .updateOne(
        { _id: payment._id },
        {
          $set: {
            verification: {
              source,
              verifiedAt: new Date(),
              ...(eventId ? { eventId } : {}),
              providerStatus: snapshot.status,
              ...(snapshot.providerTransactionReference
                ? { providerTransactionReference: snapshot.providerTransactionReference }
                : {}),
              ...(snapshot.amountMinor !== null ? { amountMinor: snapshot.amountMinor } : {}),
              ...(snapshot.currency ? { currency: snapshot.currency } : {}),
              metadata: { mismatch: reason },
            },
          },
        },
      )
      .exec();

    this.audit.record({
      action: 'payment.verification_mismatch',
      outcome: 'failure',
      actorMemberId: payment.memberPublicId,
      metadata: {
        paymentReference: payment.reference,
        source,
        reason,
        providerStatus: snapshot.status,
        ...(eventId ? { eventId } : {}),
      },
    });
  }

  private async applyNonSuccessStatus(
    payment: PaymentDocument,
    snapshot: ProviderPaymentSnapshot,
    source: VerificationSource,
    eventId?: string,
  ): Promise<boolean> {
    const target = this.nonSuccessTarget(payment.status, snapshot.status);
    if (!target) {
      return false;
    }

    const now = new Date();
    const update: Record<string, unknown> = {
      status: target,
      lastStatusAt: now,
      verification: {
        source,
        verifiedAt: now,
        ...(eventId ? { eventId } : {}),
        providerStatus: snapshot.status,
        ...(snapshot.providerTransactionReference
          ? { providerTransactionReference: snapshot.providerTransactionReference }
          : {}),
        ...(snapshot.amountMinor !== null ? { amountMinor: snapshot.amountMinor } : {}),
        ...(snapshot.currency ? { currency: snapshot.currency } : {}),
      },
    };
    if (target === PaymentStatus.Failed) {
      update.failedAt = now;
      update.failureReasonCode = 'PROVIDER_REPORTED_FAILURE';
    }
    if (target === PaymentStatus.Refunded) {
      update.refundedAt = now;
      update.refundedAmountMinor = payment.amountMinor;
    }
    if (target === PaymentStatus.Cancelled) {
      update.cancelledAt = now;
    }
    if (target === PaymentStatus.Disputed) {
      update.disputedAt = now;
    }

    const result = await this.paymentModel
      .updateOne({ _id: payment._id, status: payment.status }, { $set: update })
      .exec();
    if (result.modifiedCount === 0) {
      return false;
    }
    payment.status = target;

    const eligibility = this.eligibilityFor(target);
    if (eligibility && payment.paymentType === PaymentType.MembershipRegistration) {
      const member = await this.members.updateMembershipPaymentStatus(String(payment.memberRef), eligibility);
      if (member) {
        this.audit.record({
          action: 'membership.payment_status.updated',
          outcome: 'success',
          actorMemberId: member.memberId,
          metadata: { membershipPaymentStatus: eligibility, paymentReference: payment.reference },
        });
      }
    }

 // Investment payments mirror a terminal failure onto the linked
 // PENDING_PAYMENT investment. An ACTIVE investment is never touched.
 if (
 payment.paymentType === PaymentType.Investment &&
 (target === PaymentStatus.Failed || target === PaymentStatus.Cancelled)
 ) {
 await this.investments.failFromPayment(payment, target, source);
 }

    this.audit.record({
      action: 'payment.status.updated',
      outcome: 'success',
      actorMemberId: payment.memberPublicId,
      metadata: { paymentReference: payment.reference, status: target, source },
    });
    return true;
  }

  private nonSuccessTarget(current: PaymentStatus, incoming: PaymentStatus): PaymentStatus | null {
    if (current === PaymentStatus.Succeeded || current === PaymentStatus.PartiallyRefunded) {
      if (incoming === PaymentStatus.Refunded || incoming === PaymentStatus.Disputed) {
        return incoming;
      }
      return null;
    }
    if (current === PaymentStatus.Disputed && incoming === PaymentStatus.Refunded) {
      return incoming;
    }
    if (current === PaymentStatus.Pending || current === PaymentStatus.Processing) {
      if (
        incoming === PaymentStatus.Failed ||
        incoming === PaymentStatus.Cancelled ||
        incoming === PaymentStatus.Processing
      ) {
        return incoming === current ? null : incoming;
      }
    }
    return null;
  }

  private eligibilityFor(status: PaymentStatus): MembershipPaymentStatus | null {
    switch (status) {
      case PaymentStatus.Refunded:
        return MembershipPaymentStatus.Refunded;
      case PaymentStatus.Disputed:
        return MembershipPaymentStatus.Disputed;
      case PaymentStatus.PartiallyRefunded:
        return MembershipPaymentStatus.Paid;
      default:
        return null;
    }
  }

  // ---- Settlement ----------------------------------------------------------

  /**
   * Atomically marks the payment SUCCEEDED, sets membership eligibility to PAID
   * and enrols the member into the network (sponsor link + binary placement).
   * Duplicate confirmations are idempotent.
 *
 * An atomic claim on `settlementApplication` is taken before the transaction
 * starts, so concurrent deliveries (webhook + admin re-drive) can never run
 * two settlement transactions for the same payment. Claim lease:
 * `SETTLEMENT_CLAIM_TTL_MS`.
   */
  private async settle(
    payment: PaymentDocument,
    snapshot: ProviderPaymentSnapshot,
    source: VerificationSource,
    eventId?: string,
  ): Promise<VerificationResult> {
    if (SETTLED_PAYMENT_STATUSES.includes(payment.status)) {
      await this.ensureEligibility(payment);
      return { outcome: 'already_applied', paymentReference: payment.reference, evidence: snapshot };
    }
    if (payment.status === PaymentStatus.Refunded || payment.status === PaymentStatus.Disputed) {
      return { outcome: 'already_applied', paymentReference: payment.reference, evidence: snapshot };
    }

	const claim = await this.claimSettlementApplication(payment, snapshot, source, null);
	if (!claim) {
		// Another delivery or administrator owns the settlement attempt.
		return { outcome: 'already_applied', paymentReference: payment.reference, evidence: snapshot };
	}

    const now = new Date();
	let applied: 'applied' | 'already_applied' | 'skipped' = 'applied' as 'applied' | 'already_applied' | 'skipped';
    const session = await this.connection.startSession();
    try {
      await session.withTransaction(async () => {
			applied = await this.settleInTransaction(payment, snapshot, source, eventId, now, session);
      });
    } catch (error) {
      this.logger.error(
        `Payment settlement transaction failed for ${payment.reference}: ${(error as Error).message}`,
      );
		const failure: { code: string; message: string } = {
			code: (error instanceof AppException ? error.code : 'SETTLEMENT_TRANSACTION_FAILED') || 'SETTLEMENT_TRANSACTION_FAILED',
			message: (error as Error).message,
		};
      this.audit.record({
        action: 'payment.settlement_failed',
        outcome: 'failure',
        actorMemberId: payment.memberPublicId,
        metadata: {
          paymentReference: payment.reference,
				reason: failure.code,
        },
      });
		await this.recordSettlementFailure(payment, snapshot, source, claim.attemptCount, failure, null);
      throw new AppException(
        'PAYMENT_SETTLEMENT_PENDING',
        'The payment could not be settled atomically and remains pending reconciliation',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    } finally {
      await session.endSession();
    }

	if (applied === 'skipped') {
		// The record moved on while the transaction was running (e.g. a
		// concurrent settlement); nothing was applied by this attempt.
		await this.recordSettlementApplied(payment, snapshot, source, claim.attemptCount, null);
		return { outcome: 'already_applied', paymentReference: payment.reference, evidence: snapshot };
	}

	// `APPLIED` is recorded by the transaction itself when it settled the
	// payment; if the transaction was an idempotent no-op the record already
	// carried the applied outcome and is only refreshed for bookkeeping.
	await this.recordSettlementApplied(payment, snapshot, source, claim.attemptCount, null);

    this.audit.record({
      action: 'payment.succeeded',
      outcome: 'success',
      actorMemberId: payment.memberPublicId,
      metadata: {
        paymentReference: payment.reference,
        source,
        amountMinor: payment.amountMinor,
        currency: payment.currency,
        ...(eventId ? { eventId } : {}),
      },
    });
	return {
		outcome: applied === 'already_applied' ? 'already_applied' : 'applied',
		paymentReference: payment.reference,
		evidence: snapshot,
	};
  }

/**
 * Administrative re-drive of a verified-but-unapplied settlement. Applies the
 * provider evidence captured on the payment record; the provider is not
 * contacted. Safe to call repeatedly: the same claim/transaction guards make
 * duplicate and concurrent re-drives no-ops, and an already-applied payment
 * reports `already_applied` without touching anything.
 */
async redriveSettlement(
	payment: PaymentDocument,
	actor: { memberId: string; role: string },
): Promise<{ outcome: 'applied' | 'already_applied'; attemptCount: number; lastErrorCode: string | null }> {
	if (SETTLED_PAYMENT_STATUSES.includes(payment.status)) {
		await this.ensureEligibility(payment);
		return {
			outcome: 'already_applied',
			attemptCount: payment.settlementApplication?.attemptCount ?? 0,
			lastErrorCode: null,
		};
	}
	if (payment.status === PaymentStatus.Refunded || payment.status === PaymentStatus.Disputed) {
		return {
			outcome: 'already_applied',
			attemptCount: payment.settlementApplication?.attemptCount ?? 0,
			lastErrorCode: null,
		};
	}

	const snapshot = this.evidenceFromPayment(payment);
	if (!snapshot) {
		throw new AppException(
			'PAYMENT_NOT_VERIFIED',
			'The payment has no verified-provider settlement evidence to apply',
			HttpStatus.CONFLICT,
		);
	}

	const claim = await this.claimSettlementApplication(payment, snapshot, 'admin_redrive', actor.memberId);
	if (!claim) {
		throw new AppException(
			'PAYMENT_SETTLEMENT_IN_PROGRESS',
			'A settlement attempt for this payment is already running; retry shortly',
			HttpStatus.CONFLICT,
		);
	}

	const now = new Date();
	let applied: 'applied' | 'already_applied' | 'skipped' = 'applied' as 'applied' | 'already_applied' | 'skipped';
	const session = await this.connection.startSession();
	try {
		await session.withTransaction(async () => {
			applied = await this.settleInTransaction(payment, snapshot, 'provider_verification', undefined, now, session);
		});
	} catch (error) {
		const failure = {
			code: error instanceof AppException ? error.code : 'SETTLEMENT_TRANSACTION_FAILED',
			message: (error as Error).message,
		};
		this.logger.error(`Admin settlement re-drive failed for ${payment.reference}: ${failure.message}`);
		await this.recordSettlementFailure(payment, snapshot, 'admin_redrive', claim.attemptCount, failure, actor.memberId);
		this.audit.record({
			action: 'payment.settlement.redrive_failed',
			outcome: 'failure',
			actorMemberId: actor.memberId,
			actorRole: actor.role,
			targetMemberId: payment.memberPublicId,
			metadata: {
				paymentReference: payment.reference,
				attemptCount: claim.attemptCount,
				reason: failure.code,
			},
		});
		throw new AppException(
			'PAYMENT_SETTLEMENT_PENDING',
			`The payment could not be settled atomically (${failure.code}); it remains pending reconciliation`,
			HttpStatus.SERVICE_UNAVAILABLE,
		);
	} finally {
		await session.endSession();
	}

	await this.recordSettlementApplied(payment, snapshot, 'admin_redrive', claim.attemptCount, actor.memberId);
	const outcome = applied === 'applied' ? 'applied' : 'already_applied';
	if (outcome === 'applied') {
		await this.audit.record({
			action: 'payment.succeeded',
			outcome: 'success',
			actorMemberId: payment.memberPublicId,
			metadata: {
				paymentReference: payment.reference,
				source: 'admin_redrive',
				amountMinor: payment.amountMinor,
				currency: payment.currency,
			},
		});
	}
	this.audit.record({
		action: 'payment.settlement.redriven',
		outcome: 'success',
		actorMemberId: actor.memberId,
		actorRole: actor.role,
		targetMemberId: payment.memberPublicId,
		metadata: {
			paymentReference: payment.reference,
			attemptCount: claim.attemptCount,
			outcome: applied === 'applied' ? 'applied' : 'already_applied',
		},
	});
	return { outcome, attemptCount: claim.attemptCount, lastErrorCode: null };
}

/** Builds the provider-shaped evidence from the verified snapshot stored on the payment. */
private evidenceFromPayment(payment: PaymentDocument): SettlementEvidenceSnapshot | null {
	const application = payment.settlementApplication;
	const verification = payment.verification;
	if (!application && !verification) {
		return null;
	}
	const source = application ?? verification;
	if (!source) {
		return null;
	}
	const providerStatus = application?.providerStatus ?? verification?.providerStatus;
	if (!SETTLED_PAYMENT_STATUSES.includes(providerStatus as PaymentStatus)) {
		return null;
	}
	return {
		status: PaymentStatus.Succeeded,
		providerTransactionReference:
			application?.providerTransactionReference ??
			verification?.providerTransactionReference ??
			payment.providerTransactionReference,
		amountMinor: application?.amountMinor ?? verification?.amountMinor ?? payment.amountMinor,
		currency: application?.currency ?? verification?.currency ?? payment.currency,
		paymentType: payment.paymentType,
		memberId: payment.memberPublicId,
		metadata: verification?.metadata,
	};
}

/**
 * Atomically claims the settlement attempt. Succeeds only when no live claim
 * exists: either there is no IN_PROGRESS attempt, or the previous claim is
 * older than the lease (an interrupted worker). Returns the attempt number
 * that the caller owns.
 */
private async claimSettlementApplication(
	payment: PaymentDocument,
	snapshot: ProviderPaymentSnapshot,
	source: string,
	actorMemberId: string | null,
): Promise<{ attemptCount: number } | null> {
	const now = new Date();
	const nowTime = now.getTime();
	const staleBefore = new Date(nowTime - SETTLEMENT_CLAIM_TTL_MS);

  // The whole sub-document is written in one `$set`: the field starts as
  // `null` on new records, and MongoDB cannot create nested paths beneath
  // `null`. The `attemptCount` is derived from the loaded document rather
  // than `$inc`, and the claim is guarded atomically so only one writer can
  // still hold it.
  const attemptCount = (payment.settlementApplication?.attemptCount ?? 0) + 1;
  const claim: PaymentSettlementAttempt = {
    status: SettlementApplicationStatus.InProgress,
    providerStatus: snapshot.status,
    ...(snapshot.providerTransactionReference
      ? { providerTransactionReference: snapshot.providerTransactionReference }
      : {}),
    ...(snapshot.amountMinor !== null ? { amountMinor: snapshot.amountMinor } : {}),
    ...(snapshot.currency ? { currency: snapshot.currency } : {}),
    source,
    verifiedAt: payment.settlementApplication?.verifiedAt ?? now,
    attemptCount,
    lastAttemptAt: now,
    lastErrorCode: null,
    lastErrorMessage: null,
    lastActorMemberId: actorMemberId,
  };

	const result = await this.paymentModel
		.findOneAndUpdate(
			{
				_id: payment._id,
				status: { $in: [PaymentStatus.Pending, PaymentStatus.Processing] },
				$or: [
					{ 'settlementApplication.status': { $ne: SettlementApplicationStatus.InProgress } },
					{ 'settlementApplication.lastAttemptAt': { $lte: staleBefore } },
					{ settlementApplication: null },
				],
			},
			{
  $set: { settlementApplication: claim },
			},
			{ new: true },
		)
		.exec();

	if (!result) {
		return null;
	}
	payment.settlementApplication = result.settlementApplication ?? payment.settlementApplication;
  return { attemptCount };
}

/**
 * Records that the settlement application finished. The settlement
 * transaction already wrote `APPLIED` on the record it settled; this only
 * re-asserts it for the no-op paths (concurrent winner, already-settled) and
 * swallows nothing: a write error is logged, as the payment itself is
 * already committed and correct.
 */
private async recordSettlementApplied(
	payment: PaymentDocument,
	snapshot: ProviderPaymentSnapshot,
	source: string,
	attemptCount: number,
	actorMemberId: string | null,
): Promise<void> {
	try {
		await this.paymentModel
			.updateOne(
				{ _id: payment._id },
				{ $set: { settlementApplication: this.buildSettlementAttempt({ payment, snapshot, source, attemptCount, status: SettlementApplicationStatus.Applied, actorMemberId }) } },
			)
			.exec();
	} catch (error) {
		this.logger.warn(
			`Could not record settlement application state for ${payment.reference}: ${(error as Error).message}`,
		);
	}
}

/**
 * Records a failed application attempt without touching payment status,
 * membership state or any financial record. The claim is released (status
 * becomes FAILED) so a later retry can claim it again.
 */
private async recordSettlementFailure(
	payment: PaymentDocument,
	snapshot: ProviderPaymentSnapshot,
	source: string,
	attemptCount: number,
	failure: { code: string; message: string },
	actorMemberId: string | null,
): Promise<void> {
	try {
		await this.paymentModel
			.updateOne(
				{ _id: payment._id },
				{
					$set: {
						settlementApplication: this.buildSettlementAttempt({
							payment,
							snapshot,
							source,
							attemptCount,
							status: SettlementApplicationStatus.Failed,
							actorMemberId,
							lastErrorCode: failure.code.slice(0, 64),
							lastErrorMessage: failure.message.slice(0, 300),
						}),
					},
				},
			)
			.exec();
	} catch (error) {
		this.logger.warn(
			`Could not record settlement failure state for ${payment.reference}: ${(error as Error).message}`,
		);
	}
}

/**
 * Builds the complete settlement-application subdocument. Writing the whole
 * object (never nested paths) is required because the field may be `null` on
 * records created before this feature, and MongoDB cannot create nested paths
 * beneath `null`.
 */
private buildSettlementAttempt(input: {
	payment: PaymentDocument;
	snapshot: ProviderPaymentSnapshot;
	source: string;
	attemptCount: number;
	status: SettlementApplicationStatus;
	actorMemberId: string | null;
	lastErrorCode?: string | null;
	lastErrorMessage?: string | null;
}): PaymentSettlementAttempt {
	const previous = input.payment.settlementApplication;
	return {
		status: input.status,
		providerStatus: input.snapshot.status,
		...(input.snapshot.providerTransactionReference
			? { providerTransactionReference: input.snapshot.providerTransactionReference }
			: {}),
		...(input.snapshot.amountMinor !== null ? { amountMinor: input.snapshot.amountMinor } : {}),
		...(input.snapshot.currency ? { currency: input.snapshot.currency } : {}),
		source: input.source,
		verifiedAt: previous?.verifiedAt ?? new Date(),
		attemptCount: Math.max(input.attemptCount, previous?.attemptCount ?? 1),
		lastAttemptAt: new Date(),
		lastErrorCode: input.lastErrorCode ?? null,
		lastErrorMessage: input.lastErrorMessage ?? null,
		lastActorMemberId: input.actorMemberId,
	};
}

private async settleInTransaction(
    payment: PaymentDocument,
    snapshot: ProviderPaymentSnapshot,
    source: VerificationSource,
    eventId: string | undefined,
    now: Date,
    session: ClientSession,
): Promise<'applied' | 'already_applied' | 'skipped'> {
    const paymentResult = await this.paymentModel
      .updateOne(
        {
          _id: payment._id,
          status: { $in: [PaymentStatus.Pending, PaymentStatus.Processing] },
        },
        {
          $set: {
            status: PaymentStatus.Succeeded,
            providerTransactionReference: snapshot.providerTransactionReference,
            confirmedAt: now,
            lastStatusAt: now,
            failureReasonCode: null,
					settlementApplication: this.buildSettlementAttempt({
						payment,
						snapshot,
						source,
						attemptCount: Math.max(payment.settlementApplication?.attemptCount ?? 0, 1),
						status: SettlementApplicationStatus.Applied,
						actorMemberId: payment.settlementApplication?.lastActorMemberId ?? null,
					}),
            verification: {
              source,
              verifiedAt: now,
              ...(eventId ? { eventId } : {}),
              providerStatus: snapshot.status,
              amountMinor: snapshot.amountMinor,
              currency: snapshot.currency,
              ...(snapshot.metadata ? { metadata: snapshot.metadata } : {}),
            },
          },
        },
        { session },
      )
      .exec();
    if (paymentResult.modifiedCount === 0) {
      // Another delivery settled the payment first: idempotent no-op.
		return 'skipped';
    }

 // Investment payments activate their linked investment inside the same
 // transaction. The unique `paymentRef` index on investments guarantees one
 // payment can never activate more than one investment record.
 if (payment.paymentType === PaymentType.Investment) {
 await this.investments.activateFromVerifiedPayment(payment, now, session);
		return 'applied';
 }

    const member = await this.members.findById(String(payment.memberRef), session);
    if (!member) {
      throw new AppException(
        'PAYMENT_MEMBER_MISSING',
        'The member for this payment no longer exists',
        HttpStatus.CONFLICT,
      );
    }
    if (BLOCKED_ACCOUNT_STATUSES.includes(member.status)) {
      throw new AppException(
        'MEMBER_NOT_ELIGIBLE',
        'The account is suspended or deactivated and cannot hold a paid membership',
        HttpStatus.CONFLICT,
      );
    }

    const activated = await this.members.activateMembershipPayment(String(member._id), session);
    if (!activated) {
      throw new AppException(
        'MEMBER_NOT_ELIGIBLE',
        'The account is suspended or deactivated and cannot hold a paid membership',
        HttpStatus.CONFLICT,
      );
    }

    // Members registered through the payment-gated workflow carry the pending
    // sponsor/spillover choices recorded at registration (applied exactly once,
    // here, now that payment is verified). Legacy Phase 2/3 accounts were
    // enrolled at creation and simply become eligible.
    let enrolment: { sponsorLink: unknown; placementMethod: string | null } | null = null;
    const pending = payment.metadata?.registration;
    if (pending && typeof pending === 'object') {
      const choices = pending as { sponsorCode?: unknown; preferredSide?: unknown };
      const sponsorCode = typeof choices.sponsorCode === 'string' ? choices.sponsorCode : undefined;
      const preferredSide =
        choices.preferredSide === 'LEFT' || choices.preferredSide === 'RIGHT'
          ? (choices.preferredSide as PlacementSide)
          : undefined;

      const existingLink = await this.sponsors.getActiveLink(String(activated._id), session);
      const existingPlacement = await this.placements.getActivePlacement(String(activated._id), session);
      if (!existingLink && !existingPlacement) {
        const result = await this.network.enrolExistingMember(
          {
            member: activated,
            ...(sponsorCode ? { sponsorCode } : {}),
            ...(preferredSide ? { preferredSide } : {}),
          },
          {
            session,
            isSponsorEligible: (sponsor) => this.isEligibleSponsor(sponsor),
          },
        );
        enrolment = { sponsorLink: result.sponsorLink, placementMethod: result.placementMethod };
      }
    }

    this.audit.record({
      action: 'membership.activated',
      outcome: 'success',
      actorMemberId: member.memberId,
      metadata: {
        paymentReference: payment.reference,
        membershipPaymentStatus: MembershipPaymentStatus.Paid,
        sponsorAssigned: enrolment ? enrolment.sponsorLink !== null : false,
        placementMethod: enrolment?.placementMethod ?? 'NOT_APPLIED',
      },
    });
 return 'applied';
  }

  /** Sponsor eligibility for payment-gated registration: paid + ACTIVE or PENDING_VERIFICATION. */
  isEligibleSponsor(sponsor: MemberDocument): boolean {
    if (!sponsor.referralCode) {
      return false;
    }
    if (![AccountStatus.Active, AccountStatus.PendingVerification].includes(sponsor.status)) {
      return false;
    }
    return sponsor.membershipPaymentStatus === MembershipPaymentStatus.Paid;
  }

  /** Repairs a missing derived eligibility on an already-settled payment (idempotency path). */
  private async ensureEligibility(payment: PaymentDocument): Promise<void> {
    if (payment.paymentType !== PaymentType.MembershipRegistration) {
      return;
    }
    const member = await this.members.findById(String(payment.memberRef));
    if (member && member.membershipPaymentStatus !== MembershipPaymentStatus.Paid) {
      await this.members.updateMembershipPaymentStatus(String(member._id), MembershipPaymentStatus.Paid);
      this.audit.record({
        action: 'membership.payment_status.repaired',
        outcome: 'success',
        actorMemberId: member.memberId,
        metadata: { membershipPaymentStatus: MembershipPaymentStatus.Paid, paymentReference: payment.reference },
      });
    }
  }

  /** Records the outcome of an ingested webhook event on its event row. */
  async finalizeEvent(
    eventRowId: unknown,
    outcome: PaymentEventOutcome,
    outcomeReason: string | null,
  ): Promise<void> {
    await this.eventModel
      .updateOne({ _id: eventRowId }, { $set: { outcome, outcomeReason } })
      .exec();
  }
}