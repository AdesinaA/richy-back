import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ADMINISTRATIVE_ROLES, MEMBER_MANAGEMENT_ROLES } from '../common/enums/member-role.enum';
import { CommissionRulesService } from './commission-rules.service';
import { CommissionsService } from './commissions.service';
import { InvestmentApprovalsService } from './investment-approvals.service';
import { InvestmentCyclesService } from './investment-cycles.service';
import {
  ApproveInvestmentDto,
  CancelCommissionDto,
  CancelCycleDto,
  CreateCommissionRuleDto,
  CreateCycleDto,
  EligibleInvestmentsQueryDto,
  ListCommissionsQueryDto,
  ListCyclesQueryDto,
  RecordCommissionPaymentDto,
} from './dto/cycle.dto';
import {
  CommissionDetailResponseDto,
  CommissionDto,
  CommissionGenerationSummaryDto,
  CommissionListResponseDto,
  CommissionRuleDto,
  CommissionRuleListResponseDto,
  EligibleInvestmentListResponseDto,
  InvestmentApprovalDto,
  InvestmentApprovalListResponseDto,
  InvestmentCycleDto,
  InvestmentCycleListResponseDto,
} from './dto/cycle-response.dto';

/**
 * Administrative investment-cycle, approval and commission endpoints.
 * Reads are open to administrative roles; every state-changing action is
 * limited to super admins and admins and is always audited with the actor.
 * No endpoint accepts a client-supplied amount, currency, rate, generation,
 * beneficiary or rule version.
 */
@ApiTags('Investment cycles & commissions (admin)')
@Controller('commissions/admin')
@Roles(...ADMINISTRATIVE_ROLES)
export class CommissionsAdminController {
  constructor(
    private readonly cycles: InvestmentCyclesService,
    private readonly rules: CommissionRulesService,
    private readonly approvals: InvestmentApprovalsService,
    private readonly commissions: CommissionsService,
  ) {}

  // ---- Investment cycles --------------------------------------------------

  @Post('cycles')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Create an investment cycle (audited, starts in DRAFT)' })
  @ApiCreatedResponse({ type: InvestmentCycleDto })
  @ApiErrorResponses(400, 401, 403, 409, 429)
  createCycle(
    @CurrentMember() actor: AuthenticatedMember,
    @Body() dto: CreateCycleDto,
  ): Promise<InvestmentCycleDto> {
    return this.cycles.create(actor, dto);
  }

