import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AccountingPeriodStatus } from '../enums/accounting-period.enum';
import {
  DistributionAllocationMethod,
  DistributionBatchStatus,
  DistributionPolicyStatus,
  EntitlementStatus,
  WalletCreditTiming,
} from '../enums/distribution.enum';
import {
  FinancialEntryDirection,
  FinancialEntryStatus,
  FinancialEntryType,
} from '../enums/financial-entry.enum';
import { AllocationStatus, ProjectCategory, ProjectStatus } from '../enums/project.enum';

export class ProjectDto {
  @ApiProperty() reference!: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional({ nullable: true }) description?: string | null;
  @ApiProperty({ enum: ProjectCategory }) category!: ProjectCategory;
  @ApiPropertyOptional({ nullable: true }) location?: string | null;
  @ApiProperty({ enum: ProjectStatus }) status!: ProjectStatus;
  @ApiProperty() currency!: string;
  @ApiProperty() startDate!: string;
  @ApiPropertyOptional({ nullable: true }) endDate?: string | null;
  @ApiPropertyOptional() createdBy?: string;
  @ApiPropertyOptional({ type: [Object] }) statusHistory?: unknown[];
  @ApiPropertyOptional({ nullable: true }) createdAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) updatedAt?: string | null;
}

export class ProjectListResponseDto {
  @ApiProperty({ type: [ProjectDto] }) items!: ProjectDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() pages!: number;
}

export class AllocationDto {
  @ApiProperty() reference!: string;
  @ApiProperty() investmentReference!: string;
  @ApiProperty() investmentApprovalReference!: string;
  @ApiProperty() projectReference!: string;
  @ApiProperty() cycleId!: string;
  @ApiProperty() memberId!: string;
  @ApiPropertyOptional({ nullable: true }) packageId?: string | null;
  @ApiProperty() amountMinor!: number;
  @ApiProperty() currency!: string;
  @ApiProperty() allocationDate!: string;
  @ApiProperty({ enum: AllocationStatus }) status!: AllocationStatus;
  @ApiPropertyOptional({ nullable: true }) policyVersion?: string | null;
  @ApiPropertyOptional() authorizedBy?: string;
  @ApiPropertyOptional({ nullable: true }) createdAt?: string | null;
}

export class AllocationListResponseDto {
  @ApiProperty({ type: [AllocationDto] }) items!: AllocationDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() pages!: number;
}

export class FinancialEntryDto {
  @ApiProperty() reference!: string;
  @ApiProperty() projectReference!: string;
  @ApiPropertyOptional({ nullable: true }) cycleId?: string | null;
  @ApiProperty() periodReference!: string;
  @ApiProperty({ enum: FinancialEntryType }) entryType!: FinancialEntryType;
  @ApiProperty({ enum: FinancialEntryDirection }) direction!: FinancialEntryDirection;
  @ApiProperty() amountMinor!: number;
  @ApiProperty() currency!: string;
  @ApiProperty() transactionDate!: string;
  @ApiProperty() recordedAt!: string;
  @ApiProperty() sourceReference!: string;
  @ApiPropertyOptional({ nullable: true }) supportingReference?: string | null;
  @ApiProperty() description!: string;
  @ApiPropertyOptional({ nullable: true }) reason?: string | null;
  @ApiPropertyOptional({ nullable: true }) compensatingForReference?: string | null;
  @ApiPropertyOptional() enteredBy?: string;
  @ApiPropertyOptional({ nullable: true }) approvedBy?: string | null;
  @ApiPropertyOptional({ nullable: true }) approvedAt?: string | null;
  @ApiProperty({ enum: FinancialEntryStatus }) status!: FinancialEntryStatus;
  @ApiPropertyOptional({ nullable: true }) rejectionReason?: string | null;
  @ApiPropertyOptional({ nullable: true }) createdAt?: string | null;
}

export class FinancialEntryListResponseDto {
  @ApiProperty({ type: [FinancialEntryDto] }) items!: FinancialEntryDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() pages!: number;
}

