import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ADMINISTRATIVE_ROLES, MEMBER_MANAGEMENT_ROLES } from '../common/enums/member-role.enum';
import { AllocationsService } from './allocations.service';
import {
  CalculatePerformanceDto,
  ChangeProjectStatusDto,
  CompensateFinancialEntryDto,
  ComparePerformanceQueryDto,
  CreateAllocationDto,
  CreateFinancialEntryDto,
  CreatePeriodDto,
  CreateProjectDto,
  ListAllocationsQueryDto,
  ListFinancialEntriesQueryDto,
  ListPerformanceQueryDto,
  ListPeriodsQueryDto,
  ListProjectsQueryDto,
  RejectFinancialEntryDto,
  UpdateProjectDto,
} from './dto/accounting.dto';
import {
  AllocationDto,
  AllocationListResponseDto,
  FinancialEntryDto,
  FinancialEntryListResponseDto,
  PeriodDto,
  PeriodListResponseDto,
  PerformanceComparisonDto,
  PerformanceSnapshotDto,
  PerformanceSnapshotListResponseDto,
  ProjectDto,
  ProjectListResponseDto,
  ReconciliationReportDto,
} from './dto/accounting-response.dto';
import { LedgerService } from './ledger.service';
import { PerformanceService } from './performance.service';
import { PeriodsService } from './periods.service';
import { ProjectsService } from './projects.service';
import { ReconciliationService } from './reconciliation.service';

/**
 * Administrative investment-accounting endpoints (Phase 8): projects,
 * allocations, immutable project financial entries, quarterly periods,
 * performance snapshots and reconciliation. Reads are open to all
 * administrative roles; every state change is limited to SUPER_ADMIN/ADMIN,
 * throttled and audited.
 */
