import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Connection, Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import { CommissionStatus } from '../commissions/enums/commission-status.enum';
import { Commission, CommissionDocument } from '../commissions/schemas/commission.schema';
import { MembersService } from '../members/members.service';
import {
  DistributionEntitlement,
  DistributionEntitlementDocument,
} from '../accounting/schemas/distribution-entitlement.schema';
import { EntitlementStatus } from '../accounting/enums/distribution.enum';
import type {
  AdminListPayoutsQueryDto,
  ListPayoutsQueryDto,
  RecordExternalPayoutDto,
} from './dto/wallet.dto';
import type { PayoutDto, PayoutListResponseDto } from './dto/wallet-response.dto';
import { PayoutStatus } from './enums/payout-status.enum';
import { WalletTransactionType } from './enums/wallet-transaction-type.enum';
import { PayoutRequest, PayoutRequestDocument } from './schemas/payout-request.schema';
import { PayoutRecord, PayoutRecordDocument } from './schemas/payout.schema';
import { paged, toPayoutDto } from './wallet.mapper';
import { WalletsService } from './wallets.service';
import {
  generatePayoutReference,
  payoutReservationKey,
  payoutSettlementKey,
} from './util/wallet-reference.util';

/**
 * Payout infrastructure (Phase 7).
 *
 * No bank or payment provider is integrated and the withdrawal policy
 * (minimum/maximum amounts, fees, frequency, timelines, verification
 * requirements, payout methods) has not been approved, so the payout-request
 * workflow is disabled. What is supported is the administrative recording of
 * an externally settled payout: it reserves and settles the amount against the
 * member wallet in one transaction, is idempotent on the settlement reference
 * (unique index) and can be allocated to specific APPROVED commissions, which
 * is what allows a commission to be marked PAID later without double counting.
 */
@Injectable()
export class PayoutsService {
  private readonly logger = new Logger(PayoutsService.name);