export class PeriodDto {
  @ApiProperty() reference!: string;
  @ApiProperty() year!: number;
  @ApiProperty() quarter!: number;
  @ApiProperty() startDate!: string;
  @ApiProperty() endDate!: string;
  @ApiProperty({ enum: AccountingPeriodStatus }) status!: AccountingPeriodStatus;
  @ApiPropertyOptional() createdBy?: string;
  @ApiPropertyOptional({ nullable: true }) openedAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) closedAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) closedBy?: string | null;
  @ApiPropertyOptional({ nullable: true }) createdAt?: string | null;
}

export class PeriodListResponseDto {
  @ApiProperty({ type: [PeriodDto] }) items!: PeriodDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() pages!: number;
}

export class PerformanceSnapshotDto {
  @ApiProperty() reference!: string;
  @ApiProperty() projectReference!: string;
  @ApiProperty() periodReference!: string;
  @ApiProperty() currency!: string;
  @ApiProperty() version!: number;
  @ApiProperty() calculationVersion!: string;
  @ApiProperty() calculationTimestamp!: string;
  @ApiProperty({ type: [String] }) financialEntryReferences!: string[];
  @ApiProperty() openingBalanceMinor!: number;
  @ApiProperty() realizedIncomeMinor!: number;
  @ApiProperty() realizedDisposalIncomeMinor!: number;
  @ApiProperty() operatingExpensesMinor!: number;
  @ApiProperty() acquisitionExpensesMinor!: number;
  @ApiProperty() otherApprovedExpensesMinor!: number;
  @ApiProperty() adjustmentsNetMinor!: number;
  @ApiProperty() reserveAllocationsMinor!: number;
  @ApiProperty() reserveReleasesMinor!: number;
  @ApiProperty() realizedNetOperatingResultMinor!: number;
  @ApiProperty() netRealizedResultMinor!: number;
  @ApiProperty() closingBalanceMinor!: number;
  @ApiPropertyOptional({ nullable: true }) availableForPotentialDistributionMinor?: number | null;
  @ApiPropertyOptional({ nullable: true }) policyVersion?: string | null;
  @ApiProperty() approvalStatus!: string;
  @ApiPropertyOptional() calculatedBy?: string;
  @ApiPropertyOptional({ nullable: true }) createdAt?: string | null;
}

export class PerformanceSnapshotListResponseDto {
  @ApiProperty({ type: [PerformanceSnapshotDto] }) items!: PerformanceSnapshotDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() pages!: number;
}

export class PerformanceComparisonDto {
  @ApiProperty({ type: PerformanceSnapshotDto }) from!: PerformanceSnapshotDto;
  @ApiProperty({ type: PerformanceSnapshotDto }) to!: PerformanceSnapshotDto;
  @ApiProperty({ description: 'to minus from for each numeric total' }) differences!: Record<string, number>;
  @ApiProperty() entryReferencesAdded!: string[];
  @ApiProperty() entryReferencesRemoved!: string[];
}

export class DistributionPolicyDto {
  @ApiProperty() version!: string;
  @ApiPropertyOptional({ nullable: true }) description?: string | null;
  @ApiProperty() currency!: string;
  @ApiProperty({ enum: ProjectCategory, isArray: true }) eligibleProjectCategories!: ProjectCategory[];
  @ApiProperty({ type: [String] }) eligibleProjects!: string[];
  @ApiProperty({ type: [String] }) eligiblePackages!: string[];
  @ApiProperty({ enum: DistributionAllocationMethod }) allocationMethod!: DistributionAllocationMethod;
  @ApiPropertyOptional({ nullable: true }) minHoldingDays?: number | null;
  @ApiProperty() reserveBps!: number;
  @ApiProperty() deductionBps!: number;
  @ApiPropertyOptional({ nullable: true }) capMinor?: number | null;
  @ApiProperty({ enum: WalletCreditTiming }) walletCreditTiming!: WalletCreditTiming;
  @ApiProperty() effectiveDate!: string;
  @ApiProperty({ enum: DistributionPolicyStatus }) status!: DistributionPolicyStatus;
  @ApiPropertyOptional() createdBy?: string;
  @ApiPropertyOptional({ nullable: true }) approvedBy?: string | null;
  @ApiPropertyOptional({ nullable: true }) approvedAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) activatedAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) deactivatedAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) createdAt?: string | null;
}

