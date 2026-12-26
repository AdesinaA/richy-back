import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import { MemberListEntitlementsQueryDto } from './dto/accounting.dto';
import { EntitlementDto, EntitlementListResponseDto } from './dto/accounting-response.dto';
import { EntitlementsService } from './entitlements.service';

/**
 * Member-facing read-only distribution entitlements (Phase 8). Members only
 * ever see their own approved entitlement records; draft or unapproved batches
 * produce no entitlements and are never visible here.
 */
@ApiTags('Investment distributions (member)')
@Controller('distributions')
export class DistributionsController {
  constructor(private readonly entitlements: EntitlementsService) {}

  @Get('me/entitlements')
  @ApiOperation({
    summary: 'List own investment distribution entitlements',
    description: 'Filter by `period` or `project` to view distributions by period or project history.',
  })
  @ApiOkResponse({ type: EntitlementListResponseDto })
  @ApiErrorResponses(400, 401, 429)
  listOwn(
    @CurrentMember() member: AuthenticatedMember,
    @Query() query: MemberListEntitlementsQueryDto,
  ): Promise<EntitlementListResponseDto> {
    return this.entitlements.listOwn(member, query);
  }

  @Get('me/entitlements/period/:period')
  @ApiOperation({ summary: 'List own distribution entitlements for a period' })
  @ApiOkResponse({ type: EntitlementListResponseDto })
  @ApiErrorResponses(400, 401, 429)
  listOwnByPeriod(
    @CurrentMember() member: AuthenticatedMember,
    @Param('period') period: string,
    @Query() query: MemberListEntitlementsQueryDto,
  ): Promise<EntitlementListResponseDto> {
    return this.entitlements.listOwn(member, { ...query, period });
  }

  @Get('me/entitlements/project/:project')
  @ApiOperation({ summary: 'List own distribution history by project' })
  @ApiOkResponse({ type: EntitlementListResponseDto })
  @ApiErrorResponses(400, 401, 429)
  listOwnByProject(
    @CurrentMember() member: AuthenticatedMember,
    @Param('project') project: string,
    @Query() query: MemberListEntitlementsQueryDto,
  ): Promise<EntitlementListResponseDto> {
    return this.entitlements.listOwn(member, { ...query, project });
  }

  @Get('me/entitlements/:reference')
  @ApiOperation({ summary: 'Retrieve one of own distribution entitlements' })
  @ApiOkResponse({ type: EntitlementDto })
  @ApiErrorResponses(401, 404, 429)
  getOwn(
    @CurrentMember() member: AuthenticatedMember,
    @Param('reference') reference: string,
  ): Promise<EntitlementDto> {
    return this.entitlements.getOwn(member, reference);
  }
}