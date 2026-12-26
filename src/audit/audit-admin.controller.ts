import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ADMINISTRATIVE_ROLES } from '../common/enums/member-role.enum';
import { AuditQueryService } from './audit-query.service';
import { ListAuditEventsQueryDto } from './dto/audit-query.dto';
import {
  AuditImmutabilityReportDto,
  FinancialAuditEventListResponseDto,
} from './dto/audit-response.dto';

/**
 * Read-only administrative access to the persistent financial audit trail
 * (Phase 10.2). There is no write endpoint: audit records are append-only and
 * are produced exclusively by the financial services.
 */
@ApiTags('Audit (admin)')
@Controller('audit/admin')
@Roles(...ADMINISTRATIVE_ROLES)
export class AuditAdminController {
  constructor(private readonly auditQuery: AuditQueryService) {}

  @Get('events')
  @ApiOperation({
    summary: 'List persisted financial audit events (newest first, paginated)',
    description:
      'Supports filtering by module, entity type/reference, event type, actor, outcome, correlation id and an occurred-at window (maximum 366 days).',
  })
  @ApiOkResponse({ type: FinancialAuditEventListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listEvents(
    @Query() query: ListAuditEventsQueryDto,
  ): Promise<FinancialAuditEventListResponseDto> {
    return this.auditQuery.listEvents(query);
  }

  @Get('entities/:entityType/:entityReference')
  @ApiOperation({
    summary: 'Audit timeline and correction/reversal verification for one financial entity',
  })
  @ApiOkResponse({ type: AuditImmutabilityReportDto })
  @ApiErrorResponses(400, 401, 403, 404, 429)
  entityTimeline(
    @Param('entityType') entityType: string,
    @Param('entityReference') entityReference: string,
  ): Promise<AuditImmutabilityReportDto> {
    return this.auditQuery.entityTimeline(entityType, entityReference);
  }
}