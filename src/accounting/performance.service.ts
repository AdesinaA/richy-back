import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import { paged, toPerformanceSnapshotDto } from './accounting.mapper';
import type {
  CalculatePerformanceDto,
  ListPerformanceQueryDto,
} from './dto/accounting.dto';
import type {
  PerformanceComparisonDto,
  PerformanceSnapshotDto,
  PerformanceSnapshotListResponseDto,
} from './dto/accounting-response.dto';
import { FinancialEntryDirection, FinancialEntryStatus, FinancialEntryType } from './enums/financial-entry.enum';
import { PoliciesService } from './policies.service';
import { ProjectsService } from './projects.service';
import { AccountingPeriodDocument } from './schemas/accounting-period.schema';
import { ProjectFinancialEntry, ProjectFinancialEntryDocument } from './schemas/project-financial-entry.schema';
import {
  ProjectPerformanceSnapshot,
  ProjectPerformanceSnapshotDocument,
} from './schemas/project-performance-snapshot.schema';
import { PeriodsService } from './periods.service';
import { generatePerformanceSnapshotReference } from './util/accounting-reference.util';
import {
  computeDistributableAmount,
  computePerformance,
  PerformanceTotals,
} from './util/accounting-math.util';

export const CALCULATION_VERSION = 'PERF-1.0';

const NUMERIC_FIELDS = [
  'openingBalanceMinor',
  'realizedIncomeMinor',
  'realizedDisposalIncomeMinor',
  'operatingExpensesMinor',
  'acquisitionExpensesMinor',
  'otherApprovedExpensesMinor',
  'adjustmentsNetMinor',
  'reserveAllocationsMinor',
  'reserveReleasesMinor',
  'realizedNetOperatingResultMinor',
  'netRealizedResultMinor',
  'closingBalanceMinor',
  'availableForPotentialDistributionMinor',
] as const;

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;

/**
 * Project performance accounting (Phase 8). The calculation is reproducible
 * from the immutable APPROVED financial entries of a project and period.
 * Investment contributions, pending/rejected entries and unrealized asset
 * appreciation are never inputs. Every calculation appends a new snapshot
 * version instead of overwriting history.
 */
@Injectable()
export class PerformanceService {
  private readonly logger = new Logger(PerformanceService.name);

  constructor(
    @InjectModel(ProjectPerformanceSnapshot.name)
    private readonly snapshotModel: Model<ProjectPerformanceSnapshotDocument>,
    @InjectModel(ProjectFinancialEntry.name)
    private readonly entryModel: Model<ProjectFinancialEntryDocument>,
    private readonly projects: ProjectsService,
    private readonly periods: PeriodsService,
    private readonly policies: PoliciesService,
    private readonly audit: AuditService,
  ) {}

  async calculate(actor: AuthenticatedMember, dto: CalculatePerformanceDto): Promise<PerformanceSnapshotDto> {
    const project = await this.projects.requireProject(dto.projectReference);
    const period = await this.periods.requirePeriod(dto.periodReference);
    const entries = await this.entryModel
      .find({
        projectReference: project.reference,
        periodReference: period.reference,
        status: FinancialEntryStatus.Approved,
      })
      .sort({ transactionDate: 1, reference: 1 })
      .exec();
    const earlier = await this.entryModel
      .find({
        projectReference: project.reference,
        status: FinancialEntryStatus.Approved,
        transactionDate: { $lt: period.startDate },
      })
      .exec();
    const openingBalanceMinor = earlier.reduce((sum, entry) => sum + netResultContribution(entry), 0);
    const totals = aggregateEntries(entries);
    const result = computePerformance(totals);
    const policy = await this.policies.findApplicableActivePolicy(project, period.endDate);
    let available: number | null = null;
    let policyVersion: string | null = null;
    if (policy) {
      const distribution = computePolicyDistributable(entries, result.netRealizedResultMinor, policy);
      if (distribution !== null) {
        available = distribution;
        policyVersion = policy.version;
      }
    }
    const closingBalanceMinor = openingBalanceMinor + result.netRealizedResultMinor;
    const now = new Date();
    const snapshot = await this.appendSnapshot(project.reference, period, project.currency, entries, {
      openingBalanceMinor,
      totals,
      realizedNetOperatingResultMinor: result.realizedNetOperatingResultMinor,
      netRealizedResultMinor: result.netRealizedResultMinor,
      closingBalanceMinor,
      availableForPotentialDistributionMinor: available,
      policyVersion,
      calculatedBy: actor.memberId,
      now,
    });
    this.audit.record({
      action: 'performance.calculated',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: {
        snapshotReference: snapshot.reference,
        projectReference: project.reference,
        periodReference: period.reference,
        version: snapshot.version,
        netRealizedResultMinor: snapshot.netRealizedResultMinor,
        availableForPotentialDistributionMinor: snapshot.availableForPotentialDistributionMinor ?? null,
      },
    });
    return toPerformanceSnapshotDto(snapshot);
  }

