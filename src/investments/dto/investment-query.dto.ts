import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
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
import { InvestmentStatus } from '../enums/investment-status.enum';
import { InvestmentPackageStatus } from '../enums/investment-package-status.enum';

export class InvestmentListQueryDto {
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

export class AdminInvestmentListQueryDto extends InvestmentListQueryDto {
  @ApiPropertyOptional({ enum: InvestmentStatus })
  @IsOptional()
  @IsEnum(InvestmentStatus)
  status?: InvestmentStatus;

  @ApiPropertyOptional({ example: 'USD', description: 'ISO 4217 currency code' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{3}$/, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency?: string;

  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB', description: 'Exact public member id' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  memberId?: string;

  @ApiPropertyOptional({ example: 'PKG-USD-250', description: 'Exact package id' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  packageId?: string;

  @ApiPropertyOptional({ example: '2026-01-01T00:00:00.000Z', description: 'Created at or after (ISO 8601)' })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31T23:59:59.000Z', description: 'Created at or before (ISO 8601)' })
  @IsOptional()
  @IsISO8601()
  to?: string;
}

export class InitiateInvestmentDto {
  @ApiProperty({ example: 'PKG-USD-250', description: 'Stable package id from the catalogue' })
  @IsString()
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9-]+$/, { message: 'packageId must be a package identifier' })
  packageId!: string;

  @ApiPropertyOptional({
    example: 'idem_8f1b2c3d4e5f',
    description:
      'Optional client-supplied idempotency key (8-64 URL-safe characters). A repeated key returns the existing investment instead of creating a new one.',
  })
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{8,64}$/, { message: 'idempotencyKey must be 8-64 URL-safe characters' })
  idempotencyKey?: string;
}

export class CreateInvestmentPackageDto {
  @ApiProperty({ example: 'PKG-USD-750', description: 'Stable package identifier (unique)' })
  @IsString()
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9-]+$/, { message: 'packageId must contain only letters, digits and dashes' })
  packageId!: string;

  @ApiProperty({ example: 'USD 750 Investment Package' })
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ example: 'USD 750 investment package', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ example: 75000, description: 'Amount in integer minor units (USD 750.00 = 75000)' })
  @Type(() => Number)
  @IsInt({ message: 'amountMinor must be an integer number of minor units' })
  @Min(1)
  @Max(1_000_000_000)
  amountMinor!: number;

  @ApiPropertyOptional({ example: 'USD', default: 'USD' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{3}$/, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency?: string;

  @ApiPropertyOptional({ example: 13, description: 'Catalogue ordering position' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  displayOrder?: number;
}

export class UpdateInvestmentPackageStatusDto {
  @ApiProperty({ enum: InvestmentPackageStatus, example: InvestmentPackageStatus.Inactive })
  @IsEnum(InvestmentPackageStatus)
  status!: InvestmentPackageStatus;
}

export class AdminInvestmentPackageListQueryDto {
  @ApiPropertyOptional({ enum: InvestmentPackageStatus })
  @IsOptional()
  @IsEnum(InvestmentPackageStatus)
  status?: InvestmentPackageStatus;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{3}$/, { message: 'currency must be a 3-letter ISO 4217 code' })
  currency?: string;
}