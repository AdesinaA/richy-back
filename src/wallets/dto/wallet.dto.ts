import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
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
import { WalletTransactionType } from '../enums/wallet-transaction-type.enum';
import { RewardAdjustmentDirection, RewardTransactionType } from '../enums/reward-transaction-type.enum';

export class ListWalletTransactionsQueryDto {
  @ApiPropertyOptional({ enum: WalletTransactionType })
  @IsOptional()
  @IsEnum(WalletTransactionType)
  type?: WalletTransactionType;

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

export class ListPayoutsQueryDto {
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

export class AdminListWalletsQueryDto {
  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB', description: 'Member public id' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  member?: string;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{3}$/, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency?: string;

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

export class AdminListWalletTransactionsQueryDto extends ListWalletTransactionsQueryDto {
  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB', description: 'Member public id' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  member?: string;

  @ApiPropertyOptional({ example: 'WL7F3KQ2M9AB4TZ8XW6VC5NDH', description: 'Wallet reference' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  wallet?: string;

  @ApiPropertyOptional({ example: 'CM7F3KQ2M9AB4TZ8XW6VC5NDH', description: 'Source reference' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  sourceReference?: string;
}

export class AdminListPayoutsQueryDto extends ListPayoutsQueryDto {
  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB', description: 'Member public id' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  member?: string;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{3}$/, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency?: string;
}

export class RecordExternalPayoutDto {
  @ApiProperty({ example: 'RK7F3KQ2M9AB', description: 'Member public id receiving the payout' })
  @IsString()
  @MaxLength(32)
  memberId!: string;

  @ApiProperty({ example: 2500, description: 'Settled amount in integer minor units' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountMinor!: number;

  @ApiPropertyOptional({ example: 'USD', default: 'USD' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{3}$/, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency?: string;

  @ApiProperty({ example: 'BANK-TXN-2026-0001', description: 'Unique external settlement reference' })
  @IsString()
  @MaxLength(128)
  settlementReference!: string;

  @ApiProperty({ example: '2026-02-01T12:00:00.000Z', description: 'Date the payout settled externally' })
  @IsISO8601()
  settlementDate!: string;

  @ApiPropertyOptional({
    example: ['CM7F3KQ2M9AB4TZ8XW6VC5NDH'],
    description: 'Optional commission references this settlement pays',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(32, { each: true })
  commissionReferences?: string[];

  @ApiPropertyOptional({
  example: ['DE7F3KQ2M9AB4TZ8XW6VC5NDH'],
  description: 'Optional credited distribution entitlement references this settlement pays',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(32, { each: true })
  distributionEntitlementReferences?: string[];

  @ApiPropertyOptional({ example: 'External bank transfer' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;
}

export class AdjustWalletDto {
  @ApiProperty({ enum: [WalletTransactionType.AdminCredit, WalletTransactionType.AdminDebit] })
  @IsEnum(WalletTransactionType)
  type!: WalletTransactionType;

  @ApiProperty({ example: 1000, description: 'Adjustment amount in integer minor units' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountMinor!: number;

  @ApiProperty({ example: 'Service credit approved by finance', description: 'Mandatory reason' })
  @IsString()
  @MaxLength(500)
  reason!: string;

  @ApiPropertyOptional({ example: 'adj-2026-0001', description: 'Optional idempotency key' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  idempotencyKey?: string;

  @ApiPropertyOptional({ example: 'Manual wallet adjustment' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;
}

export class ListRewardsTransactionsQueryDto {
  @ApiPropertyOptional({ enum: RewardTransactionType })
  @IsOptional()
  @IsEnum(RewardTransactionType)
  type?: RewardTransactionType;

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

export class AdminListRewardsAccountsQueryDto {
  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB', description: 'Member public id' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  member?: string;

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

export class AdminListRewardsTransactionsQueryDto extends ListRewardsTransactionsQueryDto {
  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB', description: 'Member public id' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  member?: string;
}

export class AdjustPointsDto {
  @ApiProperty({ enum: RewardAdjustmentDirection, example: RewardAdjustmentDirection.Credit })
  @IsEnum(RewardAdjustmentDirection)
  direction!: RewardAdjustmentDirection;

  @ApiProperty({ example: 50, description: 'Positive integer points' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  points!: number;

  @ApiProperty({ example: 'Manual goodwill adjustment approved by operations', description: 'Mandatory reason' })
  @IsString()
  @MaxLength(500)
  reason!: string;

  @ApiPropertyOptional({ example: 'pts-2026-0001', description: 'Optional idempotency key' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  idempotencyKey?: string;

  @ApiPropertyOptional({ example: 'Manual points adjustment' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;
}

export class ReversePointsTransactionDto {
  @ApiProperty({ example: 'Points adjustment entered in error', description: 'Mandatory reason' })
  @IsString()
  @MaxLength(500)
  reason!: string;
}