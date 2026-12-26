import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentStatus } from '../enums/payment-status.enum';
import { PaymentType } from '../enums/payment-type.enum';
import { PaymentEventOutcome } from '../schemas/payment-event.schema';

export class PaymentResponseDto {
  @ApiProperty({ example: 'RP7F3KQ2M9AB4TZ8XW6VC5NDH' })
  reference!: string;

  @ApiProperty({ example: 3000, description: 'Amount in integer minor units (USD 30 = 3000 cents)' })
  amountMinor!: number;

  @ApiProperty({ example: 'USD' })
  currency!: string;

  @ApiProperty({ enum: PaymentType, example: PaymentType.MembershipRegistration })
  paymentType!: PaymentType;

  @ApiProperty({ example: 'unconfigured' })
  provider!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  providerTransactionReference!: string | null;

  @ApiProperty({ enum: PaymentStatus, example: PaymentStatus.Pending })
  status!: PaymentStatus;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  initiatedAt!: string | null;

  @ApiProperty({ example: null, nullable: true })
  confirmedAt!: string | null;

  @ApiProperty({ example: null, nullable: true })
  failedAt!: string | null;

  @ApiProperty({ example: null, nullable: true })
  refundedAt!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  failureReasonCode!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  checkoutUrl!: string | null;

  @ApiProperty({ example: true, description: 'True when the payment outcome is final (no further transitions)' })
  isFinal!: boolean;
}

export class PaymentListResponseDto {
  @ApiProperty({ type: [PaymentResponseDto] })
  items!: PaymentResponseDto[];

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  pages!: number;
}

export class PaymentInitiationResponseDto {
  @ApiProperty({
    type: PaymentResponseDto,
    description: 'Payment record created or reused for the current registration fee',
  })
  payment!: PaymentResponseDto;

  @ApiProperty({
    example: false,
    description: 'True only when a live payment provider adapter is configured. False in Phase 4.',
  })
  providerConfigured!: boolean;

  @ApiPropertyOptional({ example: null, nullable: true })
  checkoutUrl!: string | null;

  @ApiProperty({
    example: 'No payment provider is configured; the payment remains pending until one is connected.',
  })
  message!: string;
}

export class PaymentEventDto {
  @ApiProperty({ example: 'paystack' })
  provider!: string;

  @ApiProperty({ example: 'evt_1234' })
  eventId!: string;

  @ApiProperty({ example: 'charge.success' })
  eventType!: string;

  @ApiProperty({ example: 'RP7F3KQ2M9AB4TZ8XW6VC5NDH', nullable: true })
  paymentReference!: string | null;

  @ApiProperty({ enum: PaymentEventOutcome, example: PaymentEventOutcome.Processed })
  outcome!: PaymentEventOutcome;

  @ApiPropertyOptional({ example: null, nullable: true })
  outcomeReason!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  receivedAt!: string;
}

export class PaymentDetailResponseDto extends PaymentResponseDto {
  @ApiProperty({ type: [PaymentEventDto], description: 'Immutable event timeline for this payment' })
  events!: PaymentEventDto[];
}

export class ReconciliationIssueDto {
  @ApiProperty({ example: 'PAYMENT_STUCK_PENDING' })
  type!: string;

  @ApiProperty({ enum: ['ERROR', 'WARNING'], example: 'WARNING' })
  severity!: 'ERROR' | 'WARNING';

  @ApiPropertyOptional({ example: 'RP7F3KQ2M9AB4TZ8XW6VC5NDH' })
  paymentReference?: string;

  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB' })
  memberId?: string;

  @ApiProperty({
    example: { status: 'PENDING', ageMinutes: 45 },
    type: Object,
  })
  details!: Record<string, string | number | boolean | null>;
}

export class ReconciliationReportDto {
  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  checkedAt!: string;

  @ApiProperty({ example: 2 })
  issueCount!: number;

  @ApiProperty({ type: [ReconciliationIssueDto] })
  issues!: ReconciliationIssueDto[];
}

export class ReconciliationActionDto {
  @ApiProperty({ example: 'RP7F3KQ2M9AB4TZ8XW6VC5NDH' })
  reference!: string;

  @ApiProperty({
    example: 'NOTHING_TO_DO',
    description: 'Outcome of the reconcile action; corrections are never fabricated',
  })
  action!: string;

  @ApiProperty({ example: 'Payment record and membership eligibility are consistent' })
  message!: string;

  @ApiPropertyOptional({ type: [ReconciliationIssueDto] })
  remainingIssues?: ReconciliationIssueDto[];
}

/** One verified-but-unapplied settlement row. */
export class VerifiedSettlementDto extends PaymentResponseDto {
 @ApiProperty({ example: 'RK7F3KQ2M9AB' })
 memberId!: string;

 @ApiProperty({
 example: 'IN_PROGRESS',
 description: 'Settlement application state: IN_PROGRESS, FAILED or APPLIED. Separate from the provider-facing status.',
 })
 settlementApplicationStatus!: string;

 @ApiProperty({ example: 'provider_verification' })
 settlementSource!: string;

 @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
 settlementVerifiedAt!: string | null;

 @ApiProperty({ example: '2026-01-01T00:05:00.000Z' })
 settlementLastAttemptAt!: string | null;

 @ApiProperty({ example: 2 })
 settlementAttemptCount!: number;

 @ApiPropertyOptional({ example: 'PAYMENT_MEMBER_MISSING', nullable: true })
 settlementLastErrorCode?: string | null;

 @ApiPropertyOptional({ example: 'The member for this payment no longer exists', nullable: true })
 settlementLastErrorMessage?: string | null;

 @ApiPropertyOptional({ example: 'RKADMIN000000', nullable: true })
 settlementLastActorMemberId?: string | null;

 @ApiProperty({ example: 45, description: 'Minutes since the latest application attempt' })
 ageMinutes!: number;
}

export class VerifiedSettlementListResponseDto {
 @ApiProperty({ type: [VerifiedSettlementDto] })
 items!: VerifiedSettlementDto[];

 @ApiProperty({ example: 1 })
 total!: number;

 @ApiProperty({ example: 1 })
 page!: number;

 @ApiProperty({ example: 20 })
 limit!: number;

 @ApiProperty({ example: 1 })
 pages!: number;
}

export class SettlementRedriveResultDto {
 @ApiProperty({ example: 'RP7F3KQ2M9AB4TZ8XW6VC5NDH' })
 reference!: string;

 @ApiProperty({
 example: 'applied',
 enum: ['applied', 'already_applied'],
 description: '`applied` when this attempt settled the payment; `already_applied` when it was already settled',
 })
 outcome!: 'applied' | 'already_applied';

 @ApiProperty({ example: 2, description: 'Total settlement application attempts recorded for the payment' })
 attemptCount!: number;

 @ApiProperty({ example: '2026-01-01T00:10:00.000Z' })
 appliedAt!: string;

 @ApiProperty({ example: 'Settlement applied from verified provider evidence' })
 message!: string;
}