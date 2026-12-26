import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  ValidateNested,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { InvestmentCycleStatus } from '../enums/investment-cycle-status.enum';
import { CommissionStatus } from '../enums/commission-status.enum';

export class CreateCycleDto {
  @ApiPropertyOptional({ example: 'IC2026Q1', description: 'Optional explicit cycle identifier' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  @Matches(/^[A-Za-z0-9-]+$/, { message: 'cycleId must contain only letters, digits and dashes' })
  cycleId?: string;

  @ApiProperty({ example: 'Q1 2026 Investment Cycle' })
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ example: 'Quarterly investment approval window' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  @IsISO8601()
  startsAt!: string;

  @ApiProperty({ example: '2026-03-31T23:59:59.000Z' })
  @IsISO8601()
  endsAt!: string;
}

export class ListCyclesQueryDto {
  @ApiPropertyOptional({ enum: InvestmentCycleStatus })
  @IsOptional()
  @IsEnum(InvestmentCycleStatus)
  status?: InvestmentCycleStatus;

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

export class CancelCycleDto {
  @ApiProperty({ example: 'Cycle superseded by a corrected window' })
  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class CancelCommissionDto {
  @ApiProperty({ example: 'Duplicated generation after a genealogy correction' })
  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class ApproveInvestmentDto {
  @ApiProperty({ example: 'IC2026Q1', description: 'Cycle to approve the investment into' })
  @IsString()
  @MaxLength(32)
  @Matches(/^[A-Za-z0-9-]+$/, { message: 'cycleId must be a cycle identifier' })
  cycleId!: string;
}

export class EligibleInvestmentsQueryDto {
  @ApiPropertyOptional({ example: 'IC2026Q1' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  cycleId?: string;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{3}$/, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency?: string;

  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB', description: 'Exact public member id' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  memberId?: string;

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

export class ListCommissionsQueryDto {
  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB', description: 'Beneficiary public member id' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  beneficiary?: string;

  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB', description: 'Source investor public member id' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  sourceInvestor?: string;

  @ApiPropertyOptional({ example: 'IV7F3KQ2M9AB4TZ8XW6VC5NDH', description: 'Source investment reference' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  investment?: string;

  @ApiPropertyOptional({ example: 'IC2026Q1' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  cycleId?: string;

  @ApiPropertyOptional({ example: 1, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  generation?: number;

  @ApiPropertyOptional({ enum: CommissionStatus })
  @IsOptional()
  @IsEnum(CommissionStatus)
  status?: CommissionStatus;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{3}$/, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency?: string;

  @ApiPropertyOptional({ example: '2026-01-01T00:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31T23:59:59.000Z' })
  @IsOptional()
  @IsISO8601()
  to?: string;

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

export class RecordCommissionPaymentDto {
  @ApiProperty({ example: 'PAYOUT-2026-0001', description: 'Settlement reference for the payout' })
  @IsString()
  @MaxLength(128)
  settlementReference!: string;
}

export class CommissionRateInputDto {
  @ApiProperty({ example: 1, description: 'Sponsor generation (1 = direct sponsor)' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  generation!: number;

  @ApiProperty({ example: 1000, description: 'Rate in basis points of the original investment amount' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000)
  rateBps!: number;
}

export class CreateCommissionRuleDto {
  @ApiPropertyOptional({ example: 'CR-1', description: 'Optional explicit rule version identifier' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  @Matches(/^[A-Za-z0-9-]+$/, { message: 'versionId must contain only letters, digits and dashes' })
  versionId?: string;

  @ApiPropertyOptional({ example: 'Standard 2026 commission schedule' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ example: 'USD', default: 'USD', description: 'ISO 4217 currency, or * for any' })
  @IsOptional()
  @IsString()
  @Matches(/^([A-Za-z]{3}|\*)$/, { message: 'currency must be a 3-letter ISO 4217 code or *' })
  currency?: string;

  @ApiProperty({
    example: [
      { generation: 1, rateBps: 1000 },
      { generation: 2, rateBps: 500 },
      { generation: 3, rateBps: 500 },
      { generation: 4, rateBps: 100 },
    ],
    description: 'Generation rates in basis points of the original investment amount (10% = 1000)',
  })
  @ValidateNested({ each: true })
  @Type(() => CommissionRateInputDto)
  rates!: CommissionRateInputDto[];

  @ApiProperty({ example: 13, description: 'Highest generation that can receive a commission' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  maxGeneration!: number;

  @ApiProperty({ example: 3000, description: 'Aggregate cap in basis points (30% = 3000)' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000)
  maxAggregateBps!: number;

  @ApiPropertyOptional({ example: '2026-01-01T00:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  effectiveFrom?: string;
}