import type {
  AllocationDto,
  DistributionBatchDto,
  DistributionPolicyDto,
  EntitlementDto,
  FinancialEntryDto,
  PeriodDto,
  PerformanceSnapshotDto,
  ProjectDto,
} from './dto/accounting-response.dto';
import type { AccountingPeriodDocument } from './schemas/accounting-period.schema';
import type { DistributionBatchDocument } from './schemas/distribution-batch.schema';
import type { DistributionEntitlementDocument } from './schemas/distribution-entitlement.schema';
import type { DistributionPolicyDocument } from './schemas/distribution-policy.schema';
import type { InvestmentAllocationDocument } from './schemas/investment-allocation.schema';
import type { InvestmentProjectDocument } from './schemas/investment-project.schema';
import type { ProjectFinancialEntryDocument } from './schemas/project-financial-entry.schema';
import type { ProjectPerformanceSnapshotDocument } from './schemas/project-performance-snapshot.schema';

const iso = (value?: Date | null): string | null => (value ? value.toISOString() : null);

export function paged<T>(items: T[], total: number, page: number, limit: number) {
  return { items, total, page, limit, pages: total === 0 ? 0 : Math.ceil(total / limit) };
}

/** Whitelist serializers: internal ObjectIds and internal metadata never leave the service. */
export function toProjectDto(doc: InvestmentProjectDocument, includeAudit: boolean): ProjectDto {
  const base: ProjectDto = {
    reference: doc.reference,
    name: doc.name,
    description: doc.description ?? null,
    category: doc.category,
    location: doc.location ?? null,
    status: doc.status,
    currency: doc.currency,
    startDate: doc.startDate.toISOString(),
    endDate: iso(doc.endDate),
    createdAt: iso(doc.createdAt),
    updatedAt: iso(doc.updatedAt),
  };
  if (includeAudit) {
    return { ...base, createdBy: doc.createdBy, statusHistory: doc.statusHistory ?? [] };
  }
  return base;
}

export function toAllocationDto(doc: InvestmentAllocationDocument, includeAudit: boolean): AllocationDto {
  const base: AllocationDto = {
    reference: doc.reference,
    investmentReference: doc.investmentReference,
    investmentApprovalReference: doc.investmentApprovalReference,
    projectReference: doc.projectReference,
    cycleId: doc.cycleId,
    memberId: doc.memberId,
    packageId: doc.packageId ?? null,
    amountMinor: doc.amountMinor,
    currency: doc.currency,
    allocationDate: doc.allocationDate.toISOString(),
    status: doc.status,
    policyVersion: doc.policyVersion ?? null,
    createdAt: iso(doc.createdAt),
  };
  if (includeAudit) {
    return { ...base, authorizedBy: doc.authorizedBy };
  }
  return base;
}

export function toFinancialEntryDto(
  doc: ProjectFinancialEntryDocument,
  includeAudit: boolean,
): FinancialEntryDto {
  const base: FinancialEntryDto = {
    reference: doc.reference,
    projectReference: doc.projectReference,
    cycleId: doc.cycleId ?? null,
    periodReference: doc.periodReference,
    entryType: doc.entryType,
    direction: doc.direction,
    amountMinor: doc.amountMinor,
    currency: doc.currency,
    transactionDate: doc.transactionDate.toISOString(),
    recordedAt: doc.recordedAt.toISOString(),
    sourceReference: doc.sourceReference,
    supportingReference: doc.supportingReference ?? null,
    description: doc.description,
    reason: doc.reason ?? null,
    compensatingForReference: doc.compensatingForReference ?? null,
    status: doc.status,
    rejectionReason: doc.rejectionReason ?? null,
    createdAt: iso(doc.createdAt),
  };
  if (includeAudit) {
    return {
      ...base,
      enteredBy: doc.enteredBy,
      approvedBy: doc.approvedBy ?? null,
      approvedAt: iso(doc.approvedAt),
    };
  }
  return base;
}

export function toPeriodDto(doc: AccountingPeriodDocument, includeAudit: boolean): PeriodDto {
  const base: PeriodDto = {
    reference: doc.reference,
    year: doc.year,
    quarter: doc.quarter,
    startDate: doc.startDate.toISOString(),
    endDate: doc.endDate.toISOString(),
    status: doc.status,
    openedAt: iso(doc.openedAt),
    closedAt: iso(doc.closedAt),
    closedBy: doc.closedBy ?? null,
    createdAt: iso(doc.createdAt),
  };
  if (includeAudit) {
    return { ...base, createdBy: doc.createdBy };
  }
  return base;
}

