import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import {
  ADMINISTRATIVE_ROLES,
  MEMBER_MANAGEMENT_ROLES,
} from '../common/enums/member-role.enum';
import {
  AdminUpdateGlobalEliteApplicationDto,
  ChangeGlobalEliteProjectStatusDto,
  CreateGlobalEliteDocumentDto,
  CreateGlobalEliteProgressReportDto,
  CreateGlobalEliteProjectDto,
  ListGlobalEliteApplicationsQueryDto,
  ListGlobalEliteDocumentsQueryDto,
  ListGlobalEliteProgressReportsQueryDto,
  ListGlobalEliteProjectsQueryDto,
  PublishGlobalEliteProgressReportDto,
  PublishGlobalEliteProjectDto,
  ReviewGlobalEliteApplicationDto,
  UpdateGlobalEliteDocumentDto,
  UpdateGlobalEliteProgressReportDto,
  UpdateGlobalEliteProjectDto,
  WithdrawGlobalEliteDocumentDto,
  WithdrawGlobalEliteProgressReportDto,
} from './dto/global-elite.dto';
import {
  GlobalEliteApplicationDto,
  GlobalEliteApplicationListResponseDto,
  GlobalEliteDocumentDto,
  GlobalEliteDocumentListResponseDto,
  GlobalEliteProgressReportDto,
  GlobalEliteProgressReportListResponseDto,
  GlobalEliteProjectAdminDto,
  GlobalEliteProjectListResponseDto,
} from './dto/global-elite-response.dto';
import { GlobalEliteApplicationsService } from './global-elite-applications.service';
import { GlobalEliteDocumentsService } from './global-elite-documents.service';
import { GlobalEliteProgressService } from './global-elite-progress.service';
import { GlobalEliteProjectsService } from './global-elite-projects.service';

/**
 * Global Elite administrative endpoints (Phase 9). Reads are open to all
 * administrative roles; every state change is limited to SUPER_ADMIN/ADMIN,
 * throttled and audited. No endpoint here accepts contributions, calculates
 * ownership, returns, distributions or touches wallets.
 */
@ApiTags('Global Elite (admin)')
@Controller('global-elite/admin')
@Roles(...ADMINISTRATIVE_ROLES)
export class GlobalEliteAdminController {
  constructor(
    private readonly projects: GlobalEliteProjectsService,
    private readonly applications: GlobalEliteApplicationsService,
    private readonly documents: GlobalEliteDocumentsService,
    private readonly progress: GlobalEliteProgressService,
  ) {}

  // ---- Projects ----------------------------------------------------------

  @Post('projects')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Create a Global Elite project (starts DRAFT, unpublished)' })
  @ApiCreatedResponse({ type: GlobalEliteProjectAdminDto })
  @ApiErrorResponses(400, 401, 403, 429)
  createProject(
    @CurrentMember() actor: AuthenticatedMember,
    @Body() dto: CreateGlobalEliteProjectDto,
  ): Promise<GlobalEliteProjectAdminDto> {
    return this.projects.create(actor, dto);
  }