  @Get('cycles')
  @ApiOperation({ summary: 'List investment cycles, newest first' })
  @ApiOkResponse({ type: InvestmentCycleListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listCycles(@Query() query: ListCyclesQueryDto): Promise<InvestmentCycleListResponseDto> {
    return this.cycles.list(query);
  }

  @Get('cycles/:cycleId')
  @ApiOperation({ summary: 'Get an investment cycle' })
  @ApiOkResponse({ type: InvestmentCycleDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getCycle(@Param('cycleId') cycleId: string): Promise<InvestmentCycleDto> {
    return this.cycles.get(cycleId);
  }

  @Post('cycles/:cycleId/open')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @ApiOperation({ summary: 'Open an investment cycle so it can accept approvals (audited)' })
  @ApiOkResponse({ type: InvestmentCycleDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  openCycle(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('cycleId') cycleId: string,
  ): Promise<InvestmentCycleDto> {
    return this.cycles.open(actor, cycleId);
  }

  @Post('cycles/:cycleId/close')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @ApiOperation({ summary: 'Close an investment cycle; existing approvals stay valid (audited)' })
  @ApiOkResponse({ type: InvestmentCycleDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  closeCycle(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('cycleId') cycleId: string,
  ): Promise<InvestmentCycleDto> {
    return this.cycles.close(actor, cycleId);
  }

  @Post('cycles/:cycleId/cancel')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @ApiOperation({ summary: 'Cancel an investment cycle with a mandatory reason (audited)' })
  @ApiOkResponse({ type: InvestmentCycleDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  cancelCycle(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('cycleId') cycleId: string,
    @Body() dto: CancelCycleDto,
  ): Promise<InvestmentCycleDto> {
    return this.cycles.cancel(actor, cycleId, dto);
  }

  // ---- Commission rules ---------------------------------------------------

  @Post('rules')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @ApiOperation({
    summary: 'Create a commission-rule version (audited, starts in DRAFT)',
    description:
      'Rates are basis points of the original investment amount. A rule version is immutable once created; create a new version to change the scheme.',
  })
  @ApiCreatedResponse({ type: CommissionRuleDto })
  @ApiErrorResponses(400, 401, 403, 409, 429)
  createRule(
    @CurrentMember() actor: AuthenticatedMember,
    @Body() dto: CreateCommissionRuleDto,
  ): Promise<CommissionRuleDto> {
    return this.rules.create(actor, dto);
  }

  @Get('rules')
  @ApiOperation({ summary: 'List commission-rule versions, newest first' })
  @ApiOkResponse({ type: CommissionRuleListResponseDto })
  @ApiErrorResponses(401, 403, 429)
  listRules(): Promise<CommissionRuleListResponseDto> {
    return this.rules.list();
  }

  @Get('rules/:versionId')
  @ApiOperation({ summary: 'Get a commission-rule version' })
  @ApiOkResponse({ type: CommissionRuleDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getRule(@Param('versionId') versionId: string): Promise<CommissionRuleDto> {
    return this.rules.get(versionId);
  }

  @Post('rules/:versionId/activate')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @ApiOperation({
    summary: 'Activate a commission-rule version (audited)',
    description: 'Activation supersedes the previously active version for the same currency.',
  })
  @ApiOkResponse({ type: CommissionRuleDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  activateRule(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('versionId') versionId: string,
  ): Promise<CommissionRuleDto> {
    return this.rules.activate(actor, versionId);
  }

  @Post('rules/:versionId/deactivate')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @ApiOperation({
    summary: 'Deactivate an unused commission-rule version (audited)',
    description: 'A version that has already generated commissions cannot be deactivated; activate a new version instead.',
  })
  @ApiOkResponse({ type: CommissionRuleDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  deactivateRule(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('versionId') versionId: string,
  ): Promise<CommissionRuleDto> {
    return this.rules.deactivate(actor, versionId);
  }

  // ---- Investment approval ------------------------------------------------

  @Get('approvals/eligible-investments')
  @ApiOperation({ summary: 'List ACTIVE investments eligible for cycle approval' })
  @ApiOkResponse({ type: EligibleInvestmentListResponseDto })
  @ApiErrorResponses(400, 401, 403, 404, 429)
  listEligibleInvestments(
    @Query() query: EligibleInvestmentsQueryDto,
  ): Promise<EligibleInvestmentListResponseDto> {
    return this.approvals.listEligibleInvestments(query);
  }

  @Post('approvals/investments/:reference')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Approve an investment for a cycle and generate commissions atomically (audited)',
    description:
      'Idempotent: a repeated request for the same investment and cycle returns the original approval and generates no additional commissions.',
  })
  @ApiOkResponse({ type: InvestmentApprovalDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  approveInvestment(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: ApproveInvestmentDto,
  ): Promise<InvestmentApprovalDto> {
    return this.approvals.approveInvestment(actor, reference, dto);
  }

  @Get('approvals/investments/:reference/history')
  @ApiOperation({ summary: "Retrieve an investment's cycle approval history" })
  @ApiOkResponse({ type: InvestmentApprovalListResponseDto })
  @ApiErrorResponses(401, 403, 404, 429)
  approvalHistory(@Param('reference') reference: string): Promise<InvestmentApprovalListResponseDto> {
    return this.approvals.getApprovalHistory(reference);
  }

  @Get('approvals/:approvalReference/summary')
  @ApiOperation({ summary: 'Retrieve the commission-generation summary for an approval' })
  @ApiOkResponse({ type: CommissionGenerationSummaryDto })
  @ApiErrorResponses(401, 403, 404, 429)
  generationSummary(
    @Param('approvalReference') approvalReference: string,
  ): Promise<CommissionGenerationSummaryDto> {
    return this.approvals.getGenerationSummary(approvalReference);
  }

  // ---- Commission ledger --------------------------------------------------

  @Get()
  @ApiOperation({ summary: 'List commissions with filters (beneficiary, investor, investment, cycle, generation, status, currency, date range)' })
  @ApiOkResponse({ type: CommissionListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listCommissions(@Query() query: ListCommissionsQueryDto): Promise<CommissionListResponseDto> {
    return this.commissions.list(query);
  }

  @Get(':reference')
  @ApiOperation({ summary: 'Retrieve a commission and its append-only audit history' })
  @ApiOkResponse({ type: CommissionDetailResponseDto })
  @ApiErrorResponses(401, 403, 404, 429)
  commissionDetail(@Param('reference') reference: string): Promise<CommissionDetailResponseDto> {
    return this.commissions.getDetail(reference);
  }

  @Post(':reference/approve')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @ApiOperation({ summary: 'Approve a PENDING commission for settlement (audited)' })
  @ApiOkResponse({ type: CommissionDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  approveCommission(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
  ): Promise<CommissionDto> {
    return this.commissions.approveCommission(actor, reference);
  }

  @Post(':reference/pay')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @ApiOperation({
    summary: 'Record the payment of an APPROVED commission (audited)',
    description: 'Stores the settlement reference only; no wallet or withdrawal is created in this phase.',
  })
  @ApiOkResponse({ type: CommissionDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  payCommission(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: RecordCommissionPaymentDto,
  ): Promise<CommissionDto> {
    return this.commissions.recordPayment(actor, reference, dto);
  }

  @Post(':reference/reverse')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @ApiOperation({
    summary: 'Reverse a commission with a mandatory reason (audited)',
    description:
      'The original record is preserved. Reversing a PAID commission additionally creates an explicit compensating record.',
  })
  @ApiOkResponse({ type: CommissionDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  reverseCommission(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: CancelCommissionDto,
  ): Promise<CommissionDto> {
    return this.commissions.reverseCommission(actor, reference, dto);
  }
}