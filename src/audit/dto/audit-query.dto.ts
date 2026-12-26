import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsISO8601, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

export const AUDIT_OUTCOME_FILTERS = ['success', 'failure'] as const;
export type AuditOutcomeFilter = (typeof AUDIT_OUTCOME_FILTERS)[number];

/** Filters for the paginated financial audit event listing. */
export class ListAuditEventsQueryDto {
  @ApiPropertyOptional({ example: 'wallets', description: 'Financial domain' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  @Matches(/^[a-z_]+$/, { message: 'module must be lower snake_case' })
  module?: string;

  @ApiPropertyOptional({ example: 'WALLET_TRANSACTION' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(/^[A-Za-z_]+$/, { message: 'entityType must contain letters and underscores only' })
  entityType?: string;

  @ApiPropertyOptional({ example: 'WT7F3KQ2M9AB4TZ8XW6VC5NDH' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  @Matches(/^[A-Za-z0-9_-]+$/, { message: 'entityReference has an invalid format' })
  entityReference?: string;

  @ApiPropertyOptional({ example: 'wallet.adjusted' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  @Matches(/^[A-Za-z0-9_.-]+$/, { message: 'eventType has an invalid format' })
  eventType?: string;

  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB', description: 'Actor member id' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  @Matches(/^[A-Za-z0-9_-]+$/, { message: 'actorMemberId has an invalid format' })
  actorMemberId?: string;

  @ApiPropertyOptional({ enum: AUDIT_OUTCOME_FILTERS })
  @IsOptional()
  @IsIn(AUDIT_OUTCOME_FILTERS)
  outcome?: AuditOutcomeFilter;

  @ApiPropertyOptional({ example: 'x-request-id value' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  @Matches(/^[A-Za-z0-9._:-]+$/, { message: 'correlationId has an invalid format' })
  correlationId?: string;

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