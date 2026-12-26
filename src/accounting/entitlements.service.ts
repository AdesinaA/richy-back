import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Connection, Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import { WalletsService } from '../wallets/wallets.service';
import { paged, toEntitlementDto } from './accounting.mapper';
import type {
  AdminListEntitlementsQueryDto,
  MemberListEntitlementsQueryDto,
} from './dto/accounting.dto';
import type {
  EntitlementDto,
  EntitlementListResponseDto,
} from './dto/accounting-response.dto';
import { DistributionBatchStatus, EntitlementStatus } from './enums/distribution.enum';
import { DistributionBatch, DistributionBatchDocument } from './schemas/distribution-batch.schema';
import {
  DistributionEntitlement,
  DistributionEntitlementDocument,
} from './schemas/distribution-entitlement.schema';

/**
 * Member distribution entitlements (Phase 8). Entitlements are created only
 * inside batch approval. Members can read only their own records and cannot
 * modify them; wallet credits are written atomically with the entitlement
 * status update and are never a payout settlement by themselves.
 */
@Injectable()
export class EntitlementsService {
  constructor(
    @InjectModel(DistributionEntitlement.name)
    private readonly entitlementModel: Model<DistributionEntitlementDocument>,
    @InjectModel(DistributionBatch.name)
    private readonly batchModel: Model<DistributionBatchDocument>,
    private readonly wallets: WalletsService,
    private readonly audit: AuditService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async listOwn(
    member: AuthenticatedMember,
    query: MemberListEntitlementsQueryDto,
  ): Promise<EntitlementListResponseDto> {
    const filter: Record<string, unknown> = { memberId: member.memberId };
    if (query.period?.trim()) filter.periodReference = query.period.trim().toUpperCase();
    if (query.project?.trim()) filter.projectReference = query.project.trim().toUpperCase();
    return this.query(filter, query.page ?? 1, query.limit ?? 20, false);
  }

  async getOwn(member: AuthenticatedMember, reference: string): Promise<EntitlementDto> {
    const doc = await this.entitlementModel
      .findOne({ reference: reference.trim().toUpperCase() })
      .exec();
    if (!doc || doc.memberId !== member.memberId) {
      throw new AppException('ENTITLEMENT_NOT_FOUND', 'Distribution entitlement not found', HttpStatus.NOT_FOUND);
    }
    return toEntitlementDto(doc, false);
  }

  async adminList(query: AdminListEntitlementsQueryDto): Promise<EntitlementListResponseDto> {
    const filter: Record<string, unknown> = {};
    if (query.member?.trim()) filter.memberId = query.member.trim();
    if (query.project?.trim()) filter.projectReference = query.project.trim().toUpperCase();
    if (query.period?.trim()) filter.periodReference = query.period.trim().toUpperCase();
    if (query.batch?.trim()) filter.batchReference = query.batch.trim().toUpperCase();
    if (query.status) filter.status = query.status;
    if (query.currency?.trim()) filter.currency = query.currency.trim().toUpperCase();
    return this.query(filter, query.page ?? 1, query.limit ?? 20, true);
  }

  async adminGet(reference: string): Promise<EntitlementDto> {
    return toEntitlementDto(await this.requireEntitlement(reference), true);
  }

  async credit(actor: AuthenticatedMember, reference: string): Promise<EntitlementDto> {
    const session = await this.connection.startSession();
    try {
      let result: DistributionEntitlementDocument | null = null;
      await session.withTransaction(async () => {
        const entitlement = await this.requireEntitlement(reference, session);
        if (
          entitlement.status === EntitlementStatus.Credited ||
          entitlement.status === EntitlementStatus.Settled
        ) {
          result = entitlement;
          return;
        }
        if (entitlement.status !== EntitlementStatus.Approved) {
          throw new AppException('ENTITLEMENT_NOT_CREDITABLE', `Entitlement ${entitlement.reference} is ${entitlement.status}`, HttpStatus.CONFLICT);
        }
        const batch = await this.batchModel
          .findOne({ reference: entitlement.batchReference })
          .session(session)
          .exec();
        if (!batch || batch.status !== DistributionBatchStatus.Approved) {
          throw new AppException('ENTITLEMENT_BATCH_NOT_APPROVED', 'The distribution batch is not approved', HttpStatus.CONFLICT);
        }
        const tx = await this.wallets.creditDistributionEntitlement(
          session,
          {
            entitlementReference: entitlement.reference,
            batchReference: entitlement.batchReference,
            projectReference: entitlement.projectReference,
            memberId: entitlement.memberId,
            memberRef: entitlement.memberRef,
            amountMinor: entitlement.amountMinor,
            currency: entitlement.currency,
            investmentReferences: entitlement.investmentReferences ?? [],
          },
          actor,
          new Date(),
        );
        const updated = await this.entitlementModel
          .findOneAndUpdate(
            { _id: entitlement._id, status: EntitlementStatus.Approved },
            {
              $set: {
                status: EntitlementStatus.Credited,
                walletTransactionReference: tx.reference,
              },
            },
            { new: true, session },
          )
          .exec();
        if (!updated) {
          throw new AppException('ENTITLEMENT_STATUS_CONFLICT', 'Entitlement status changed concurrently', HttpStatus.CONFLICT);
        }
        result = updated;
      });
      const saved = result as DistributionEntitlementDocument | null;
      if (!saved) {
        throw new AppException('ENTITLEMENT_NOT_CREDITED', 'The entitlement could not be credited', HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.audit.record({
        action: 'distribution.entitlement.credited',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        targetMemberId: saved.memberId,
        metadata: {
          entitlementReference: saved.reference,
          walletTransactionReference: saved.walletTransactionReference ?? null,
          amountMinor: saved.amountMinor,
          currency: saved.currency,
        },
      });
      return toEntitlementDto(saved, true);
    } catch (error) {
      if (error instanceof AppException) throw error;
      throw new AppException('ENTITLEMENT_NOT_CREDITED', 'The entitlement could not be credited; no change was kept', HttpStatus.SERVICE_UNAVAILABLE);
    } finally {
      await session.endSession();
    }
  }

  async requireEntitlement(
    reference: string,
    session?: ClientSession,
  ): Promise<DistributionEntitlementDocument> {
    const doc = await this.entitlementModel
      .findOne({ reference: reference.trim().toUpperCase() })
      .session(session ?? null)
      .exec();
    if (!doc) {
      throw new AppException('ENTITLEMENT_NOT_FOUND', 'Distribution entitlement not found', HttpStatus.NOT_FOUND);
    }
    return doc;
  }

  private async query(
    filter: Record<string, unknown>,
    page: number,
    limit: number,
    includeAudit: boolean,
  ): Promise<EntitlementListResponseDto> {
    const [items, total] = await Promise.all([
      this.entitlementModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).exec(),
      this.entitlementModel.countDocuments(filter).exec(),
    ]);
    return paged(items.map((item) => toEntitlementDto(item, includeAudit)), total, page, limit);
  }
}