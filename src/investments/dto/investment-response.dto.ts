import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InvestmentStatus } from '../enums/investment-status.enum';
import { InvestmentPackageStatus } from '../enums/investment-package-status.enum';

export class InvestmentPackageResponseDto {
  @ApiProperty({ example: 'PKG-USD-250' })
  packageId!: string;

  @ApiProperty({ example: 'USD 250 Investment Package' })
  name!: string;

  @ApiProperty({ example: 'USD 250 investment package', nullable: true })
  description!: string | null;

  @ApiProperty({ example: 25000, description: 'Amount in integer minor units (USD 250.00 = 25000)' })
  amountMinor!: number;

  @ApiProperty({ example: 'USD' })
  currency!: string;

  @ApiProperty({ enum: InvestmentPackageStatus, example: InvestmentPackageStatus.Active })
  status!: InvestmentPackageStatus;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ example: 1 })
  displayOrder!: number;
}

export class InvestmentPackageListResponseDto {
  @ApiProperty({ type: [InvestmentPackageResponseDto] })
  items!: InvestmentPackageResponseDto[];

  @ApiProperty({ example: 12 })
  total!: number;
}

export class InvestmentPackageAdminResponseDto extends InvestmentPackageResponseDto {
  @ApiPropertyOptional({ example: null, nullable: true })
  deactivatedAt!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  deactivatedBy!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  createdAt!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  updatedAt!: string | null;
}

export class InvestmentPackageAdminListResponseDto {
  @ApiProperty({ type: [InvestmentPackageAdminResponseDto] })
  items!: InvestmentPackageAdminResponseDto[];

  @ApiProperty({ example: 12 })
  total!: number;
}

export class InvestmentResponseDto {
  @ApiProperty({ example: 'IV7F3KQ2M9AB4TZ8XW6VC5NDH' })
  reference!: string;

  @ApiProperty({ example: 'PKG-USD-250' })
  packageId!: string;

  @ApiProperty({ example: 1 })
  packageVersion!: number;

  @ApiProperty({ example: 'USD 250 Investment Package' })
  packageName!: string;

  @ApiProperty({ example: 25000, description: 'Amount in integer minor units (USD 250.00 = 25000)' })
  amountMinor!: number;

  @ApiProperty({ example: 'USD' })
  currency!: string;

  @ApiProperty({ enum: InvestmentStatus, example: InvestmentStatus.PendingPayment })
  status!: InvestmentStatus;

  @ApiPropertyOptional({ example: 'RP7F3KQ2M9AB4TZ8XW6VC5NDH', nullable: true })
  paymentReference!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  initiatedAt!: string | null;

  @ApiProperty({ example: null, nullable: true })
  activatedAt!: string | null;

  @ApiProperty({ example: null, nullable: true })
  failedAt!: string | null;

  @ApiProperty({ example: null, nullable: true })
  cancelledAt!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  failureReasonCode!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  createdAt!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  updatedAt!: string | null;
}

export class InvestmentAdminResponseDto extends InvestmentResponseDto {
  @ApiProperty({ example: 'RK7F3KQ2M9AB' })
  memberId!: string;
}

export class InvestmentListResponseDto {
  @ApiProperty({ type: [InvestmentResponseDto] })
  items!: InvestmentResponseDto[];

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  pages!: number;
}

export class InvestmentAdminListResponseDto {
  @ApiProperty({ type: [InvestmentAdminResponseDto] })
  items!: InvestmentAdminResponseDto[];

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  pages!: number;
}

export class InvestmentInitiationResponseDto {
  @ApiProperty({ type: InvestmentResponseDto, description: 'Investment record created or reused' })
  investment!: InvestmentResponseDto;

  @ApiProperty({
    type: InvestmentResponseDto,
    description: 'Payment record created or reused for this investment',
  })
  payment!: {
    reference: string;
    amountMinor: number;
    currency: string;
    status: string;
    provider: string;
    checkoutUrl: string | null;
  };

  @ApiProperty({
    example: false,
    description: 'True only when a live payment provider adapter is configured. False in Phase 5.',
  })
  providerConfigured!: boolean;

  @ApiPropertyOptional({ example: null, nullable: true })
  checkoutUrl!: string | null;

  @ApiProperty({
    example:
      'No payment provider is configured; the investment remains PENDING_PAYMENT until a trusted payment verification succeeds.',
  })
  message!: string;
}

export class InvestmentEventDto {
  @ApiProperty({ example: 'investment.activated' })
  action!: string;

  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB', nullable: true })
  actorMemberId!: string | null;

  @ApiPropertyOptional({ example: 'MEMBER', nullable: true })
  actorRole!: string | null;

  @ApiPropertyOptional({ example: 'PENDING_PAYMENT', nullable: true })
  previousStatus!: string | null;

  @ApiPropertyOptional({ example: 'ACTIVE', nullable: true })
  newStatus!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  at!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  metadata!: Record<string, string | number | boolean | null> | null;
}

export class InvestmentDetailResponseDto extends InvestmentAdminResponseDto {
  @ApiProperty({ type: [InvestmentEventDto], description: 'Append-only audit history' })
  events!: InvestmentEventDto[];
}