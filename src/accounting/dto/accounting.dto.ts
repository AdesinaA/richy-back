import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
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
import { ProjectCategory, ProjectStatus } from '../enums/project.enum';

const CURRENCY = /^[A-Za-z]{3}$/;

export class PaginationQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}

// ---- Projects ------------------------------------------------------------

export class CreateProjectDto {
  @ApiProperty({ example: 'Riverside Land Parcel A' })
  @IsString()
  @MaxLength(160)
  name!: string;

  @ApiPropertyOptional({ example: 'Land acquisition and development project' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiProperty({ enum: ProjectCategory })
  @IsEnum(ProjectCategory)
  category!: ProjectCategory;

  @ApiPropertyOptional({ example: 'Lagos, Nigeria' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @ApiProperty({ example: 'USD' })
  @IsString()
  @Matches(CURRENCY, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency!: string;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  @IsDateString()
  startDate!: string;

  @ApiPropertyOptional({ example: '2027-12-31T00:00:00.000Z' })
  @IsOptional()
  @IsDateString()
  endDate?: string;
}

export class UpdateProjectDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;
}

export class ChangeProjectStatusDto {
  @ApiProperty({ enum: ProjectStatus })
  @IsEnum(ProjectStatus)
  status!: ProjectStatus;

  @ApiPropertyOptional({ example: 'Construction completed' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ListProjectsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ProjectStatus })
  @IsOptional()
  @IsEnum(ProjectStatus)
  status?: ProjectStatus;

  @ApiPropertyOptional({ enum: ProjectCategory })
  @IsOptional()
  @IsEnum(ProjectCategory)
  category?: ProjectCategory;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @IsString()
  @Matches(CURRENCY, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency?: string;
}

// ---- Allocations ---------------------------------------------------------

export class CreateAllocationDto {
  @ApiProperty({ example: 'IV7F3KQ2M9AB4TZ8XW6VC5NDH' })
  @IsString()
  @MaxLength(32)
  investmentReference!: string;

  @ApiProperty({ example: 'PJ7F3KQ2M9AB4TZ8XW6VC5NDH' })
  @IsString()
  @MaxLength(32)
  projectReference!: string;

  @ApiProperty({ example: '2026-02-01T00:00:00.000Z' })
  @IsDateString()
  allocationDate!: string;

  @ApiPropertyOptional({ example: 25000, description: 'Must equal the full eligible investment amount' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountMinor?: number;

  @ApiPropertyOptional({ example: 'alloc-2026-0001' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  idempotencyKey?: string;
}

export class ListAllocationsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  project?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  investment?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  member?: string;
}

// ---- Financial entries ---------------------------------------------------

export class CreateFinancialEntryDto {
  @ApiProperty({ example: 'PJ7F3KQ2M9AB4TZ8XW6VC5NDH' })
  @IsString()
  @MaxLength(32)
  projectReference!: string;

  @ApiProperty({ example: 'PD-2026-Q1' })
  @IsString()
  @MaxLength(32)
  periodReference!: string;

  @ApiProperty({ enum: FinancialEntryType })
  @IsEnum(FinancialEntryType)
  entryType!: FinancialEntryType;

  @ApiPropertyOptional({ enum: FinancialEntryDirection, description: 'Required for ADJUSTMENT only' })
  @IsOptional()
  @IsEnum(FinancialEntryDirection)
  direction?: FinancialEntryDirection;

  @ApiProperty({ example: 125000, description: 'Positive integer minor units' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountMinor!: number;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @IsString()
  @Matches(CURRENCY, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency?: string;

  @ApiProperty({ example: '2026-02-15T00:00:00.000Z' })
  @IsDateString()
  transactionDate!: string;

  @ApiProperty({ example: 'INV-2026-0412', description: 'Identifiable source record' })
  @IsString()
  @MaxLength(128)
  sourceReference!: string;

  @ApiPropertyOptional({ example: 'rent-statement-feb-2026.pdf' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  supportingReference?: string;

  @ApiProperty({ example: 'Rental income received for February 2026' })
  @IsString()
  @MaxLength(500)
  description!: string;

  @ApiPropertyOptional({ example: 'Mandatory reason for ADJUSTMENT entries' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ example: 'FE7F3KQ2M9AB4TZ8XW6VC5NDH' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  compensatingForReference?: string;

  @ApiPropertyOptional({ example: 'IC-2026' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  cycleId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(128)
  idempotencyKey?: string;
}

export class RejectFinancialEntryDto {
  @ApiProperty({ example: 'Supporting document missing' })
  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class CompensateFinancialEntryDto {
  @ApiProperty({ example: 'Correcting double-booked expense' })
  @IsString()
  @MaxLength(500)
  reason!: string;

  @ApiProperty({ example: 'PD-2026-Q2', description: 'Open period that receives the compensating entry' })
  @IsString()
  @MaxLength(32)
  periodReference!: string;

  @ApiProperty({ example: '2026-05-01T00:00:00.000Z' })
  @IsDateString()
  transactionDate!: string;

  @ApiPropertyOptional({ example: 125000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountMinor?: number;
}

export class ListFinancialEntriesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  project?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  period?: string;

  @ApiPropertyOptional({ enum: FinancialEntryType })
  @IsOptional()
  @IsEnum(FinancialEntryType)
  entryType?: FinancialEntryType;

  @ApiPropertyOptional({ enum: FinancialEntryStatus })
  @IsOptional()
  @IsEnum(FinancialEntryStatus)
  status?: FinancialEntryStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(CURRENCY, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  to?: string;
}

// ---- Periods -------------------------------------------------------------

export class CreatePeriodDto {
  @ApiProperty({ example: 2026 })
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(9999)
  year!: number;

  @ApiProperty({ example: 1, minimum: 1, maximum: 4 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(4)
  quarter!: number;
}

export class ListPeriodsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ example: 2026 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  year?: number;

  @ApiPropertyOptional({ enum: AccountingPeriodStatus })
  @IsOptional()
  @IsEnum(AccountingPeriodStatus)
  status?: AccountingPeriodStatus;
}

// ---- Performance ---------------------------------------------------------

export class CalculatePerformanceDto {
  @ApiProperty({ example: 'PJ7F3KQ2M9AB4TZ8XW6VC5NDH' })
  @IsString()
  @MaxLength(32)
  projectReference!: string;

  @ApiProperty({ example: 'PD-2026-Q1' })
  @IsString()
  @MaxLength(32)
  periodReference!: string;
}

export class ListPerformanceQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  project?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  period?: string;
}

export class ComparePerformanceQueryDto {
  @ApiProperty({ example: 'PS7F3KQ2M9AB4TZ8XW6VC5NDH' })
  @IsString()
  @MaxLength(32)
  from!: string;

  @ApiProperty({ example: 'PS8F3KQ2M9AB4TZ8XW6VC5NDH' })
  @IsString()
  @MaxLength(32)
  to!: string;
}

// ---- Policies ------------------------------------------------------------

export class CreatePolicyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ example: 'USD' })
  @IsString()
  @Matches(CURRENCY, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency!: string;

  @ApiPropertyOptional({ enum: ProjectCategory, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsEnum(ProjectCategory, { each: true })
  eligibleProjectCategories?: ProjectCategory[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(32, { each: true })
  eligibleProjects?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Eligible package ids' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  eligiblePackages?: string[];

  @ApiProperty({ enum: DistributionAllocationMethod })
  @IsEnum(DistributionAllocationMethod)
  allocationMethod!: DistributionAllocationMethod;

  @ApiPropertyOptional({ example: 90, description: 'Minimum holding days; omit for no minimum' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  minHoldingDays?: number | null;

  @ApiProperty({ example: 1000, description: 'Reserve basis points (0-10000)' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000)
  reserveBps!: number;

  @ApiProperty({ example: 250, description: 'Approved deduction basis points (0-10000)' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000)
  deductionBps!: number;

  @ApiPropertyOptional({ example: 500000, description: 'Absolute cap in minor units' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  capMinor?: number | null;

  @ApiProperty({ enum: WalletCreditTiming })
  @IsEnum(WalletCreditTiming)
  walletCreditTiming!: WalletCreditTiming;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  @IsDateString()
  effectiveDate!: string;
}

export class ListPoliciesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: DistributionPolicyStatus })
  @IsOptional()
  @IsEnum(DistributionPolicyStatus)
  status?: DistributionPolicyStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(CURRENCY, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency?: string;
}

// ---- Batches -------------------------------------------------------------

export class CreateBatchDto {
  @ApiProperty({ example: 'PJ7F3KQ2M9AB4TZ8XW6VC5NDH' })
  @IsString()
  @MaxLength(32)
  projectReference!: string;

  @ApiProperty({ example: 'PD-2026-Q1' })
  @IsString()
  @MaxLength(32)
  periodReference!: string;

  @ApiProperty({ example: 'PS7F3KQ2M9AB4TZ8XW6VC5NDH' })
  @IsString()
  @MaxLength(32)
  performanceSnapshotReference!: string;

  @ApiProperty({ example: 'DP7F3KQ2M9AB4TZ8XW6VC5NDH' })
  @IsString()
  @MaxLength(32)
  policyVersion!: string;

  @ApiPropertyOptional({ example: 'IC-2026' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  cycleId?: string;
}

export class ListBatchesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  project?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  period?: string;

  @ApiPropertyOptional({ enum: DistributionBatchStatus })
  @IsOptional()
  @IsEnum(DistributionBatchStatus)
  status?: DistributionBatchStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  policyVersion?: string;
}

export class CancelBatchDto {
  @ApiProperty({ example: 'Superseded by corrected snapshot' })
  @IsString()
  @MaxLength(500)
  reason!: string;
}

// ---- Entitlements --------------------------------------------------------

export class AdminListEntitlementsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  member?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  project?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  period?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  batch?: string;

  @ApiPropertyOptional({ enum: EntitlementStatus })
  @IsOptional()
  @IsEnum(EntitlementStatus)
  status?: EntitlementStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(CURRENCY, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency?: string;
}

export class MemberListEntitlementsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ example: 'PD-2026-Q1' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  period?: string;

  @ApiPropertyOptional({ example: 'PJ7F3KQ2M9AB4TZ8XW6VC5NDH' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  project?: string;
}

export class ReconcileQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  project?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  period?: string;
}