@ApiTags('Investment accounting (admin)')
@Controller('accounting/admin')
@Roles(...ADMINISTRATIVE_ROLES)
export class AccountingAdminController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly allocations: AllocationsService,
    private readonly ledger: LedgerService,
    private readonly periods: PeriodsService,
    private readonly performance: PerformanceService,
    private readonly reconciliation: ReconciliationService,
  ) {}

  // ---- Projects ----------------------------------------------------------

  @Post('projects')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Create an investment project (starts in DRAFT)' })
  @ApiCreatedResponse({ type: ProjectDto })
  @ApiErrorResponses(400, 401, 403, 429)
  createProject(@CurrentMember() actor: AuthenticatedMember, @Body() dto: CreateProjectDto): Promise<ProjectDto> {
    return this.projects.create(actor, dto);
  }

  @Get('projects')
  @ApiOperation({ summary: 'List investment projects' })
  @ApiOkResponse({ type: ProjectListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listProjects(@Query() query: ListProjectsQueryDto): Promise<ProjectListResponseDto> {
    return this.projects.list(query);
  }

  @Get('projects/:reference')
  @ApiOperation({ summary: 'Retrieve an investment project' })
  @ApiOkResponse({ type: ProjectDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getProject(@Param('reference') reference: string): Promise<ProjectDto> {
    return this.projects.get(reference);
  }

  @Patch('projects/:reference')
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Update permitted project metadata (name, description, location only)' })
  @ApiOkResponse({ type: ProjectDto })
  @ApiErrorResponses(400, 401, 403, 404, 429)
  updateProject(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: UpdateProjectDto,
  ): Promise<ProjectDto> {
    return this.projects.updateMetadata(actor, reference, dto);
  }

  @Post('projects/:reference/status')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Change project status (validated transition, audited)' })
  @ApiOkResponse({ type: ProjectDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  changeProjectStatus(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: ChangeProjectStatusDto,
  ): Promise<ProjectDto> {
    return this.projects.changeStatus(actor, reference, dto);
  }

  // ---- Allocations -------------------------------------------------------

  @Post('allocations')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Allocate a qualifying ACTIVE investment to an ACTIVE project',
    description:
      'No automatic allocation exists. The investment must be ACTIVE with an investment-cycle approval; the full amount is allocated once to a project of matching currency. Partial allocations are not permitted.',
  })
  @ApiCreatedResponse({ type: AllocationDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  createAllocation(
    @CurrentMember() actor: AuthenticatedMember,
    @Body() dto: CreateAllocationDto,
  ): Promise<AllocationDto> {
    return this.allocations.create(actor, dto);
  }

  @Get('allocations')
  @ApiOperation({ summary: 'List investment allocations' })
  @ApiOkResponse({ type: AllocationListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listAllocations(@Query() query: ListAllocationsQueryDto): Promise<AllocationListResponseDto> {
    return this.allocations.list(query);
  }

  @Get('allocations/investment/:investmentReference/history')
  @ApiOperation({ summary: 'View allocation history for an investment' })
  @ApiOkResponse({ type: AllocationListResponseDto })
  @ApiErrorResponses(401, 403, 429)
  allocationHistory(
    @Param('investmentReference') investmentReference: string,
  ): Promise<AllocationListResponseDto> {
    return this.allocations.historyForInvestment(investmentReference);
  }

  @Get('allocations/:reference')
  @ApiOperation({ summary: 'Retrieve an investment allocation' })
  @ApiOkResponse({ type: AllocationDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getAllocation(@Param('reference') reference: string): Promise<AllocationDto> {
    return this.allocations.get(reference);
  }

  // ---- Financial entries -------------------------------------------------

  @Post('entries')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Record a project income, expense, reserve or adjustment entry (starts PENDING)',
    description:
      'Investment contributions and unrealized appreciation have no entry type and are rejected. ADJUSTMENT entries require a mandatory reason. Entries are immutable; corrections use compensating adjustments.',
  })
  @ApiCreatedResponse({ type: FinancialEntryDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  recordEntry(
    @CurrentMember() actor: AuthenticatedMember,
    @Body() dto: CreateFinancialEntryDto,
  ): Promise<FinancialEntryDto> {
    return this.ledger.record(actor, dto);
  }

  @Get('entries')
  @ApiOperation({ summary: 'List and filter project financial entries' })
  @ApiOkResponse({ type: FinancialEntryListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listEntries(@Query() query: ListFinancialEntriesQueryDto): Promise<FinancialEntryListResponseDto> {
    return this.ledger.list(query);
  }

  @Get('entries/:reference')
  @ApiOperation({ summary: 'Retrieve a project financial entry' })
  @ApiOkResponse({ type: FinancialEntryDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getEntry(@Param('reference') reference: string): Promise<FinancialEntryDto> {
    return this.ledger.get(reference);
  }

  @Post('entries/:reference/approve')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({ summary: 'Approve a PENDING financial entry (idempotent)' })
  @ApiOkResponse({ type: FinancialEntryDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  approveEntry(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
  ): Promise<FinancialEntryDto> {
    return this.ledger.approve(actor, reference);
  }

  @Post('entries/:reference/reject')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({ summary: 'Reject a PENDING financial entry with a mandatory reason' })
  @ApiOkResponse({ type: FinancialEntryDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  rejectEntry(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: RejectFinancialEntryDto,
  ): Promise<FinancialEntryDto> {
    return this.ledger.reject(actor, reference, dto.reason);
  }

  @Post('entries/:reference/compensate')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({ summary: 'Record a compensating ADJUSTMENT against an APPROVED entry in an OPEN period' })
  @ApiCreatedResponse({ type: FinancialEntryDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  compensateEntry(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: CompensateFinancialEntryDto,
  ): Promise<FinancialEntryDto> {
    return this.ledger.compensate(actor, reference, dto);
  }

  // ---- Periods -----------------------------------------------------------

  @Post('periods')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Create a quarterly accounting period (DRAFT)' })
  @ApiCreatedResponse({ type: PeriodDto })
  @ApiErrorResponses(400, 401, 403, 409, 429)
  createPeriod(@CurrentMember() actor: AuthenticatedMember, @Body() dto: CreatePeriodDto): Promise<PeriodDto> {
    return this.periods.create(actor, dto);
  }

  @Get('periods')
  @ApiOperation({ summary: 'List accounting periods' })
  @ApiOkResponse({ type: PeriodListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listPeriods(@Query() query: ListPeriodsQueryDto): Promise<PeriodListResponseDto> {
    return this.periods.list(query);
  }

  @Get('periods/:reference')
  @ApiOperation({ summary: 'Retrieve an accounting period' })
  @ApiOkResponse({ type: PeriodDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getPeriod(@Param('reference') reference: string): Promise<PeriodDto> {
    return this.periods.get(reference);
  }

  @Post('periods/:reference/open')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Open a DRAFT period for postings' })
  @ApiOkResponse({ type: PeriodDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  openPeriod(@CurrentMember() actor: AuthenticatedMember, @Param('reference') reference: string): Promise<PeriodDto> {
    return this.periods.open(actor, reference);
  }

  @Post('periods/:reference/submit')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Submit an OPEN period for review' })
  @ApiOkResponse({ type: PeriodDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  submitPeriod(@CurrentMember() actor: AuthenticatedMember, @Param('reference') reference: string): Promise<PeriodDto> {
    return this.periods.submitForReview(actor, reference);
  }

  @Post('periods/:reference/close')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Close a period under review (immutable afterwards)' })
  @ApiOkResponse({ type: PeriodDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  closePeriod(@CurrentMember() actor: AuthenticatedMember, @Param('reference') reference: string): Promise<PeriodDto> {
    return this.periods.close(actor, reference);
  }

  // ---- Performance -------------------------------------------------------

  @Post('performance/calculate')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Calculate project performance for a period (creates a new versioned snapshot)',
    description:
      'Reproducible from APPROVED financial entries only. Historical snapshots are never overwritten; corrections produce a new version.',
  })
  @ApiCreatedResponse({ type: PerformanceSnapshotDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  calculatePerformance(
    @CurrentMember() actor: AuthenticatedMember,
    @Body() dto: CalculatePerformanceDto,
  ): Promise<PerformanceSnapshotDto> {
    return this.performance.calculate(actor, dto);
  }

  @Get('performance')
  @ApiOperation({ summary: 'List performance calculation snapshots' })
  @ApiOkResponse({ type: PerformanceSnapshotListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listPerformance(@Query() query: ListPerformanceQueryDto): Promise<PerformanceSnapshotListResponseDto> {
    return this.performance.list(query);
  }

  @Get('performance/compare')
  @ApiOperation({ summary: 'Compare two performance snapshot versions (to minus from)' })
  @ApiOkResponse({ type: PerformanceComparisonDto })
  @ApiErrorResponses(400, 401, 403, 404, 429)
  comparePerformance(@Query() query: ComparePerformanceQueryDto): Promise<PerformanceComparisonDto> {
    return this.performance.compare(query.from, query.to);
  }

  @Get('performance/:reference')
  @ApiOperation({ summary: 'Retrieve a performance calculation snapshot' })
  @ApiOkResponse({ type: PerformanceSnapshotDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getPerformance(@Param('reference') reference: string): Promise<PerformanceSnapshotDto> {
    return this.performance.get(reference);
  }

  // ---- Reconciliation ----------------------------------------------------

  @Get('reconciliation/project')
  @ApiOperation({ summary: 'Read-only project reconciliation report' })
  @ApiOkResponse({ type: ReconciliationReportDto })
  @ApiErrorResponses(401, 403, 404, 429)
  reconcileProject(
    @CurrentMember() actor: AuthenticatedMember,
    @Query('project') project?: string,
  ): Promise<ReconciliationReportDto> {
    return this.reconciliation.reconcileProject(actor, project);
  }

  @Get('reconciliation/period')
  @ApiOperation({ summary: 'Read-only period reconciliation report' })
  @ApiOkResponse({ type: ReconciliationReportDto })
  @ApiErrorResponses(401, 403, 404, 429)
  reconcilePeriod(
    @CurrentMember() actor: AuthenticatedMember,
    @Query('period') period?: string,
  ): Promise<ReconciliationReportDto> {
    return this.reconciliation.reconcilePeriod(actor, period);
  }

  @Get('reconciliation/distribution')
  @ApiOperation({ summary: 'Read-only distribution reconciliation report' })
  @ApiOkResponse({ type: ReconciliationReportDto })
  @ApiErrorResponses(401, 403, 429)
  reconcileDistributions(@CurrentMember() actor: AuthenticatedMember): Promise<ReconciliationReportDto> {
    return this.reconciliation.reconcileDistributions(actor);
  }

  @Get('reconciliation/wallet')
  @ApiOperation({ summary: 'Read-only distribution wallet credit and payout settlement reconciliation report' })
  @ApiOkResponse({ type: ReconciliationReportDto })
  @ApiErrorResponses(401, 403, 429)
  reconcileWallet(@CurrentMember() actor: AuthenticatedMember): Promise<ReconciliationReportDto> {
    return this.reconciliation.reconcileWalletIntegration(actor);
  }
}