import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { PaymentStatus } from '../enums/payment-status.enum';
import { PaymentType } from '../enums/payment-type.enum';

/** Settlement application state filter for the verified-settlement listing. */
export enum SettlementApplicationFilter {
  /** Verified by the provider but not yet applied (FAILED or IN_PROGRESS). */
  Unapplied = 'UNAPPLIED',
  /** Applied and settled. */
  Applied = 'APPLIED',
}

export class PaymentListQueryDto {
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

export class AdminPaymentListQueryDto extends PaymentListQueryDto {
  @ApiPropertyOptional({ enum: PaymentStatus })
  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;

  @ApiPropertyOptional({ enum: PaymentType })
  @IsOptional()
  @IsEnum(PaymentType)
  paymentType?: PaymentType;

  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB', description: 'Exact public member id' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  memberId?: string;

  @ApiPropertyOptional({ example: 'RP7F3KQ2M9AB4TZ8XW6VC5NDH', description: 'Exact public payment reference' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  reference?: string;
}

/**
 * Filters for the verified-settlement recovery listing. Every filter is
 * optional; `status` defaults to `UNAPPLIED` so the endpoint answers "what is
 * verified but not yet applied?".
 */
export class VerifiedSettlementListQueryDto extends PaymentListQueryDto {
 @ApiPropertyOptional({
 enum: SettlementApplicationFilter,
 default: SettlementApplicationFilter.Unapplied,
 description: 'Settlement application state to list. Defaults to UNAPPLIED.',
 })
 @IsOptional()
 @IsEnum(SettlementApplicationFilter)
 status?: SettlementApplicationFilter = SettlementApplicationFilter.Unapplied;

 @ApiPropertyOptional({ enum: PaymentType })
 @IsOptional()
 @IsEnum(PaymentType)
 paymentType?: PaymentType;

 @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB', description: 'Exact public member id' })
 @IsOptional()
 @IsString()
 @MaxLength(32)
 memberId?: string;

 @ApiPropertyOptional({ example: 'RP7F3KQ2M9AB4TZ8XW6VC5NDH', description: 'Exact public payment reference' })
 @IsOptional()
 @IsString()
 @MaxLength(32)
 reference?: string;

 @ApiPropertyOptional({
 example: 'FAKE-TX-RP7F3KQ2M9AB4TZ8XW6VC5NDH',
 description: 'Exact provider transaction reference',
 })
 @IsOptional()
 @IsString()
 @MaxLength(128)
 providerTransactionReference?: string;

 @ApiPropertyOptional({
 example: 60,
 minimum: 0,
 description: 'Only include settlements whose latest attempt is at least this many minutes old',
 })
 @IsOptional()
 @Type(() => Number)
 @IsInt()
 @Min(0)
 @Max(525_600)
 minAgeMinutes?: number;

 @ApiPropertyOptional({
 example: 1440,
 minimum: 0,
 description: 'Only include settlements whose latest attempt is at most this many minutes old',
 })
 @IsOptional()
 @Type(() => Number)
 @IsInt()
 @Min(0)
 @Max(525_600)
 maxAgeMinutes?: number;
}

export class SettlementRedriveDto {
 @ApiPropertyOptional({
 example: 'Settlement re-drive after replica-set recovery',
 description: 'Optional operator note recorded in the audit trail (max 300 chars)',
 })
 @IsOptional()
 @IsString()
 @MaxLength(300)
 note?: string;
}

export class InitiateRegistrationPaymentDto {
  @ApiPropertyOptional({
    example: 'idem_8f1b2c3d4e5f',
    description:
      'Optional client-supplied idempotency key (8-64 URL-safe characters). A repeated key returns the existing payment instead of creating a new one.',
  })
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{8,64}$/, { message: 'idempotencyKey must be 8-64 URL-safe characters' })
  idempotencyKey?: string;
}