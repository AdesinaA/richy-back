import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import {
  CreateGlobalEliteApplicationDto,
  GlobalElitePaginationQueryDto,
  ListGlobalEliteApplicationsQueryDto,
  ListPublishedGlobalEliteProjectsQueryDto,
  UpdateGlobalEliteApplicationDto,
} from './dto/global-elite.dto';
import {
  GlobalEliteApplicationDto,
  GlobalEliteApplicationListResponseDto,
  GlobalEliteDocumentDto,
  GlobalEliteDocumentListResponseDto,
  GlobalEliteProgressReportDto,
  GlobalEliteProgressReportListResponseDto,
  GlobalEliteProjectPublicDto,
  GlobalElitePublicProjectListResponseDto,
} from './dto/global-elite-response.dto';
import { GlobalEliteApplicationsService } from './global-elite-applications.service';
import { GlobalEliteDocumentsService } from './global-elite-documents.service';
import { GlobalEliteProgressService } from './global-elite-progress.service';
import { GlobalEliteProjectsService } from './global-elite-projects.service';

/**
 * Member-facing Global Elite endpoints (Phase 9). Every route requires an
 * authenticated member. Members only see published projects, published
 * documents/reports of those projects and their own applications.
 */
@ApiTags('Global Elite (member)')
@Controller('global-elite')
export class GlobalEliteController {
  constructor(
    private readonly projects: GlobalEliteProjectsService,
    private readonly applications: GlobalEliteApplicationsService,
    private readonly documents: GlobalEliteDocumentsService,
    private readonly progress: GlobalEliteProgressService,
  ) {}

  // ---- Published project discovery --------------------------------------

  @Get('projects')
  @ApiOperation({ summary: 'List published Global Elite projects' })
  @ApiOkResponse({ type: GlobalElitePublicProjectListResponseDto })
  @ApiErrorResponses(400, 401, 429)
  listPublishedProjects(
    @Query() query: ListPublishedGlobalEliteProjectsQueryDto,
  ): Promise<GlobalElitePublicProjectListResponseDto> {
    return this.projects.listPublished(query);
  }

  @Get('projects/:reference')
  @ApiOperation({ summary: 'Retrieve a published Global Elite project' })
  @ApiOkResponse({ type: GlobalEliteProjectPublicDto })
  @ApiErrorResponses(401, 404, 429)
  getPublishedProject(@Param('reference') reference: string): Promise<GlobalEliteProjectPublicDto> {
    return this.projects.publishedGet(reference);
  }

  @Get('projects/:reference/documents')
  @ApiOperation({ summary: 'List published documents the member may access for a published project' })
  @ApiOkResponse({ type: GlobalEliteDocumentListResponseDto })
  @ApiErrorResponses(400, 401, 404, 429)
  listProjectDocuments(
    @CurrentMember() member: AuthenticatedMember,
    @Param('reference') reference: string,
    @Query() query: GlobalElitePaginationQueryDto,
  ): Promise<GlobalEliteDocumentListResponseDto> {
    return this.documents.memberList(member, reference, query.page, query.limit);
  }

  @Get('projects/:reference/documents/:document')
  @ApiOperation({ summary: 'Retrieve an authorized published document of a published project' })
  @ApiOkResponse({ type: GlobalEliteDocumentDto })
  @ApiErrorResponses(401, 404, 429)
  getProjectDocument(
    @CurrentMember() member: AuthenticatedMember,
    @Param('reference') reference: string,
    @Param('document') document: string,
  ): Promise<GlobalEliteDocumentDto> {
    return this.documents.memberGet(member, reference, document);
  }

  @Get('projects/:reference/progress-reports')
  @ApiOperation({ summary: 'List published progress reports for a published project' })
  @ApiOkResponse({ type: GlobalEliteProgressReportListResponseDto })
  @ApiErrorResponses(400, 401, 404, 429)
  listProjectReports(
    @Param('reference') reference: string,
    @Query() query: GlobalElitePaginationQueryDto,
  ): Promise<GlobalEliteProgressReportListResponseDto> {
    return this.progress.memberList(reference, query.page, query.limit);
  }

  @Get('projects/:reference/progress-reports/:report')
  @ApiOperation({ summary: 'Retrieve a published progress report of a published project' })
  @ApiOkResponse({ type: GlobalEliteProgressReportDto })
  @ApiErrorResponses(401, 404, 429)
  getProjectReport(
    @Param('reference') reference: string,
    @Param('report') report: string,
  ): Promise<GlobalEliteProgressReportDto> {
    return this.progress.memberGet(reference, report);
  }

  // ---- Own applications --------------------------------------------------

  @Post('applications')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Create a DRAFT Global Elite investor application',
    description:
      'Requested amount must be a whole USD amount between $1,000 and $100,000,000. This is an application boundary only, not a contribution or investment confirmation.',
  })
  @ApiCreatedResponse({ type: GlobalEliteApplicationDto })
  @ApiErrorResponses(400, 401, 404, 409, 429)
  createApplication(
    @CurrentMember() member: AuthenticatedMember,
    @Body() dto: CreateGlobalEliteApplicationDto,
  ): Promise<GlobalEliteApplicationDto> {
    return this.applications.createDraft(member, dto);
  }

  @Get('applications/me')
  @ApiOperation({ summary: 'List own Global Elite applications' })
  @ApiOkResponse({ type: GlobalEliteApplicationListResponseDto })
  @ApiErrorResponses(400, 401, 429)
  listOwnApplications(
    @CurrentMember() member: AuthenticatedMember,
    @Query() query: ListGlobalEliteApplicationsQueryDto,
  ): Promise<GlobalEliteApplicationListResponseDto> {
    return this.applications.listOwn(member, query);
  }

  @Get('applications/me/:reference')
  @ApiOperation({ summary: 'Retrieve one of own Global Elite applications' })
  @ApiOkResponse({ type: GlobalEliteApplicationDto })
  @ApiErrorResponses(401, 404, 429)
  getOwnApplication(
    @CurrentMember() member: AuthenticatedMember,
    @Param('reference') reference: string,
  ): Promise<GlobalEliteApplicationDto> {
    return this.applications.getOwn(member, reference);
  }

  @Patch('applications/me/:reference')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Edit a DRAFT application (amount and notes only)' })
  @ApiOkResponse({ type: GlobalEliteApplicationDto })
  @ApiErrorResponses(400, 401, 404, 409, 429)
  updateOwnApplication(
    @CurrentMember() member: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: UpdateGlobalEliteApplicationDto,
  ): Promise<GlobalEliteApplicationDto> {
    return this.applications.updateOwn(member, reference, dto);
  }

  @Post('applications/me/:reference/submit')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Submit a DRAFT application for administrative review' })
  @ApiOkResponse({ type: GlobalEliteApplicationDto })
  @ApiErrorResponses(401, 404, 409, 429)
  submitOwnApplication(
    @CurrentMember() member: AuthenticatedMember,
    @Param('reference') reference: string,
  ): Promise<GlobalEliteApplicationDto> {
    return this.applications.submitOwn(member, reference);
  }

  @Post('applications/me/:reference/withdraw')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Withdraw an own application that has not been decided' })
  @ApiOkResponse({ type: GlobalEliteApplicationDto })
  @ApiErrorResponses(401, 404, 409, 429)
  withdrawOwnApplication(
    @CurrentMember() member: AuthenticatedMember,
    @Param('reference') reference: string,
  ): Promise<GlobalEliteApplicationDto> {
    return this.applications.withdrawOwn(member, reference);
  }
}