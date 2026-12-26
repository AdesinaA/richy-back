import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ADMINISTRATIVE_ROLES, MEMBER_MANAGEMENT_ROLES } from '../common/enums/member-role.enum';
import { BatchesService } from './batches.service';
import {
  AdminListEntitlementsQueryDto,
  CancelBatchDto,
  CreateBatchDto,
  CreatePolicyDto,
  ListBatchesQueryDto,
  ListPoliciesQueryDto,
} from './dto/accounting.dto';
import {
  DistributionBatchDto,
  DistributionBatchListResponseDto,
  DistributionPolicyDto,
  DistributionPolicyListResponseDto,
  EntitlementDto,
  EntitlementListResponseDto,
} from './dto/accounting-response.dto';
import { EntitlementsService } from './entitlements.service';
import { PoliciesService } from './policies.service';

/**
 * Administrative distribution endpoints (Phase 8): versioned policies,
 * quarterly distribution batches and member entitlements. No endpoint
 * activates a policy or calculates entitlements without explicitly configured
 * policy terms, and every state change is limited to SUPER_ADMIN/ADMIN,
 * throttled and audited.
 */
@ApiTags('Investment distributions (admin)')
@Controller('accounting/admin')
@Roles(...ADMINISTRATIVE_ROLES)
export class DistributionsAdminController {
  constructor(
    private readonly policies: PoliciesService,
    private readonly batches: BatchesService,
    private readonly entitlements: EntitlementsService,
  ) {}

  // ---- Policies ----------------------------------------------------------

  @Post('policies')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Create a draft distribution policy version',
    description:
      'All financial terms must be supplied explicitly: there are no default allocation formulas, reserve rates or deductions. Policies are immutable; changes create a new version.',
  })
  @ApiCreatedResponse({ type: DistributionPolicyDto })
  @ApiErrorResponses(400, 401, 403, 429)
  createPolicy(
    @CurrentMember() actor: AuthenticatedMember,
    @Body() dto: CreatePolicyDto,
  ): Promise<DistributionPolicyDto> {
    return this.policies.createDraft(actor, dto);
  }

  @Get('policies')
  @ApiOperation({ summary: 'List distribution policy versions' })
  @ApiOkResponse({ type: DistributionPolicyListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listPolicies(@Query() query: ListPoliciesQueryDto): Promise<DistributionPolicyListResponseDto> {
    return this.policies.list(query);
  }

  @Get('policies/:version')
  @ApiOperation({ summary: 'Retrieve a distribution policy version' })
  @ApiOkResponse({ type: DistributionPolicyDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getPolicy(@Param('version') version: string): Promise<DistributionPolicyDto> {
    return this.policies.get(version);
  }

  @Post('policies/:version/approve')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Approve a valid DRAFT policy version' })
  @ApiOkResponse({ type: DistributionPolicyDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  approvePolicy(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('version') version: string,
  ): Promise<DistributionPolicyDto> {
    return this.policies.approve(actor, version);
  }

  @Post('policies/:version/activate')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Activate an APPROVED policy version (one active policy per currency)',
    description: 'Refused when the allocation method or parameters are incomplete or unsupported.',
  })
  @ApiOkResponse({ type: DistributionPolicyDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  activatePolicy(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('version') version: string,
  ): Promise<DistributionPolicyDto> {
    return this.policies.activate(actor, version);
  }

  @Post('policies/:version/deactivate')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Deactivate an ACTIVE policy version (audited)' })
  @ApiOkResponse({ type: DistributionPolicyDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  deactivatePolicy(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('version') version: string,
  ): Promise<DistributionPolicyDto> {
    return this.policies.deactivate(actor, version);
  }

  // ---- Batches -----------------------------------------------------------

  @Post('batches')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Create a DRAFT distribution batch for a project, period, snapshot and policy version',
  })
  @ApiCreatedResponse({ type: DistributionBatchDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  createBatch(
    @CurrentMember() actor: AuthenticatedMember,
    @Body() dto: CreateBatchDto,
  ): Promise<DistributionBatchDto> {
    return this.batches.create(actor, dto);
  }

  @Get('batches')
  @ApiOperation({ summary: 'List distribution batches' })
  @ApiOkResponse({ type: DistributionBatchListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listBatches(@Query() query: ListBatchesQueryDto): Promise<DistributionBatchListResponseDto> {
    return this.batches.list(query);
  }

  @Get('batches/:reference')
  @ApiOperation({ summary: 'Retrieve a distribution batch' })
  @ApiOkResponse({ type: DistributionBatchDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getBatch(@Param('reference') reference: string): Promise<DistributionBatchDto> {
    return this.batches.get(reference);
  }

  @Get('batches/:reference/entitlements')
  @ApiOperation({ summary: 'List member entitlements for a distribution batch' })
  @ApiOkResponse({ type: EntitlementListResponseDto })
  @ApiErrorResponses(401, 403, 429)
  listBatchEntitlements(
    @Param('reference') reference: string,
    @Query() query: AdminListEntitlementsQueryDto,
  ): Promise<EntitlementListResponseDto> {
    return this.entitlements.adminList({ ...query, batch: reference });
  }

  @Post('batches/:reference/calculate')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Calculate the batch plan when an ACTIVE approved policy exists',
    description:
      'Requires an ACTIVE applicable policy with a supported allocation method, a current performance snapshot and fully approved financial entries. Fails without creating any entitlement when no policy applies.',
  })
  @ApiOkResponse({ type: DistributionBatchDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  calculateBatch(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
  ): Promise<DistributionBatchDto> {
    return this.batches.calculate(actor, reference);
  }

  @Post('batches/:reference/submit')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Submit a CALCULATED batch for review' })
  @ApiOkResponse({ type: DistributionBatchDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  submitBatch(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
  ): Promise<DistributionBatchDto> {
    return this.batches.submitForReview(actor, reference);
  }

  @Post('batches/:reference/approve')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Approve an UNDER_REVIEW batch (idempotent; atomic entitlements and optional wallet credits)',
  })
  @ApiOkResponse({ type: DistributionBatchDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  approveBatch(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
  ): Promise<DistributionBatchDto> {
    return this.batches.approve(actor, reference);
  }

  @Post('batches/:reference/cancel')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Cancel an unapproved batch with a mandatory reason' })
  @ApiOkResponse({ type: DistributionBatchDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  cancelBatch(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: CancelBatchDto,
  ): Promise<DistributionBatchDto> {
    return this.batches.cancel(actor, reference, dto);
  }

  // ---- Entitlements ------------------------------------------------------

  @Get('entitlements')
  @ApiOperation({ summary: 'List member distribution entitlements with filters' })
  @ApiOkResponse({ type: EntitlementListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listEntitlements(@Query() query: AdminListEntitlementsQueryDto): Promise<EntitlementListResponseDto> {
    return this.entitlements.adminList(query);
  }

  @Get('entitlements/:reference')
  @ApiOperation({ summary: 'Retrieve a member distribution entitlement' })
  @ApiOkResponse({ type: EntitlementDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getEntitlement(@Param('reference') reference: string): Promise<EntitlementDto> {
    return this.entitlements.adminGet(reference);
  }

  @Post('entitlements/:reference/credit')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 40, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Credit an approved entitlement to the member wallet (only for MANUAL_ADMIN_CREDIT policies; idempotent)',
  })
  @ApiOkResponse({ type: EntitlementDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  creditEntitlement(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
  ): Promise<EntitlementDto> {
    return this.entitlements.credit(actor, reference);
  }
}