  @Get('projects')
  @ApiOperation({ summary: 'List Global Elite projects (includes unpublished and internal notes)' })
  @ApiOkResponse({ type: GlobalEliteProjectListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listProjects(@Query() query: ListGlobalEliteProjectsQueryDto): Promise<GlobalEliteProjectListResponseDto> {
    return this.projects.adminList(query);
  }

  @Get('projects/:reference')
  @ApiOperation({ summary: 'Retrieve a Global Elite project' })
  @ApiOkResponse({ type: GlobalEliteProjectAdminDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getProject(@Param('reference') reference: string): Promise<GlobalEliteProjectAdminDto> {
    return this.projects.adminGet(reference);
  }

  @Patch('projects/:reference')
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Update Global Elite project information' })
  @ApiOkResponse({ type: GlobalEliteProjectAdminDto })
  @ApiErrorResponses(400, 401, 403, 404, 429)
  updateProject(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: UpdateGlobalEliteProjectDto,
  ): Promise<GlobalEliteProjectAdminDto> {
    return this.projects.update(actor, reference, dto);
  }

  @Post('projects/:reference/status')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Change project lifecycle status (validated transition, audited)' })
  @ApiOkResponse({ type: GlobalEliteProjectAdminDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  changeProjectStatus(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: ChangeGlobalEliteProjectStatusDto,
  ): Promise<GlobalEliteProjectAdminDto> {
    return this.projects.changeStatus(actor, reference, dto);
  }

  @Post('projects/:reference/publication')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Publish or unpublish the project information' })
  @ApiOkResponse({ type: GlobalEliteProjectAdminDto })
  @ApiErrorResponses(400, 401, 403, 404, 429)
  setProjectPublication(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: PublishGlobalEliteProjectDto,
  ): Promise<GlobalEliteProjectAdminDto> {
    return this.projects.setPublished(actor, reference, dto);
  }

  // ---- Applications ------------------------------------------------------

  @Get('applications')
  @ApiOperation({ summary: 'List and filter Global Elite investor applications' })
  @ApiOkResponse({ type: GlobalEliteApplicationListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listApplications(
    @Query() query: ListGlobalEliteApplicationsQueryDto,
  ): Promise<GlobalEliteApplicationListResponseDto> {
    return this.applications.adminList(query);
  }

  @Get('applications/:reference')
  @ApiOperation({ summary: 'Retrieve a Global Elite application with review information' })
  @ApiOkResponse({ type: GlobalEliteApplicationDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getApplication(@Param('reference') reference: string): Promise<GlobalEliteApplicationDto> {
    return this.applications.adminGet(reference);
  }

  @Patch('applications/:reference/review-notes')
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({ summary: 'Update administrative review notes for an application' })
  @ApiOkResponse({ type: GlobalEliteApplicationDto })
  @ApiErrorResponses(400, 401, 403, 404, 429)
  updateReviewNotes(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: AdminUpdateGlobalEliteApplicationDto,
  ): Promise<GlobalEliteApplicationDto> {
    return this.applications.adminUpdateReview(actor, reference, dto);
  }

  @Post('applications/:reference/start-review')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({ summary: 'Move a SUBMITTED application to UNDER_REVIEW' })
  @ApiOkResponse({ type: GlobalEliteApplicationDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  startReview(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
  ): Promise<GlobalEliteApplicationDto> {
    return this.applications.startReview(actor, reference);
  }

  @Post('applications/:reference/review')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Approve or reject an application under review',
    description:
      'Records an administrative decision only. It never creates a contribution, ownership allocation, wallet credit or distribution.',
  })
  @ApiOkResponse({ type: GlobalEliteApplicationDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  review(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: ReviewGlobalEliteApplicationDto,
  ): Promise<GlobalEliteApplicationDto> {
    return this.applications.review(actor, reference, dto);
  }

  // ---- Documents ---------------------------------------------------------

  @Post('documents')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({ summary: 'Register a Global Elite document (metadata + storage reference only)' })
  @ApiCreatedResponse({ type: GlobalEliteDocumentDto })
  @ApiErrorResponses(400, 401, 403, 404, 429)
  createDocument(
    @CurrentMember() actor: AuthenticatedMember,
    @Body() dto: CreateGlobalEliteDocumentDto,
  ): Promise<GlobalEliteDocumentDto> {
    return this.documents.create(actor, dto);
  }

  @Get('documents')
  @ApiOperation({ summary: 'List Global Elite document metadata' })
  @ApiOkResponse({ type: GlobalEliteDocumentListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listDocuments(
    @Query() query: ListGlobalEliteDocumentsQueryDto,
  ): Promise<GlobalEliteDocumentListResponseDto> {
    return this.documents.adminList(query);
  }

  @Get('documents/:reference')
  @ApiOperation({ summary: 'Retrieve Global Elite document metadata' })
  @ApiOkResponse({ type: GlobalEliteDocumentDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getDocument(@Param('reference') reference: string): Promise<GlobalEliteDocumentDto> {
    return this.documents.adminGet(reference);
  }

  @Patch('documents/:reference')
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({ summary: 'Update document metadata or access classification' })
  @ApiOkResponse({ type: GlobalEliteDocumentDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  updateDocument(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: UpdateGlobalEliteDocumentDto,
  ): Promise<GlobalEliteDocumentDto> {
    return this.documents.update(actor, reference, dto);
  }

  @Post('documents/:reference/publish')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({ summary: 'Publish a DRAFT document (supersedes the previous published version)' })
  @ApiOkResponse({ type: GlobalEliteDocumentDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  publishDocument(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
  ): Promise<GlobalEliteDocumentDto> {
    return this.documents.publish(actor, reference);
  }

  @Post('documents/:reference/withdraw')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({ summary: 'Withdraw a draft or published document with a reason' })
  @ApiOkResponse({ type: GlobalEliteDocumentDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  withdrawDocument(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: WithdrawGlobalEliteDocumentDto,
  ): Promise<GlobalEliteDocumentDto> {
    return this.documents.withdraw(actor, reference, dto);
  }

  // ---- Progress reports --------------------------------------------------

  @Post('progress-reports')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({ summary: 'Create a DRAFT construction progress report' })
  @ApiCreatedResponse({ type: GlobalEliteProgressReportDto })
  @ApiErrorResponses(400, 401, 403, 404, 429)
  createReport(
    @CurrentMember() actor: AuthenticatedMember,
    @Body() dto: CreateGlobalEliteProgressReportDto,
  ): Promise<GlobalEliteProgressReportDto> {
    return this.progress.create(actor, dto);
  }

  @Get('progress-reports')
  @ApiOperation({ summary: 'List construction progress reports' })
  @ApiOkResponse({ type: GlobalEliteProgressReportListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listReports(
    @Query() query: ListGlobalEliteProgressReportsQueryDto,
  ): Promise<GlobalEliteProgressReportListResponseDto> {
    return this.progress.adminList(query);
  }

  @Get('progress-reports/:reference')
  @ApiOperation({ summary: 'Retrieve a construction progress report' })
  @ApiOkResponse({ type: GlobalEliteProgressReportDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getReport(@Param('reference') reference: string): Promise<GlobalEliteProgressReportDto> {
    return this.progress.adminGet(reference);
  }

  @Patch('progress-reports/:reference')
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({ summary: 'Edit a DRAFT progress report (published reports are immutable)' })
  @ApiOkResponse({ type: GlobalEliteProgressReportDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  updateReport(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: UpdateGlobalEliteProgressReportDto,
  ): Promise<GlobalEliteProgressReportDto> {
    return this.progress.update(actor, reference, dto);
  }

  @Post('progress-reports/:reference/publish')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({ summary: 'Publish a DRAFT progress report' })
  @ApiOkResponse({ type: GlobalEliteProgressReportDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  publishReport(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: PublishGlobalEliteProgressReportDto,
  ): Promise<GlobalEliteProgressReportDto> {
    return this.progress.publish(actor, reference, dto.supersedesReference);
  }

  @Post('progress-reports/:reference/corrections')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({ summary: 'Create a new DRAFT version correcting a PUBLISHED progress report' })
  @ApiCreatedResponse({ type: GlobalEliteProgressReportDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  correctReport(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: UpdateGlobalEliteProgressReportDto,
  ): Promise<GlobalEliteProgressReportDto> {
    return this.progress.createCorrection(actor, reference, dto);
  }

  @Post('progress-reports/:reference/withdraw')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({ summary: 'Withdraw a progress report with a reason' })
  @ApiOkResponse({ type: GlobalEliteProgressReportDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  withdrawReport(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: WithdrawGlobalEliteProgressReportDto,
  ): Promise<GlobalEliteProgressReportDto> {
    return this.progress.withdraw(actor, reference, dto);
  }
}