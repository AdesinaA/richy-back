import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ADMINISTRATIVE_ROLES } from '../common/enums/member-role.enum';
import { AdminGenealogyQueryDto, AdminSearchQueryDto, TreeQueryDto } from './dto/network-query.dto';
import {
  AdminBinaryResponseDto,
  AdminGenealogyResponseDto,
  AdminHistoryResponseDto,
  AdminMemberListDto,
  IntegrityReportDto,
} from './dto/network-response.dto';
import { NetworkQueryService } from './services/network-query.service';

/**
 * Administrative inspection of sponsor genealogy, binary placement and
 * relationship history. Read-only in this phase: established relationships are
 * immutable and no route exists to restructure a tree.
 */
@ApiTags('Network (admin)')
@Controller('network/admin')
@Roles(...ADMINISTRATIVE_ROLES)
export class NetworkAdminController {
  constructor(private readonly network: NetworkQueryService) {}

  @Get('members')
  @ApiOperation({
    summary: 'Search members by referral code or public member id',
    description: 'At least one of referralCode or memberId is required. Results are paginated.',
  })
  @ApiOkResponse({ type: AdminMemberListDto })
  @ApiErrorResponses(400, 401, 403, 429)
  search(@Query() query: AdminSearchQueryDto): Promise<AdminMemberListDto> {
    return this.network.searchMembers(query);
  }

  @Get('members/:id/genealogy')
  @ApiOperation({ summary: 'Inspect a member sponsor genealogy (bounded depth, paginated)' })
  @ApiOkResponse({ type: AdminGenealogyResponseDto })
  @ApiErrorResponses(400, 401, 403, 404, 429)
  genealogy(
    @Param('id') id: string,
    @Query() query: AdminGenealogyQueryDto,
  ): Promise<AdminGenealogyResponseDto> {
    return this.network.inspectGenealogy(id, query);
  }

  @Get('members/:id/binary')
  @ApiOperation({ summary: 'Inspect a member binary placement and bounded subtree' })
  @ApiOkResponse({ type: AdminBinaryResponseDto })
  @ApiErrorResponses(400, 401, 403, 404, 429)
  binary(@Param('id') id: string, @Query() query: TreeQueryDto): Promise<AdminBinaryResponseDto> {
    return this.network.inspectBinary(id, query);
  }

  @Get('members/:id/history')
  @ApiOperation({ summary: 'Review the sponsor and placement relationship history of a member' })
  @ApiOkResponse({ type: AdminHistoryResponseDto })
  @ApiErrorResponses(401, 403, 404, 429)
  history(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('id') id: string,
  ): Promise<AdminHistoryResponseDto> {
    return this.network.getRelationshipHistory(actor, id);
  }

  @Get('integrity')
  @ApiOperation({
    summary: 'Audit relationship records for invalid or unusual combinations',
    description: 'Read-only integrity report covering self references, cycles, duplicate slots, path mismatches and dangling references.',
  })
  @ApiOkResponse({ type: IntegrityReportDto })
  @ApiErrorResponses(401, 403, 429)
  integrity(@CurrentMember() actor: AuthenticatedMember): Promise<IntegrityReportDto> {
    return this.network.runIntegrityAudit(actor);
  }
}