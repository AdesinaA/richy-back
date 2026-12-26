import { ApiProperty } from '@nestjs/swagger';

export class FinancialAuditEventDto {
  @ApiProperty({ example: 'AU7F3KQ2M9AB4TZ8XW6VC5NDH' })
  reference!: string;

  @ApiProperty({ example: 'wallets' })
  module!: string;

  @ApiProperty({ example: 'WALLET_TRANSACTION' })
  entityType!: string;

  @ApiProperty({ example: 'WT7F3KQ2M9AB4TZ8XW6VC5NDH' })
  entityReference!: string;

  @ApiProperty({ example: 'wallet.adjusted' })
  eventType!: string;

  @ApiProperty({ example: 'SUCCESS', enum: ['SUCCESS', 'FAILURE'] })
  outcome!: string;

  @ApiProperty({ example: 'MEMBER', enum: ['MEMBER', 'SYSTEM'] })
  actorKind!: string;

  @ApiProperty({ example: 'RK7F3KQ2M9AB', nullable: true })
  actorMemberId!: string | null;

  @ApiProperty({ example: 'ADMIN', nullable: true })
  actorRole!: string | null;

  @ApiProperty({ example: null, nullable: true })
  actorService!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  occurredAt!: string;

  @ApiProperty({ example: 'b1d6c4b8-4b5e-4c2a-9a1f-2f6d7e8c9a0b', nullable: true })
  correlationId!: string | null;

  @ApiProperty({ example: 'ADJ-7F3KQ2', nullable: true })
  sourceReference!: string | null;

  @ApiProperty({ example: { availableMinor: 1000 }, nullable: true, type: Object })
  previousState!: Record<string, unknown> | null;

  @ApiProperty({ example: { availableMinor: 1500 }, nullable: true, type: Object })
  newState!: Record<string, unknown> | null;

  @ApiProperty({ example: 'Administrative correction', nullable: true })
  reason!: string | null;

  @ApiProperty({ type: [String], example: ['WT7F3KQ2M9AB4TZ8XW6VC5NDH'] })
  relatedReferences!: string[];

  @ApiProperty({ example: null, nullable: true, type: Object })
  metadata!: Record<string, unknown> | null;
}

export class FinancialAuditEventListResponseDto {
  @ApiProperty({ type: [FinancialAuditEventDto] })
  items!: FinancialAuditEventDto[];

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  pages!: number;
}

/** Immutability verification report for a financial entity. */
export class AuditImmutabilityReportDto {
  @ApiProperty({ example: 'WALLET_TRANSACTION' })
  entityType!: string;

  @ApiProperty({ example: 'WT7F3KQ2M9AB4TZ8XW6VC5NDH' })
  entityReference!: string;

  @ApiProperty({ example: 3, description: 'Number of persisted audit events for the entity' })
  eventCount!: number;

  @ApiProperty({
    example: false,
    description: 'True when the entity has at least one compensating (correction/reversal) event',
  })
  hasCompensatingEvent!: boolean;

  @ApiProperty({ example: 'wallet.adjusted', nullable: true })
  latestEventType!: string | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z', nullable: true })
  latestOccurredAt!: string | null;

  @ApiProperty({ type: [FinancialAuditEventDto] })
  timeline!: FinancialAuditEventDto[];
}