export function toPerformanceSnapshotDto(doc: ProjectPerformanceSnapshotDocument): PerformanceSnapshotDto {
  return {
    reference: doc.reference,
    projectReference: doc.projectReference,
    periodReference: doc.periodReference,
    currency: doc.currency,
    version: doc.version,
    calculationVersion: doc.calculationVersion,
    calculationTimestamp: doc.calculationTimestamp.toISOString(),
    financialEntryReferences: [...(doc.financialEntryReferences ?? [])],
    openingBalanceMinor: doc.openingBalanceMinor,
    realizedIncomeMinor: doc.realizedIncomeMinor,
    realizedDisposalIncomeMinor: doc.realizedDisposalIncomeMinor,
    operatingExpensesMinor: doc.operatingExpensesMinor,
    acquisitionExpensesMinor: doc.acquisitionExpensesMinor,
    otherApprovedExpensesMinor: doc.otherApprovedExpensesMinor,
    adjustmentsNetMinor: doc.adjustmentsNetMinor,
    reserveAllocationsMinor: doc.reserveAllocationsMinor,
    reserveReleasesMinor: doc.reserveReleasesMinor,
    realizedNetOperatingResultMinor: doc.realizedNetOperatingResultMinor,
    netRealizedResultMinor: doc.netRealizedResultMinor,
    closingBalanceMinor: doc.closingBalanceMinor,
    availableForPotentialDistributionMinor: doc.availableForPotentialDistributionMinor ?? null,
    policyVersion: doc.policyVersion ?? null,
    approvalStatus: doc.approvalStatus,
    calculatedBy: doc.calculatedBy,
    createdAt: iso(doc.createdAt),
  };
}

export function toPolicyDto(doc: DistributionPolicyDocument, includeAudit: boolean): DistributionPolicyDto {
  const base: DistributionPolicyDto = {
    version: doc.version,
    description: doc.description ?? null,
    currency: doc.currency,
    eligibleProjectCategories: [...(doc.eligibleProjectCategories ?? [])],
    eligibleProjects: [...(doc.eligibleProjects ?? [])],
    eligiblePackages: [...(doc.eligiblePackages ?? [])],
    allocationMethod: doc.allocationMethod,
    minHoldingDays: doc.minHoldingDays ?? null,
    reserveBps: doc.reserveBps,
    deductionBps: doc.deductionBps,
    capMinor: doc.capMinor ?? null,
    walletCreditTiming: doc.walletCreditTiming,
    effectiveDate: doc.effectiveDate.toISOString(),
    status: doc.status,
    approvedAt: iso(doc.approvedAt),
    activatedAt: iso(doc.activatedAt),
    deactivatedAt: iso(doc.deactivatedAt),
    createdAt: iso(doc.createdAt),
  };
  if (includeAudit) {
    return {
      ...base,
      createdBy: doc.createdBy,
      approvedBy: doc.approvedBy ?? null,
    };
  }
  return base;
}

export function toBatchDto(doc: DistributionBatchDocument, includeAudit: boolean): DistributionBatchDto {
  const base: DistributionBatchDto = {
    reference: doc.reference,
    projectReference: doc.projectReference,
    periodReference: doc.periodReference,
    cycleId: doc.cycleId ?? null,
    performanceSnapshotReference: doc.performanceSnapshotReference,
    policyVersion: doc.policyVersion,
    currency: doc.currency,
    totalVerifiedRealizedResultMinor: doc.totalVerifiedRealizedResultMinor,
    approvedReservesMinor: doc.approvedReservesMinor,
    approvedDeductionsMinor: doc.approvedDeductionsMinor,
    totalDistributableAmountMinor: doc.totalDistributableAmountMinor,
    totalAllocatedMinor: doc.totalAllocatedMinor,
    remainingUnallocatedMinor: doc.remainingUnallocatedMinor,
    eligibleInvestmentCount: doc.eligibleInvestmentCount,
    entitlementCount: doc.entitlementCount,
    allocationMethod: doc.allocationMethod,
    walletCreditTiming: doc.walletCreditTiming,
    status: doc.status,
    calculatedAt: iso(doc.calculatedAt),
    submittedAt: iso(doc.submittedAt),
    approvedAt: iso(doc.approvedAt),
    cancelledAt: iso(doc.cancelledAt),
    cancellationReason: doc.cancellationReason ?? null,
    createdAt: iso(doc.createdAt),
  };
  if (includeAudit) {
    return {
      ...base,
      createdBy: doc.createdBy,
      approvedBy: doc.approvedBy ?? null,
      allocationPlan: (doc.allocationPlan ?? []).map((entry) => ({
        memberId: entry.memberId,
        eligibleCapitalMinor: entry.eligibleCapitalMinor,
        amountMinor: entry.amountMinor,
        investmentReferences: entry.investmentReferences,
        allocationReferences: entry.allocationReferences,
      })),
    };
  }
  return base;
}

export function toEntitlementDto(
  doc: DistributionEntitlementDocument,
  includeAudit: boolean,
): EntitlementDto {
  const base: EntitlementDto = {
    reference: doc.reference,
    batchReference: doc.batchReference,
    projectReference: doc.projectReference,
    periodReference: doc.periodReference,
    policyVersion: doc.policyVersion,
    memberId: doc.memberId,
    investmentReferences: [...(doc.investmentReferences ?? [])],
    allocationReferences: [...(doc.allocationReferences ?? [])],
    originalEligibleCapitalMinor: doc.originalEligibleCapitalMinor,
    allocationBasis: doc.allocationBasis,
    amountMinor: doc.amountMinor,
    currency: doc.currency,
    status: doc.status,
    walletTransactionReference: doc.walletTransactionReference ?? null,
    payoutReference: doc.payoutReference ?? null,
    createdAt: iso(doc.createdAt),
  };
  return base;
}