  constructor(
    @InjectModel(PayoutRecord.name)
    private readonly payoutModel: Model<PayoutRecordDocument>,
    @InjectModel(PayoutRequest.name)
    private readonly requestModel: Model<PayoutRequestDocument>,
    @InjectModel(Commission.name)
    private readonly commissionModel: Model<CommissionDocument>,
  @InjectModel(DistributionEntitlement.name)
  private readonly entitlementModel: Model<DistributionEntitlementDocument>,
    private readonly wallets: WalletsService,
    private readonly members: MembersService,
    private readonly audit: AuditService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  /**
   * Payout request workflow — intentionally disabled until the withdrawal
   * policy is explicitly configured. Kept as the integration point for the
   * future workflow; no endpoint exposes it.
   */
  async requestPayout(_member: AuthenticatedMember): Promise<never> {
    throw new AppException(
      'PAYOUT_POLICY_NOT_CONFIGURED',
      'The payout request workflow is disabled until the withdrawal policy is approved',
      HttpStatus.CONFLICT,
    );
  }

  /**
   * Records an externally settled payout. In one MongoDB transaction it moves
   * the amount from available to reserved (`PAYOUT_RESERVATION`), then from
   * reserved to debited (`PAYOUT_SETTLEMENT`), links any named commissions and
   * writes the payout record. A failure anywhere leaves no partial financial
   * state.
   */
  async recordExternalSettlement(
    actor: AuthenticatedMember,
    dto: RecordExternalPayoutDto,
  ): Promise<PayoutDto> {
    const settlementReference = dto.settlementReference?.trim().toUpperCase();
    if (!settlementReference) {
      throw new AppException(
        'SETTLEMENT_REFERENCE_REQUIRED',
        'A settlement reference is required to record a payout',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!Number.isInteger(dto.amountMinor) || dto.amountMinor <= 0) {
      throw new AppException(
        'INVALID_WALLET_AMOUNT',
        'Payout amounts must be positive integers in minor units',
        HttpStatus.BAD_REQUEST,
      );
    }
    const currency = (dto.currency ?? 'USD').trim().toUpperCase();
    const settlementDate = new Date(dto.settlementDate);
    if (Number.isNaN(settlementDate.getTime())) {
      throw new AppException(
        'INVALID_SETTLEMENT_DATE',
        'settlementDate must be a valid ISO-8601 date',
        HttpStatus.BAD_REQUEST,
      );
    }
    const commissionReferences = Array.from(
      new Set((dto.commissionReferences ?? []).map((ref) => ref.trim().toUpperCase()).filter(Boolean)),
    );
 const entitlementReferences = Array.from(
  new Set(
    (dto.distributionEntitlementReferences ?? [])
      .map((ref) => ref.trim().toUpperCase())
      .filter(Boolean),
  ),
 );
    const member = await this.members.findByIdentifier(dto.memberId.trim());
    if (!member) {
      throw new AppException('MEMBER_NOT_FOUND', 'Member not found', HttpStatus.NOT_FOUND);
    }
    const description = dto.description?.trim() || `External payout settlement ${settlementReference}`;

    const session = await this.connection.startSession();
    try {
      let payout: PayoutRecordDocument | null = null;
      await session.withTransaction(async () => {
        const duplicate = await this.payoutModel
          .findOne({ settlementReference })
          .session(session)
          .exec();
        if (duplicate) {
          throw new AppException(
            'DUPLICATE_SETTLEMENT_REFERENCE',
            `Settlement reference ${settlementReference} has already been recorded`,
            HttpStatus.CONFLICT,
          );
        }

        const wallet = await this.wallets.ensureWallet(
          { memberId: member.memberId, memberRef: member._id },
          currency,
          session,
        );

    let totalCommissionMinor = 0;
        if (commissionReferences.length > 0) {
          const commissions = await this.commissionModel
            .find({ reference: { $in: commissionReferences } })
            .session(session)
            .exec();
          if (commissions.length !== commissionReferences.length) {
            throw new AppException(
              'COMMISSION_NOT_FOUND',
              'One or more commission references were not found',
              HttpStatus.NOT_FOUND,
            );
          }
          for (const commission of commissions) {
            if (commission.beneficiaryMemberId !== member.memberId) {
              throw new AppException(
                'COMMISSION_BENEFICIARY_MISMATCH',
                `Commission ${commission.reference} does not belong to member ${member.memberId}`,
                HttpStatus.CONFLICT,
              );
            }
            if (commission.currency !== currency) {
              throw new AppException(
                'COMMISSION_CURRENCY_MISMATCH',
                `Commission ${commission.reference} currency does not match the payout`,
                HttpStatus.CONFLICT,
              );
            }
            if (commission.status !== CommissionStatus.Approved) {
              throw new AppException(
                'COMMISSION_NOT_APPROVED',
                `Commission ${commission.reference} is ${commission.status}; only APPROVED commissions can be settled`,
                HttpStatus.CONFLICT,
              );
            }
            if (commission.payoutReference) {
              throw new AppException(
                'COMMISSION_ALREADY_ALLOCATED',
                `Commission ${commission.reference} is already allocated to payout ${commission.payoutReference}`,
                HttpStatus.CONFLICT,
              );
            }
            totalCommissionMinor += commission.commissionAmountMinor;
          }
          if (totalCommissionMinor > dto.amountMinor) {
            throw new AppException(
              'PAYOUT_AMOUNT_TOO_LOW',
              'The payout amount does not cover the allocated commissions',
              HttpStatus.CONFLICT,
            );
          }
        }

 let totalEntitlementMinor = 0;
 if (entitlementReferences.length > 0) {
  const entitlements = await this.entitlementModel
  .find({ reference: { $in: entitlementReferences } })
  .session(session)
  .exec();
  if (entitlements.length !== entitlementReferences.length) {
  throw new AppException(
  'ENTITLEMENT_NOT_FOUND',
  'One or more distribution entitlement references were not found',
  HttpStatus.NOT_FOUND,
  );
  }
  for (const entitlement of entitlements) {
  if (entitlement.memberId !== member.memberId) {
  throw new AppException(
  'ENTITLEMENT_BENEFICIARY_MISMATCH',
  `Entitlement ${entitlement.reference} does not belong to member ${member.memberId}`,
  HttpStatus.CONFLICT,
  );
  }
  if (entitlement.currency !== currency) {
  throw new AppException(
  'ENTITLEMENT_CURRENCY_MISMATCH',
  `Entitlement ${entitlement.reference} currency does not match the payout`,
  HttpStatus.CONFLICT,
  );
  }
  if (entitlement.status !== EntitlementStatus.Credited) {
  throw new AppException(
  'ENTITLEMENT_NOT_CREDITED',
  `Entitlement ${entitlement.reference} is ${entitlement.status}; only CREDITED entitlements can be settled`,
  HttpStatus.CONFLICT,
  );
  }
  if (entitlement.payoutReference) {
  throw new AppException(
  'ENTITLEMENT_ALREADY_SETTLED',
  `Entitlement ${entitlement.reference} is already settled by payout ${entitlement.payoutReference}`,
  HttpStatus.CONFLICT,
  );
  }
  totalEntitlementMinor += entitlement.amountMinor;
  }
  if (totalCommissionMinor + totalEntitlementMinor > dto.amountMinor) {
  throw new AppException(
  'PAYOUT_AMOUNT_TOO_LOW',
  'The payout amount does not cover the allocated commissions and entitlements',
  HttpStatus.CONFLICT,
  );
  }
 }

        const reference = generatePayoutReference();
        const reservation = await this.wallets.appendLedgerEntry(
          {
            wallet,
            type: WalletTransactionType.PayoutReservation,
            amountMinor: dto.amountMinor,
            sourceType: 'PAYOUT',
            sourceReference: reference,
            idempotencyKey: payoutReservationKey(reference),
            description: `Reservation for payout ${reference}`,
            actorMemberId: actor.memberId,
            actorRole: actor.role,
            metadata: {
              payoutReference: reference,
              settlementReference,
              memberId: member.memberId,
            },
          },
          session,
        );
        const settlement = await this.wallets.appendLedgerEntry(
          {
            wallet,
            type: WalletTransactionType.PayoutSettlement,
            amountMinor: dto.amountMinor,
            sourceType: 'PAYOUT',
            sourceReference: reference,
            idempotencyKey: payoutSettlementKey(reference),
            description: `Settlement of payout ${reference} (${settlementReference})`,
            actorMemberId: actor.memberId,
            actorRole: actor.role,
            metadata: {
              payoutReference: reference,
              settlementReference,
              settlementDate: settlementDate.toISOString(),
            },
          },
          session,
        );

        for (const commissionReference of commissionReferences) {
          const allocated = await this.commissionModel
            .updateOne(
              {
                reference: commissionReference,
                status: CommissionStatus.Approved,
                payoutReference: null,
              },
              { $set: { payoutReference: reference, payoutAllocatedAt: settlementDate } },
              { session },
            )
            .exec();
          if (allocated.modifiedCount !== 1) {
            throw new AppException(
              'COMMISSION_ALREADY_ALLOCATED',
              `Commission ${commissionReference} could not be allocated to the payout`,
              HttpStatus.CONFLICT,
            );
          }
        }

        const [created] = await this.payoutModel.create(
          [
            {
              reference,
              settlementReference,
              memberId: member.memberId,
              memberRef: member._id,
              walletReference: wallet.reference,
              walletRef: wallet._id,
              amountMinor: dto.amountMinor,
              currency,
              status: PayoutStatus.Settled,
              settlementDate,
              recordedBy: actor.memberId,
              description,
              reservationTransactionReference: reservation.reference,
              settlementTransactionReference: settlement.reference,
              commissionReferences,
  distributionEntitlementReferences: entitlementReferences,
              metadata: null,
            },
          ],
          { session },
        );
        payout = created;

  for (const entitlementReference of entitlementReferences) {
  const settled = await this.entitlementModel
  .updateOne(
  {
  reference: entitlementReference,
  status: EntitlementStatus.Credited,
  payoutReference: null,
  },
  { $set: { payoutReference: reference, status: EntitlementStatus.Settled } },
  { session },
  )
  .exec();
  if (settled.modifiedCount !== 1) {
  throw new AppException(
  'ENTITLEMENT_ALREADY_SETTLED',
  `Entitlement ${entitlementReference} could not be settled by the payout`,
  HttpStatus.CONFLICT,
  );
  }
  }
      });
      const result = payout as PayoutRecordDocument | null;
      if (!result) {
        throw new AppException(
          'PAYOUT_NOT_RECORDED',
          'The payout was not recorded',
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
      this.audit.record({
        action: 'payout.settlement.recorded',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        targetMemberId: result.memberId,
        metadata: {
          payoutReference: result.reference,
          settlementReference: result.settlementReference,
          amountMinor: result.amountMinor,
          currency: result.currency,
          commissionReferences: result.commissionReferences.join(','),
  entitlementReferences: (result.distributionEntitlementReferences ?? []).join(','),
        },
      });
	await this.audit.recordFinancial({
	module: 'wallets',
	entityType: 'PAYOUT',
	entityReference: result.reference,
	eventType: 'payout.settlement.recorded',
	outcome: 'success',
	actorMemberId: actor.memberId,
	actorRole: actor.role,
	sourceReference: result.settlementReference,
	newState: {
	status: result.status,
	amountMinor: result.amountMinor,
	currency: result.currency,
	settlementDate: result.settlementDate,
	},
	relatedReferences: [
	...result.commissionReferences,
	...(result.distributionEntitlementReferences ?? []),
	],
	metadata: { memberId: result.memberId },
	});
      return toPayoutDto(result, { includeAudit: true });
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }
      this.logger.error(`Payout recording failed for ${settlementReference}: ${(error as Error).message}`);
      throw new AppException(
        'PAYOUT_NOT_RECORDED',
        'The payout could not be recorded; no change was kept',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    } finally {
      await session.endSession();
    }
  }

  /** Looks up a settled payout by its unique settlement reference. */
  async findBySettlementReference(
    settlementReference: string,
    session?: ClientSession,
  ): Promise<PayoutRecordDocument | null> {
    return this.payoutModel
      .findOne({ settlementReference: settlementReference.trim().toUpperCase() })
      .session(session ?? null)
      .exec();
  }

  // ---- Queries -----------------------------------------------------------

  async listOwnPayouts(
    member: AuthenticatedMember,
    query: ListPayoutsQueryDto,
  ): Promise<PayoutListResponseDto> {
    return this.queryPayouts(
      { ...this.dateFilter(query), memberId: member.memberId },
      query.page ?? 1,
      query.limit ?? 20,
      false,
    );
  }

  async adminListPayouts(query: AdminListPayoutsQueryDto): Promise<PayoutListResponseDto> {
    const filter: Record<string, unknown> = this.dateFilter(query);
    if (query.member?.trim()) filter.memberId = query.member.trim();
    if (query.currency?.trim()) filter.currency = query.currency.trim().toUpperCase();
    return this.queryPayouts(filter, query.page ?? 1, query.limit ?? 20, true);
  }

  async adminGetPayout(reference: string): Promise<PayoutDto> {
    const doc = await this.payoutModel
      .findOne({ reference: reference.trim().toUpperCase() })
      .exec();
    if (!doc) {
      throw new AppException('PAYOUT_NOT_FOUND', 'Payout not found', HttpStatus.NOT_FOUND);
    }
    return toPayoutDto(doc, { includeAudit: true });
  }

  private dateFilter(query: ListPayoutsQueryDto): Record<string, unknown> {
    const filter: Record<string, unknown> = {};
    if (query.from || query.to) {
      const createdAt: Record<string, Date> = {};
      if (query.from) createdAt.$gte = new Date(query.from);
      if (query.to) createdAt.$lte = new Date(query.to);
      filter.createdAt = createdAt;
    }
    return filter;
  }

  private async queryPayouts(
    filter: Record<string, unknown>,
    page: number,
    limit: number,
    includeAudit: boolean,
  ): Promise<PayoutListResponseDto> {
    const [items, total] = await Promise.all([
      this.payoutModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.payoutModel.countDocuments(filter).exec(),
    ]);
    return paged(
      items.map((item) => toPayoutDto(item, { includeAudit })),
      total,
      page,
      limit,
    );
  }
}