import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { ClientSession, Connection, Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import { MembersService } from '../members/members.service';
import { WalletsService } from '../wallets/wallets.service';
import { paged, toBatchDto } from './accounting.mapper';
import type { CancelBatchDto, CreateBatchDto, ListBatchesQueryDto } from './dto/accounting.dto';
import type {
  DistributionBatchDto,
  DistributionBatchListResponseDto,
} from './dto/accounting-response.dto';
import { AccountingPeriodStatus } from './enums/accounting-period.enum';
import {
  DistributionBatchStatus,
  DistributionPolicyStatus,
  EntitlementStatus,
  SUPPORTED_ALLOCATION_METHODS,
  WalletCreditTiming,
} from './enums/distribution.enum';
import { FinancialEntryStatus } from './enums/financial-entry.enum';
import { AllocationStatus } from './enums/project.enum';
import { PoliciesService } from './policies.service';
import { PerformanceService } from './performance.service';
import { PeriodsService } from './periods.service';
import { ProjectsService } from './projects.service';
import { AllocationPlanEntry, DistributionBatch, DistributionBatchDocument } from './schemas/distribution-batch.schema';
import {
  DistributionEntitlement,
  DistributionEntitlementDocument,
} from './schemas/distribution-entitlement.schema';
import { InvestmentAllocation, InvestmentAllocationDocument } from './schemas/investment-allocation.schema';
import { ProjectFinancialEntry, ProjectFinancialEntryDocument } from './schemas/project-financial-entry.schema';
import {
  generateDistributionBatchReference,
  generateEntitlementReference,
} from './util/accounting-reference.util';
import {
  computeDistributableAmount,
  distributeProRata,
  wholeDaysBetween,
} from './util/accounting-math.util';

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;

/**
 * Quarterly distribution batches (Phase 8). A batch is only calculated when an
 * ACTIVE, valid, applicable policy exists and its snapshot is current and
 * fully verified. Member entitlements (and optional wallet credits) are only
 * written in the single approval transaction.
 */
@Injectable()
export class BatchesService {
  private readonly logger = new Logger(BatchesService.name);

  constructor(
    @InjectModel(DistributionBatch.name)
    private readonly batchModel: Model<DistributionBatchDocument>,
    @InjectModel(DistributionEntitlement.name)
    private readonly entitlementModel: Model<DistributionEntitlementDocument>,
    @InjectModel(InvestmentAllocation.name)
    private readonly allocationModel: Model<InvestmentAllocationDocument>,
    @InjectModel(ProjectFinancialEntry.name)
    private readonly entryModel: Model<ProjectFinancialEntryDocument>,
    private readonly projects: ProjectsService,
    private readonly periods: PeriodsService,
    private readonly performance: PerformanceService,
    private readonly policies: PoliciesService,
    private readonly members: MembersService,
    private readonly wallets: WalletsService,
    private readonly audit: AuditService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async create(actor: AuthenticatedMember, dto: CreateBatchDto): Promise<DistributionBatchDto> {
    const project = await this.projects.requireProject(dto.projectReference);
    const period = await this.periods.requirePeriod(dto.periodReference);
    const snapshot = await this.performance.requireSnapshot(dto.performanceSnapshotReference);
    if (snapshot.projectReference !== project.reference || snapshot.periodReference !== period.reference) {
      throw new AppException(
        'SNAPSHOT_MISMATCH',
        'The performance snapshot does not belong to the project and period',
        HttpStatus.BAD_REQUEST,
      );
    }
    const policy = await this.policies.requirePolicy(dto.policyVersion);
    if (policy.currency !== project.currency || snapshot.currency !== project.currency) {
      throw new AppException('BATCH_CURRENCY_MISMATCH', 'Project, snapshot and policy currencies must match', HttpStatus.CONFLICT);
    }
    const duplicate = await this.batchModel
      .findOne({
        projectReference: project.reference,
        periodReference: period.reference,
        policyVersion: policy.version,
      })
      .exec();
    if (duplicate) {
      throw new AppException(
        'DUPLICATE_BATCH',
        `A distribution batch ${duplicate.reference} already exists for this project, period and policy version`,
        HttpStatus.CONFLICT,
      );
    }
    const doc = await this.batchModel.create({
      reference: generateDistributionBatchReference(),
      projectReference: project.reference,
      periodReference: period.reference,
      cycleId: dto.cycleId?.trim().toUpperCase() || null,
      performanceSnapshotReference: snapshot.reference,
      policyVersion: policy.version,
      currency: project.currency,
      totalVerifiedRealizedResultMinor: 0,
      approvedReservesMinor: 0,
      approvedDeductionsMinor: 0,
      totalDistributableAmountMinor: 0,
      totalAllocatedMinor: 0,
      remainingUnallocatedMinor: 0,
      eligibleInvestmentCount: 0,
      entitlementCount: 0,
      allocationMethod: policy.allocationMethod,
      walletCreditTiming: policy.walletCreditTiming,
      allocationPlan: [],
      status: DistributionBatchStatus.Draft,
      createdBy: actor.memberId,
    });
    this.audit.record({
      action: 'distribution.batch.created',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: { batchReference: doc.reference, projectReference: doc.projectReference, periodReference: doc.periodReference },
    });
	await this.audit.recordFinancial({
	module: 'accounting',
	entityType: 'DISTRIBUTION_BATCH',
	entityReference: doc.reference,
	eventType: 'distribution.batch.created',
	outcome: 'success',
	actorMemberId: actor.memberId,
	actorRole: actor.role,
	newState: { status: doc.status },
	relatedReferences: [doc.projectReference, doc.periodReference],
	});
    return toBatchDto(doc, true);
  }

  async calculate(actor: AuthenticatedMember, reference: string): Promise<DistributionBatchDto> {
    const session = await this.connection.startSession();
    try {
      let result: DistributionBatchDocument | null = null;
      await session.withTransaction(async () => {
        const batch = await this.requireBatch(reference, session);
        if (batch.status !== DistributionBatchStatus.Draft) {
          throw new AppException('BATCH_NOT_CALCULABLE', `Batch ${batch.reference} is ${batch.status}`, HttpStatus.CONFLICT);
        }
        const project = await this.projects.requireProject(batch.projectReference);
        const period = await this.periods.requirePeriod(batch.periodReference, session);
        if (
          period.status !== AccountingPeriodStatus.Open &&
          period.status !== AccountingPeriodStatus.UnderReview &&
          period.status !== AccountingPeriodStatus.Closed
        ) {
          throw new AppException('PERIOD_NOT_READY_FOR_DISTRIBUTION', `Period ${period.reference} is ${period.status}`, HttpStatus.CONFLICT);
        }
        const snapshot = await this.performance.requireSnapshot(batch.performanceSnapshotReference);
        const policy = await this.policies.requirePolicy(batch.policyVersion);
        if (policy.status !== DistributionPolicyStatus.Active) {
          throw new AppException('POLICY_NOT_ACTIVE', 'The distribution policy version is not ACTIVE', HttpStatus.CONFLICT);
        }
        if (!this.policies.isApplicableToProject(policy, project, period.endDate)) {
          throw new AppException('POLICY_NOT_APPLICABLE', 'The active policy does not apply to this project', HttpStatus.CONFLICT);
        }
        if (!SUPPORTED_ALLOCATION_METHODS.includes(policy.allocationMethod)) {
          throw new AppException('POLICY_METHOD_NOT_SUPPORTED', `Allocation method ${policy.allocationMethod} is not supported`, HttpStatus.CONFLICT);
        }
        await this.assertSnapshotCurrent(batch, snapshot.financialEntryReferences, session);

        const totals = {
          net: snapshot.netRealizedResultMinor,
          releases: snapshot.reserveReleasesMinor,
          allocations: snapshot.reserveAllocationsMinor,
        };
        const distributable = computeDistributableAmount(totals.net, totals.releases, totals.allocations, {
          reserveBps: policy.reserveBps,
          deductionBps: policy.deductionBps,
          capMinor: policy.capMinor,
        });
        if (distributable <= 0) {
          throw new AppException('DISTRIBUTABLE_AMOUNT_NOT_POSITIVE', 'The verified distributable amount is not positive', HttpStatus.CONFLICT);
        }
        const base = Math.max(0, totals.net + totals.releases - totals.allocations);
        const reserveMinor = Math.trunc((base * policy.reserveBps) / 10_000);
        const deductionMinor = Math.trunc((base * policy.deductionBps) / 10_000);

        const allocations = await this.allocationModel
          .find({
            projectReference: project.reference,
            status: AllocationStatus.Active,
            currency: project.currency,
            allocationDate: { $lte: period.endDate },
          })
          .session(session)
          .exec();
        const eligible = allocations.filter((allocation) => {
          if ((policy.eligiblePackages ?? []).length > 0) {
            if (!allocation.packageId || !policy.eligiblePackages.includes(allocation.packageId)) return false;
          }
          if (policy.minHoldingDays !== null && policy.minHoldingDays !== undefined) {
            if (wholeDaysBetween(allocation.allocationDate, period.endDate) < policy.minHoldingDays) return false;
          }
          return true;
        });
        if (eligible.length === 0) {
          throw new AppException('NO_ELIGIBLE_INVESTMENTS', 'No eligible allocations qualify for this distribution', HttpStatus.CONFLICT);
        }

        const grouped = new Map<string, { capitalMinor: number; investmentRefs: Set<string>; allocationRefs: string[] }>();
        for (const allocation of eligible) {
          const bucket = grouped.get(allocation.memberId) ?? {
            capitalMinor: 0,
            investmentRefs: new Set<string>(),
            allocationRefs: [],
          };
          bucket.capitalMinor += allocation.amountMinor;
          bucket.investmentRefs.add(allocation.investmentReference);
          bucket.allocationRefs.push(allocation.reference);
          grouped.set(allocation.memberId, bucket);
        }
        const participants = [...grouped.entries()]
          .map(([key, value]) => ({ key, weight: value.capitalMinor }))
          .sort((a, b) => a.key.localeCompare(b.key));
        const shares = distributeProRata(distributable, participants);
        const plan: AllocationPlanEntry[] = [];
        for (const participant of participants) {
          const amountMinor = shares.get(participant.key) ?? 0;
          if (amountMinor <= 0) continue;
          const member = await this.members.findByIdentifier(participant.key);
          if (!member) {
            throw new AppException('MEMBER_NOT_FOUND', `Member ${participant.key} was not found`, HttpStatus.CONFLICT);
          }
          const bucket = grouped.get(participant.key)!;
          plan.push({
            memberId: participant.key,
            memberRef: String(member._id),
            eligibleCapitalMinor: bucket.capitalMinor,
            amountMinor,
            investmentReferences: [...bucket.investmentRefs].sort(),
            allocationReferences: [...bucket.allocationRefs].sort(),
          });
        }
        const totalAllocated = plan.reduce((sum, entry) => sum + entry.amountMinor, 0);
        const updated = await this.batchModel
          .findOneAndUpdate(
            { _id: batch._id, status: DistributionBatchStatus.Draft },
            {
              $set: {
                status: DistributionBatchStatus.Calculated,
                calculatedBy: actor.memberId,
                calculatedAt: new Date(),
                totalVerifiedRealizedResultMinor: snapshot.netRealizedResultMinor,
                approvedReservesMinor: reserveMinor,
                approvedDeductionsMinor: deductionMinor,
                totalDistributableAmountMinor: distributable,
                totalAllocatedMinor: totalAllocated,
                remainingUnallocatedMinor: distributable - totalAllocated,
                eligibleInvestmentCount: eligible.length,
                entitlementCount: plan.length,
                allocationMethod: policy.allocationMethod,
                walletCreditTiming: policy.walletCreditTiming,
                allocationPlan: plan,
              },
            },
            { new: true, session },
          )
          .exec();
        if (!updated) {
          throw new AppException('BATCH_STATUS_CONFLICT', 'Batch status changed concurrently', HttpStatus.CONFLICT);
        }
        result = updated;
      });
      const saved = result as DistributionBatchDocument | null;
      if (!saved) {
        throw new AppException('BATCH_NOT_CALCULATED', 'The batch could not be calculated', HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.audit.record({
        action: 'distribution.batch.calculated',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        metadata: {
          batchReference: saved.reference,
          totalDistributableAmountMinor: saved.totalDistributableAmountMinor,
          totalAllocatedMinor: saved.totalAllocatedMinor,
        },
      });
	await this.audit.recordFinancial({
	module: 'accounting',
	entityType: 'DISTRIBUTION_BATCH',
	entityReference: saved.reference,
	eventType: 'distribution.batch.calculated',
	outcome: 'success',
	actorMemberId: actor.memberId,
	actorRole: actor.role,
	previousState: { status: DistributionBatchStatus.Draft },
	newState: {
	status: saved.status,
	totalDistributableAmountMinor: saved.totalDistributableAmountMinor,
	totalAllocatedMinor: saved.totalAllocatedMinor,
	entitlementCount: saved.entitlementCount,
	},
	relatedReferences: [saved.projectReference, saved.periodReference],
	});
      return toBatchDto(saved, true);
    } catch (error) {
      if (error instanceof AppException) throw error;
      this.logger.error(`Batch calculation failed: ${(error as Error).message}`);
      throw new AppException('BATCH_NOT_CALCULATED', 'The batch could not be calculated; no change was kept', HttpStatus.SERVICE_UNAVAILABLE);
    } finally {
      await session.endSession();
    }
  }

  async submitForReview(actor: AuthenticatedMember, reference: string): Promise<DistributionBatchDto> {
    const session = await this.connection.startSession();
    try {
      let result: DistributionBatchDocument | null = null;
      await session.withTransaction(async () => {
        const batch = await this.requireBatch(reference, session);
        if (batch.status === DistributionBatchStatus.UnderReview) {
          result = batch;
          return;
        }
        if (batch.status !== DistributionBatchStatus.Calculated) {
          throw new AppException('BATCH_NOT_SUBMITTABLE', `Batch ${batch.reference} is ${batch.status} and cannot be submitted for review`, HttpStatus.CONFLICT);
        }
        const updated = await this.batchModel
          .findOneAndUpdate(
            { _id: batch._id, status: DistributionBatchStatus.Calculated },
            {
              $set: {
                status: DistributionBatchStatus.UnderReview,
                submittedBy: actor.memberId,
                submittedAt: new Date(),
              },
            },
            { new: true, session },
          )
          .exec();
        if (!updated) {
          throw new AppException('BATCH_STATUS_CONFLICT', 'Batch status changed concurrently', HttpStatus.CONFLICT);
        }
        result = updated;
      });
      const saved = result as DistributionBatchDocument | null;
      if (!saved) {
        throw new AppException('BATCH_NOT_SUBMITTED', 'The batch could not be submitted', HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.audit.record({
        action: 'distribution.batch.submitted_for_review',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        metadata: { batchReference: saved.reference },
      });
      return toBatchDto(saved, true);
    } finally {
      await session.endSession();
    }
  }

  private async assertSnapshotCurrent(
    batch: DistributionBatchDocument,
    snapshotEntryReferences: string[],
    session: ClientSession,
  ): Promise<void> {
    const latest = await this.performance.latest(batch.projectReference, batch.periodReference);
    if (!latest || latest.reference !== batch.performanceSnapshotReference) {
      throw new AppException(
        'SNAPSHOT_STALE',
        'A newer performance calculation exists; create a new batch from the latest snapshot',
        HttpStatus.CONFLICT,
      );
    }
    const approved = await this.entryModel
      .find({
        projectReference: batch.projectReference,
        periodReference: batch.periodReference,
        status: FinancialEntryStatus.Approved,
      })
      .session(session)
      .exec();
    const expected = [...snapshotEntryReferences].sort();
    const actual = approved.map((entry) => entry.reference).sort();
    if (expected.length !== actual.length || expected.some((ref, index) => ref !== actual[index])) {
      throw new AppException(
        'SNAPSHOT_STALE',
        'Approved financial entries changed since the snapshot was calculated',
        HttpStatus.CONFLICT,
      );
    }
  }

  async requireBatch(reference: string, session?: ClientSession): Promise<DistributionBatchDocument> {
    const batch = await this.batchModel
      .findOne({ reference: reference.trim().toUpperCase() })
      .session(session ?? null)
      .exec();
    if (!batch) {
      throw new AppException('BATCH_NOT_FOUND', 'Distribution batch not found', HttpStatus.NOT_FOUND);
    }
    return batch;
  }

  async list(query: ListBatchesQueryDto): Promise<DistributionBatchListResponseDto> {
    const filter: Record<string, unknown> = {};
    if (query.project?.trim()) filter.projectReference = query.project.trim().toUpperCase();
    if (query.period?.trim()) filter.periodReference = query.period.trim().toUpperCase();
    if (query.status) filter.status = query.status;
    if (query.policyVersion?.trim()) filter.policyVersion = query.policyVersion.trim().toUpperCase();
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [items, total] = await Promise.all([
      this.batchModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).exec(),
      this.batchModel.countDocuments(filter).exec(),
    ]);
    return paged(items.map((item) => toBatchDto(item, true)), total, page, limit);
  }

  async get(reference: string): Promise<DistributionBatchDto> {
    return toBatchDto(await this.requireBatch(reference), true);
  }

  async approve(actor: AuthenticatedMember, reference: string): Promise<DistributionBatchDto> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const existing = await this.requireBatch(reference).catch(() => null);
      if (existing && existing.status === DistributionBatchStatus.Approved) {
        return toBatchDto(existing, true);
      }
      const session = await this.connection.startSession();
      try {
        let result: DistributionBatchDocument | null = null;
        let alreadyApproved = false;
        await session.withTransaction(async () => {
          const batch = await this.requireBatch(reference, session);
          if (batch.status === DistributionBatchStatus.Approved) {
            result = batch;
            alreadyApproved = true;
            return;
          }
          if (batch.status !== DistributionBatchStatus.UnderReview) {
            throw new AppException('BATCH_NOT_APPROVABLE', `Batch ${batch.reference} is ${batch.status}; only UNDER_REVIEW batches can be approved`, HttpStatus.CONFLICT);
          }
          const project = await this.projects.requireProject(batch.projectReference);
          const period = await this.periods.requirePeriod(batch.periodReference, session);
          const snapshot = await this.performance.requireSnapshot(batch.performanceSnapshotReference);
          const policy = await this.policies.requirePolicy(batch.policyVersion);
          if (policy.status !== DistributionPolicyStatus.Active) {
            throw new AppException('POLICY_NOT_ACTIVE', 'The distribution policy is no longer ACTIVE', HttpStatus.CONFLICT);
          }
          if (!this.policies.isApplicableToProject(policy, project, period.endDate)) {
            throw new AppException('POLICY_NOT_APPLICABLE', 'The policy no longer applies to this project', HttpStatus.CONFLICT);
          }
          await this.assertSnapshotCurrent(batch, snapshot.financialEntryReferences, session);
          const verified = await this.entryModel
            .countDocuments({
              projectReference: batch.projectReference,
              periodReference: batch.periodReference,
              status: { $ne: FinancialEntryStatus.Approved },
              recordedAt: { $lte: batch.calculatedAt ?? new Date() },
            })
            .session(session)
            .exec();
          if (verified > 0) {
            throw new AppException('BATCH_INPUTS_UNVERIFIED', 'Unverified financial inputs exist for this batch', HttpStatus.CONFLICT);
          }
          const now = new Date();
          const updated = await this.batchModel
            .findOneAndUpdate(
              { _id: batch._id, status: DistributionBatchStatus.UnderReview },
              { $set: { status: DistributionBatchStatus.Approved, approvedBy: actor.memberId, approvedAt: now } },
              { new: true, session },
            )
            .exec();
          if (!updated) {
            throw new AppException('BATCH_NOT_APPROVABLE', 'Batch status changed concurrently', HttpStatus.CONFLICT);
          }
          const plan = batch.allocationPlan ?? [];
          const credit = batch.walletCreditTiming === WalletCreditTiming.OnApproval;
          for (const entry of plan) {
            const entitlementReference = generateEntitlementReference();
            let status: EntitlementStatus = EntitlementStatus.Approved;
            let walletTransactionReference: string | null = null;
            if (credit) {
              const tx = await this.wallets.creditDistributionEntitlement(
                session,
                {
                  entitlementReference,
                  batchReference: batch.reference,
                  projectReference: batch.projectReference,
                  memberId: entry.memberId,
                  memberRef: new Types.ObjectId(entry.memberRef),
                  amountMinor: entry.amountMinor,
                  currency: batch.currency,
                  investmentReferences: entry.investmentReferences,
                },
                actor,
                now,
              );
              status = EntitlementStatus.Credited;
              walletTransactionReference = tx.reference;
            }
            await this.entitlementModel.create(
              [
                {
                  reference: entitlementReference,
                  batchReference: batch.reference,
                  projectReference: batch.projectReference,
                  periodReference: batch.periodReference,
                  policyVersion: batch.policyVersion,
                  memberId: entry.memberId,
                  memberRef: new Types.ObjectId(entry.memberRef),
                  investmentReferences: entry.investmentReferences,
                  allocationReferences: entry.allocationReferences,
                  originalEligibleCapitalMinor: entry.eligibleCapitalMinor,
                  allocationBasis: batch.allocationMethod,
                  amountMinor: entry.amountMinor,
                  currency: batch.currency,
                  status,
                  walletTransactionReference,
                  payoutReference: null,
                  createdBy: actor.memberId,
                },
              ],
              { session },
            );
          }
          result = updated;
        });
        const saved = result as DistributionBatchDocument | null;
        if (!saved) {
          throw new AppException('BATCH_NOT_APPROVED', 'The batch could not be approved', HttpStatus.SERVICE_UNAVAILABLE);
        }
        if (!alreadyApproved) {
          this.audit.record({
            action: 'distribution.batch.approved',
            outcome: 'success',
            actorMemberId: actor.memberId,
            actorRole: actor.role,
            metadata: {
              batchReference: saved.reference,
              entitlementCount: saved.entitlementCount,
              totalAllocatedMinor: saved.totalAllocatedMinor,
              walletCreditTiming: saved.walletCreditTiming,
            },
          });
	await this.audit.recordFinancial({
	module: 'accounting',
	entityType: 'DISTRIBUTION_BATCH',
	entityReference: saved.reference,
	eventType: 'distribution.batch.approved',
	outcome: 'success',
	actorMemberId: actor.memberId,
	actorRole: actor.role,
	previousState: { status: DistributionBatchStatus.UnderReview },
	newState: {
	status: saved.status,
	entitlementCount: saved.entitlementCount,
	totalAllocatedMinor: saved.totalAllocatedMinor,
	walletCreditTiming: saved.walletCreditTiming,
	},
	relatedReferences: [saved.projectReference, saved.periodReference],
	});
        }
        return toBatchDto(saved, true);
      } catch (error) {
        if (error instanceof AppException) {
          if (error.code === 'BATCH_NOT_APPROVABLE') {
            const fresh = await this.requireBatch(reference).catch(() => null);
            if (fresh && fresh.status === DistributionBatchStatus.Approved) {
              return toBatchDto(fresh, true);
            }
          }
          throw error;
        }
        if (isDuplicateKeyError(error) || attempt < 2) {
          continue;
        }
        this.logger.error(`Batch approval failed for ${reference}: ${(error as Error).message}`);
        throw new AppException('BATCH_NOT_APPROVED', 'The batch could not be approved; no change was kept', HttpStatus.SERVICE_UNAVAILABLE);
      } finally {
        await session.endSession();
      }
    }
    throw new AppException('BATCH_NOT_APPROVED', 'The batch could not be approved', HttpStatus.SERVICE_UNAVAILABLE);
  }

  async cancel(actor: AuthenticatedMember, reference: string, dto: CancelBatchDto): Promise<DistributionBatchDto> {
    const session = await this.connection.startSession();
    try {
      let result: DistributionBatchDocument | null = null;
      await session.withTransaction(async () => {
        const batch = await this.requireBatch(reference, session);
        if (batch.status === DistributionBatchStatus.Cancelled) {
          result = batch;
          return;
        }
        if (batch.status === DistributionBatchStatus.Approved) {
          throw new AppException('BATCH_ALREADY_APPROVED', 'An approved distribution batch cannot be cancelled', HttpStatus.CONFLICT);
        }
        const entitlements = await this.entitlementModel.countDocuments({ batchReference: batch.reference }).session(session).exec();
        if (entitlements > 0) {
          throw new AppException('BATCH_HAS_ENTITLEMENTS', 'The batch already has member entitlements', HttpStatus.CONFLICT);
        }
        const updated = await this.batchModel
          .findOneAndUpdate(
            { _id: batch._id, status: batch.status },
            {
              $set: {
                status: DistributionBatchStatus.Cancelled,
                cancelledBy: actor.memberId,
                cancelledAt: new Date(),
                cancellationReason: dto.reason.trim(),
              },
            },
            { new: true, session },
          )
          .exec();
        if (!updated) {
          throw new AppException('BATCH_STATUS_CONFLICT', 'Batch status changed concurrently', HttpStatus.CONFLICT);
        }
        result = updated;
      });
      const saved = result as DistributionBatchDocument | null;
      if (!saved) {
        throw new AppException('BATCH_NOT_CANCELLED', 'The batch could not be cancelled', HttpStatus.SERVICE_UNAVAILABLE);
      }
      this.audit.record({
        action: 'distribution.batch.cancelled',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        metadata: { batchReference: saved.reference, reason: saved.cancellationReason ?? null },
      });
	await this.audit.recordFinancial({
	module: 'accounting',
	entityType: 'DISTRIBUTION_BATCH',
	entityReference: saved.reference,
	eventType: 'distribution.batch.cancelled',
	outcome: 'success',
	actorMemberId: actor.memberId,
	actorRole: actor.role,
	newState: { status: saved.status },
	reason: saved.cancellationReason ?? null,
	relatedReferences: [saved.projectReference, saved.periodReference],
	});
      return toBatchDto(saved, true);
    } finally {
      await session.endSession();
    }
  }
}