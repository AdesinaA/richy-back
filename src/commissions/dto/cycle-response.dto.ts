import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InvestmentCycleStatus } from '../enums/investment-cycle-status.enum';
import { CommissionRuleStatus } from '../enums/commission-rule-status.enum';
import { CommissionStatus } from '../enums/commission-status.enum';

export class InvestmentCycleDto {
  @ApiProperty({ example: 'IC2026Q1A7K2M9' })
  cycleId!: string;

  @ApiProperty({ example: 'Q1 2026 Investment Cycle' })
  name!: string;

  @ApiProperty({ example: null, nullable: true })
  description!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  startsAt!: string;

  @ApiProperty({ example: '2026-03-31T23:59:59.000Z' })
  endsAt!: string;

  @ApiProperty({ enum: InvestmentCycleStatus, example: InvestmentCycleStatus.Open })
  status!: InvestmentCycleStatus;

  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  createdBy!: string;

  @ApiProperty({ example: null, nullable: true })
  openedAt!: string | null;

  @ApiProperty({ example: null, nullable: true })
  openedBy!: string | null;

  @ApiProperty({ example: null, nullable: true })
  closedAt!: string | null;

  @ApiProperty({ example: null, nullable: true })
  closedBy!: string | null;

  @ApiProperty({ example: null, nullable: true })
  cancelledAt!: string | null;

  @ApiProperty({ example: null, nullable: true })
  cancellationReason!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  createdAt!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  updatedAt!: string | null;
}

export class InvestmentCycleListResponseDto {
  @ApiProperty({ type: [InvestmentCycleDto] })
  items!: InvestmentCycleDto[];

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  pages!: number;
}

export class CommissionRateDto {
  @ApiProperty({ example: 1 })
  generation!: number;

  @ApiProperty({ example: 1000, description: 'Basis points of the original investment amount' })
  rateBps!: number;

  @ApiProperty({ example: 10, description: 'Rate expressed as a percentage' })
  ratePercent!: number;
}

export class CommissionRuleDto {
  @ApiProperty({ example: 'CR-1' })
  versionId!: string;

  @ApiProperty({ example: 1 })
  versionNumber!: number;

  @ApiProperty({ example: null, nullable: true })
  name!: string | null;

  @ApiProperty({ example: 'USD' })
  currency!: string;

  @ApiProperty({ type: [CommissionRateDto] })
  rates!: CommissionRateDto[];

  @ApiProperty({ example: 13 })
  maxGeneration!: number;

  @ApiProperty({ example: 3000 })
  maxAggregateBps!: number;

  @ApiProperty({ example: 30 })
  maxAggregatePercent!: number;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  effectiveFrom!: string;

  @ApiProperty({ enum: CommissionRuleStatus, example: CommissionRuleStatus.Active })
  status!: CommissionRuleStatus;

  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  createdBy!: string;

  @ApiProperty({ example: false })
  used!: boolean;

  @ApiProperty({ example: null, nullable: true })
  activatedAt!: string | null;

  @ApiProperty({ example: null, nullable: true })
  deactivatedAt!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  createdAt!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  updatedAt!: string | null;
}

export class CommissionRuleListResponseDto {
  @ApiProperty({ type: [CommissionRuleDto] })
  items!: CommissionRuleDto[];

  @ApiProperty({ example: 1 })
  total!: number;
}

export class CommissionSkipDto {
  @ApiProperty({ example: 4 })
  generation!: number;

  @ApiProperty({ example: 'NO_SPONSOR' })
  reason!: string;

  @ApiProperty({ example: null, nullable: true })
  sponsorMemberId!: string | null;
}

export class CommissionDto {
  @ApiProperty({ example: 'CM7F3KQ2M9AB4TZ8XW6VC5NDH' })
  reference!: string;

  @ApiProperty({ example: 'IV7F3KQ2M9AB4TZ8XW6VC5NDH' })
  sourceInvestmentReference!: string;

  @ApiProperty({ example: 'AP7F3KQ2M9AB4TZ8XW6VC5NDH' })
  investmentApprovalReference!: string;

  @ApiProperty({ example: 'IC2026Q1A7K2M9' })
  cycleId!: string;

  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  beneficiaryMemberId!: string;

  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  sourceInvestorMemberId!: string;

  @ApiProperty({ example: 1 })
  generation!: number;

  @ApiProperty({ example: 25000, description: 'Original investment amount in integer minor units' })
  originalAmountMinor!: number;

  @ApiProperty({ example: 1000, description: 'Commission rate in basis points' })
  commissionRateBps!: number;

  @ApiProperty({ example: 2500, description: 'Commission amount in integer minor units' })
  commissionAmountMinor!: number;

  @ApiProperty({ example: 'USD' })
  currency!: string;

  @ApiProperty({ example: 'CR-1' })
  commissionRuleVersion!: string;

