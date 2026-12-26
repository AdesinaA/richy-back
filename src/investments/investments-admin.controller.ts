import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ADMINISTRATIVE_ROLES, MEMBER_MANAGEMENT_ROLES } from '../common/enums/member-role.enum';
import {
  AdminInvestmentListQueryDto,
  AdminInvestmentPackageListQueryDto,
  CreateInvestmentPackageDto,
  UpdateInvestmentPackageStatusDto,
} from './dto/investment-query.dto';
import {
  InvestmentAdminListResponseDto,
  InvestmentDetailResponseDto,
  InvestmentPackageAdminListResponseDto,
  InvestmentPackageAdminResponseDto,
} from './dto/investment-response.dto';
import { InvestmentPackageStatus } from './enums/investment-package-status.enum';
import { InvestmentPackagesService } from './investment-packages.service';
import { InvestmentsService } from './investments.service';

/**
 * Administrative package catalogue and investment record access. Reads are
 * open to support staff; package creation and activation changes are limited
 * to super admins and admins and are always audited.
 */
@ApiTags('Investments (admin)')
@Controller('investments/admin')
@Roles(...ADMINISTRATIVE_ROLES)
export class InvestmentsAdminController {
  constructor(
    private readonly packages: InvestmentPackagesService,
    private readonly investments: InvestmentsService,
  ) {}

  @Get('packages')
  @ApiOperation({ summary: 'List all investment packages, including inactive ones' })
  @ApiOkResponse({ type: InvestmentPackageAdminListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listPackages(@Query() query: AdminInvestmentPackageListQueryDto): Promise<InvestmentPackageAdminListResponseDto> {
    return this.packages.adminList(query);
  }

  @Post('packages')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Create an investment package (audited)',
    description:
      'Amounts are integer minor units and immutable once created. Duplicate identifiers and duplicate active amounts in the same currency are rejected.',
  })
  @ApiCreatedResponse({ type: InvestmentPackageAdminResponseDto })
  @ApiErrorResponses(400, 401, 403, 409, 429)
  createPackage(
    @CurrentMember() actor: AuthenticatedMember,
    @Body() dto: CreateInvestmentPackageDto,
  ): Promise<InvestmentPackageAdminResponseDto> {
    return this.packages.create(actor, dto);
  }

  @Get('packages/:packageId')
  @ApiOperation({ summary: 'Get an investment package (active or inactive)' })
  @ApiOkResponse({ type: InvestmentPackageAdminResponseDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getPackage(@Param('packageId') packageId: string): Promise<InvestmentPackageAdminResponseDto> {
    return this.packages.adminGet(packageId);
  }

  @Post('packages/:packageId/activate')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @ApiOperation({ summary: 'Activate an investment package (audited)' })
  @ApiOkResponse({ type: InvestmentPackageAdminResponseDto })
  @ApiErrorResponses(401, 403, 404, 409, 429)
  activatePackage(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('packageId') packageId: string,
  ): Promise<InvestmentPackageAdminResponseDto> {
    return this.packages.setStatus(actor, packageId, InvestmentPackageStatus.Active);
  }

  @Post('packages/:packageId/deactivate')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @ApiOperation({
    summary: 'Deactivate an investment package (audited)',
    description: 'Existing investment records keep their package snapshot untouched.',
  })
  @ApiOkResponse({ type: InvestmentPackageAdminResponseDto })
  @ApiErrorResponses(401, 403, 404, 429)
  deactivatePackage(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('packageId') packageId: string,
  ): Promise<InvestmentPackageAdminResponseDto> {
    return this.packages.setStatus(actor, packageId, InvestmentPackageStatus.Inactive);
  }

  @Get()
  @ApiOperation({ summary: 'List investment records with filters' })
  @ApiOkResponse({ type: InvestmentAdminListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  list(@Query() query: AdminInvestmentListQueryDto): Promise<InvestmentAdminListResponseDto> {
    return this.investments.adminListInvestments(query);
  }

  @Get(':reference')
  @ApiOperation({ summary: 'Inspect an investment record and its append-only audit history' })
  @ApiOkResponse({ type: InvestmentDetailResponseDto })
  @ApiErrorResponses(401, 403, 404, 429)
  detail(@Param('reference') reference: string): Promise<InvestmentDetailResponseDto> {
    return this.investments.adminGetInvestment(reference);
  }
}