  private async appendSnapshot(
    projectReference: string,
    period: AccountingPeriodDocument,
    currency: string,
    entries: ProjectFinancialEntryDocument[],
    values: {
      openingBalanceMinor: number;
      totals: PerformanceTotals;
      realizedNetOperatingResultMinor: number;
      netRealizedResultMinor: number;
      closingBalanceMinor: number;
      availableForPotentialDistributionMinor: number | null;
      policyVersion: string | null;
      calculatedBy: string;
      now: Date;
    },
  ): Promise<ProjectPerformanceSnapshotDocument> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const latest = await this.snapshotModel
        .findOne({ projectReference, periodReference: period.reference })
        .sort({ version: -1 })
        .exec();
      const version = (latest?.version ?? 0) + 1;
      try {
        return await this.snapshotModel.create({
          reference: generatePerformanceSnapshotReference(),
          projectReference,
          periodReference: period.reference,
          currency,
          version,
          calculationVersion: CALCULATION_VERSION,
          calculationTimestamp: values.now,
          financialEntryReferences: entries.map((entry) => entry.reference),
          openingBalanceMinor: values.openingBalanceMinor,
          realizedIncomeMinor: values.totals.realizedIncomeMinor,
          realizedDisposalIncomeMinor: values.totals.realizedDisposalIncomeMinor,
          operatingExpensesMinor: values.totals.operatingExpensesMinor,
          acquisitionExpensesMinor: values.totals.acquisitionExpensesMinor,
          otherApprovedExpensesMinor: values.totals.otherApprovedExpensesMinor,
          adjustmentsNetMinor: values.totals.adjustmentsNetMinor,
          reserveAllocationsMinor: values.totals.reserveAllocationsMinor,
          reserveReleasesMinor: values.totals.reserveReleasesMinor,
          realizedNetOperatingResultMinor: values.realizedNetOperatingResultMinor,
          netRealizedResultMinor: values.netRealizedResultMinor,
          closingBalanceMinor: values.closingBalanceMinor,
          availableForPotentialDistributionMinor: values.availableForPotentialDistributionMinor,
          policyVersion: values.policyVersion,
          approvalStatus: 'CALCULATED',
          calculatedBy: values.calculatedBy,
        });
      } catch (error) {
        if (!isDuplicateKeyError(error) || attempt === 2) throw error;
      }
    }
    throw new AppException('PERFORMANCE_NOT_RECORDED', 'The performance snapshot could not be recorded', HttpStatus.SERVICE_UNAVAILABLE);
  }

  async list(query: ListPerformanceQueryDto): Promise<PerformanceSnapshotListResponseDto> {
    const filter: Record<string, unknown> = {};
    if (query.project?.trim()) filter.projectReference = query.project.trim().toUpperCase();
    if (query.period?.trim()) filter.periodReference = query.period.trim().toUpperCase();
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [items, total] = await Promise.all([
      this.snapshotModel
        .find(filter)
        .sort({ calculationTimestamp: -1, version: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.snapshotModel.countDocuments(filter).exec(),
    ]);
    return paged(items.map(toPerformanceSnapshotDto), total, page, limit);
  }

  async get(reference: string): Promise<PerformanceSnapshotDto> {
    return toPerformanceSnapshotDto(await this.requireSnapshot(reference));
  }

  async latest(
    projectReference: string,
    periodReference: string,
  ): Promise<ProjectPerformanceSnapshotDocument | null> {
    return this.snapshotModel
      .findOne({ projectReference, periodReference })
      .sort({ version: -1 })
      .exec();
  }

  async compare(fromReference: string, toReference: string): Promise<PerformanceComparisonDto> {
    const from = await this.requireSnapshot(fromReference);
    const to = await this.requireSnapshot(toReference);
    if (from.projectReference !== to.projectReference || from.periodReference !== to.periodReference) {
      throw new AppException(
        'PERFORMANCE_COMPARISON_MISMATCH',
        'Snapshots can only be compared within the same project and period',
        HttpStatus.BAD_REQUEST,
      );
    }
    const differences: Record<string, number> = {};
    for (const field of NUMERIC_FIELDS) {
      const fromValue = (from[field] as number | null) ?? 0;
      const toValue = (to[field] as number | null) ?? 0;
      differences[field] = toValue - fromValue;
    }
    const fromRefs = new Set(from.financialEntryReferences ?? []);
    const toRefs = new Set(to.financialEntryReferences ?? []);
    return {
      from: toPerformanceSnapshotDto(from),
      to: toPerformanceSnapshotDto(to),
      differences,
      entryReferencesAdded: [...toRefs].filter((ref) => !fromRefs.has(ref)),
      entryReferencesRemoved: [...fromRefs].filter((ref) => !toRefs.has(ref)),
    };
  }

  async requireSnapshot(
    reference: string,
  ): Promise<ProjectPerformanceSnapshotDocument> {
    const snapshot = await this.snapshotModel
      .findOne({ reference: reference.trim().toUpperCase() })
      .exec();
    if (!snapshot) {
      throw new AppException('PERFORMANCE_SNAPSHOT_NOT_FOUND', 'Performance snapshot not found', HttpStatus.NOT_FOUND);
    }
    return snapshot;
  }
}

/** Signed contribution of a reserve-free entry to the realized result. */
export function netResultContribution(entry: {
  entryType: FinancialEntryType;
  direction: FinancialEntryDirection;
  amountMinor: number;
}): number {
  if (
    entry.entryType === FinancialEntryType.ReserveAllocation ||
    entry.entryType === FinancialEntryType.ReserveRelease
  ) {
    return 0;
  }
  return entry.direction === FinancialEntryDirection.Credit ? entry.amountMinor : -entry.amountMinor;
}

export function aggregateEntries(
  entries: Array<{
    entryType: FinancialEntryType;
    direction: FinancialEntryDirection;
    amountMinor: number;
  }>,
): PerformanceTotals {
  const totals: PerformanceTotals = {
    realizedIncomeMinor: 0,
    realizedDisposalIncomeMinor: 0,
    operatingExpensesMinor: 0,
    acquisitionExpensesMinor: 0,
    otherApprovedExpensesMinor: 0,
    adjustmentsNetMinor: 0,
    reserveAllocationsMinor: 0,
    reserveReleasesMinor: 0,
  };
  for (const entry of entries) {
    const sign = entry.direction === FinancialEntryDirection.Credit ? 1 : -1;
    switch (entry.entryType) {
      case FinancialEntryType.RealizedIncome:
        totals.realizedIncomeMinor += entry.amountMinor;
        break;
      case FinancialEntryType.DisposalIncome:
        totals.realizedDisposalIncomeMinor += entry.amountMinor;
        break;
      case FinancialEntryType.OperatingExpense:
        // Expenses are reported as positive magnitudes; computePerformance subtracts them.
        totals.operatingExpensesMinor += entry.amountMinor;
        break;
      case FinancialEntryType.AcquisitionExpense:
        totals.acquisitionExpensesMinor += entry.amountMinor;
        break;
      case FinancialEntryType.Adjustment:
        totals.adjustmentsNetMinor += sign * entry.amountMinor;
        break;
      case FinancialEntryType.ReserveAllocation:
        totals.reserveAllocationsMinor += Math.abs(entry.amountMinor);
        break;
      case FinancialEntryType.ReserveRelease:
        totals.reserveReleasesMinor += Math.abs(entry.amountMinor);
        break;
      default:
        totals.otherApprovedExpensesMinor += 0;
    }
  }
  return totals;
}

function computePolicyDistributable(
  entries: ProjectFinancialEntryDocument[],
  netRealizedResultMinor: number,
  policy: { reserveBps: number; deductionBps: number; capMinor: number | null; allocationMethod: string },
): number | null {
  try {
    const totals = aggregateEntries(entries);
    return computeDistributableAmount(
      netRealizedResultMinor,
      totals.reserveReleasesMinor,
      totals.reserveAllocationsMinor,
      { reserveBps: policy.reserveBps, deductionBps: policy.deductionBps, capMinor: policy.capMinor },
    );
  } catch (error) {
    return null;
  }
}