export class DistributionPolicyListResponseDto {
  @ApiProperty({ type: [DistributionPolicyDto] }) items!: DistributionPolicyDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() pages!: number;
}

export class DistributionBatchDto {
  @ApiProperty() reference!: string;
  @ApiProperty() projectReference!: string;
  @ApiProperty() periodReference!: string;
  @ApiPropertyOptional({ nullable: true }) cycleId?: string | null;
  @ApiProperty() performanceSnapshotReference!: string;
  @ApiProperty() policyVersion!: string;
  @ApiProperty() currency!: string;
  @ApiProperty() totalVerifiedRealizedResultMinor!: number;
  @ApiProperty() approvedReservesMinor!: number;
  @ApiProperty() approvedDeductionsMinor!: number;
  @ApiProperty() totalDistributableAmountMinor!: number;
  @ApiProperty() totalAllocatedMinor!: number;
  @ApiProperty() remainingUnallocatedMinor!: number;
  @ApiProperty() eligibleInvestmentCount!: number;
  @ApiProperty() entitlementCount!: number;
  @ApiProperty({ enum: DistributionAllocationMethod }) allocationMethod!: DistributionAllocationMethod;
  @ApiProperty({ enum: WalletCreditTiming }) walletCreditTiming!: WalletCreditTiming;
  @ApiProperty({ enum: DistributionBatchStatus }) status!: DistributionBatchStatus;
  @ApiPropertyOptional() createdBy?: string;
  @ApiPropertyOptional({ nullable: true }) calculatedAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) submittedAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) approvedBy?: string | null;
  @ApiPropertyOptional({ nullable: true }) approvedAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) cancelledAt?: string | null;
  @ApiPropertyOptional({ nullable: true }) cancellationReason?: string | null;
  @ApiPropertyOptional({ type: [Object] }) allocationPlan?: unknown[];
  @ApiPropertyOptional({ nullable: true }) createdAt?: string | null;
}

export class DistributionBatchListResponseDto {
  @ApiProperty({ type: [DistributionBatchDto] }) items!: DistributionBatchDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() pages!: number;
}

export class EntitlementDto {
  @ApiProperty() reference!: string;
  @ApiProperty() batchReference!: string;
  @ApiProperty() projectReference!: string;
  @ApiProperty() periodReference!: string;
  @ApiProperty() policyVersion!: string;
  @ApiProperty() memberId!: string;
  @ApiProperty({ type: [String] }) investmentReferences!: string[];
  @ApiProperty({ type: [String] }) allocationReferences!: string[];
  @ApiProperty() originalEligibleCapitalMinor!: number;
  @ApiProperty() allocationBasis!: string;
  @ApiProperty() amountMinor!: number;
  @ApiProperty() currency!: string;
  @ApiProperty({ enum: EntitlementStatus }) status!: EntitlementStatus;
  @ApiPropertyOptional({ nullable: true }) walletTransactionReference?: string | null;
  @ApiPropertyOptional({ nullable: true }) payoutReference?: string | null;
  @ApiPropertyOptional({ nullable: true }) createdAt?: string | null;
}

export class EntitlementListResponseDto {
  @ApiProperty({ type: [EntitlementDto] }) items!: EntitlementDto[];
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() pages!: number;
}

export class ReconciliationIssueDto {
  @ApiProperty() code!: string;
  @ApiPropertyOptional({ nullable: true }) reference?: string | null;
  @ApiProperty() detail!: string;
}

export class ReconciliationReportDto {
  @ApiProperty() ok!: boolean;
  @ApiProperty() scope!: string;
  @ApiProperty() checkedRecords!: number;
  @ApiProperty({
    description:
      'True when the scan could not complete (e.g. the database became unreachable mid-scan). A truncated report never asserts a definitive mismatch: `ok` is false and `issues` may be partial.',
  })
  truncated!: boolean;
  @ApiProperty({ description: 'Number of cursor batches processed across every scan of this report' })
  processedBatches!: number;
  @ApiPropertyOptional({
    description: 'Machine-readable reason the scan was interrupted; present only when `truncated` is true',
  })
  interruptionReason?: string;
  @ApiProperty({ type: [ReconciliationIssueDto] }) issues!: ReconciliationIssueDto[];
}