  @ApiProperty({ enum: CommissionStatus, example: CommissionStatus.Pending })
  status!: CommissionStatus;

  @ApiProperty({ example: null, nullable: true })
  approvedAt!: string | null;

  @ApiProperty({ example: null, nullable: true })
  paidAt!: string | null;

  @ApiProperty({ example: null, nullable: true })
  settlementReference!: string | null;

  @ApiProperty({ example: null, nullable: true })
  reversedAt!: string | null;

  @ApiProperty({ example: null, nullable: true })
  reversalReason!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  compensatingReference!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  createdAt!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  updatedAt!: string | null;
}

export class CommissionListResponseDto {
  @ApiProperty({ type: [CommissionDto] })
  items!: CommissionDto[];

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  pages!: number;
}

export class CommissionEventDto {
  @ApiProperty({ example: 'commission.generated' })
  action!: string;

  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB', nullable: true })
  actorMemberId!: string | null;

  @ApiPropertyOptional({ example: 'ADMIN', nullable: true })
  actorRole!: string | null;

  @ApiPropertyOptional({ example: 'PENDING', nullable: true })
  previousStatus!: string | null;

  @ApiPropertyOptional({ example: 'APPROVED', nullable: true })
  newStatus!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  at!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  metadata!: Record<string, string | number | boolean | null> | null;
}

export class CommissionDetailResponseDto extends CommissionDto {
  @ApiProperty({ type: [CommissionEventDto], description: 'Append-only audit history' })
  events!: CommissionEventDto[];
}

export class InvestmentApprovalDto {
  @ApiProperty({ example: 'AP7F3KQ2M9AB4TZ8XW6VC5NDH' })
  approvalReference!: string;

  @ApiProperty({ example: 'IV7F3KQ2M9AB4TZ8XW6VC5NDH' })
  investmentReference!: string;

  @ApiProperty({ example: 'IC2026Q1A7K2M9' })
  cycleId!: string;

  @ApiProperty({ example: 'APPROVED' })
  status!: string;

  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  investorMemberId!: string;

  @ApiProperty({ example: 25000 })
  amountMinor!: number;

  @ApiProperty({ example: 'USD' })
  currency!: string;

  @ApiProperty({ example: 'CR-1' })
  commissionRuleVersion!: string;

  @ApiProperty({ example: 'IV7F3KQ2M9AB4TZ8XW6VC5NDH:CR-1' })
  commissionGenerationReference!: string;

  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  approvedBy!: string;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  approvedAt!: string;

  @ApiProperty({ example: 13 })
  generationsTraversed!: number;

  @ApiProperty({ example: 13 })
  eligibleBeneficiaries!: number;

  @ApiProperty({ example: 7500 })
  aggregateCommissionMinor!: number;

  @ApiProperty({ example: 0 })
  remainingCapMinor!: number;

  @ApiProperty({ type: [CommissionSkipDto] })
  skippedGenerations!: CommissionSkipDto[];
}

export class CommissionGenerationSummaryDto {
  @ApiProperty({ type: InvestmentApprovalDto })
  approval!: InvestmentApprovalDto;

  @ApiProperty({ example: 25000 })
  originalAmountMinor!: number;

  @ApiProperty({ example: 'USD' })
  currency!: string;

  @ApiProperty({ example: 'CR-1' })
  commissionRuleVersion!: string;

  @ApiProperty({ example: 3000 })
  maxAggregateBps!: number;

  @ApiProperty({ example: 7500 })
  aggregateCapMinor!: number;

  @ApiProperty({ example: 7500 })
  aggregateCommissionMinor!: number;

  @ApiProperty({ example: 0 })
  remainingCapMinor!: number;

  @ApiProperty({ type: [CommissionDto] })
  commissions!: CommissionDto[];

  @ApiProperty({ type: [CommissionSkipDto] })
  skippedGenerations!: CommissionSkipDto[];
}

export class InvestmentApprovalListResponseDto {
  @ApiProperty({ type: [InvestmentApprovalDto] })
  items!: InvestmentApprovalDto[];

  @ApiProperty({ example: 1 })
  total!: number;
}

export class EligibleInvestmentDto {
  @ApiProperty({ example: 'IV7F3KQ2M9AB4TZ8XW6VC5NDH' })
  reference!: string;

  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;

  @ApiProperty({ example: 'PKG-USD-250' })
  packageId!: string;

  @ApiProperty({ example: 25000 })
  amountMinor!: number;

  @ApiProperty({ example: 'USD' })
  currency!: string;

  @ApiProperty({ example: 'ACTIVE' })
  status!: string;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  activatedAt!: string | null;

  @ApiProperty({ example: false, description: 'True when the investment already has a cycle approval' })
  approved!: boolean;
}

export class EligibleInvestmentListResponseDto {
  @ApiProperty({ type: [EligibleInvestmentDto] })
  items!: EligibleInvestmentDto[];

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  pages!: number;
}