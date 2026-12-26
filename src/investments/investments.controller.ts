import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import { Public } from '../common/decorators/public.decorator';
import { InitiateInvestmentDto, InvestmentListQueryDto } from './dto/investment-query.dto';
import {
  InvestmentDetailResponseDto,
  InvestmentInitiationResponseDto,
  InvestmentListResponseDto,
  InvestmentPackageListResponseDto,
  InvestmentPackageResponseDto,
} from './dto/investment-response.dto';
import { InvestmentPackagesService } from './investment-packages.service';
import { InvestmentsService } from './investments.service';

@ApiTags('Investments')
@Controller('investments')
export class InvestmentsController {
  constructor(
    private readonly packages: InvestmentPackagesService,
    private readonly investments: InvestmentsService,
  ) {}

  @Public()
  @Get('packages')
  @ApiOperation({
    summary: 'List active investment packages',
    description: 'Only ACTIVE packages are exposed; deactivated packages are never returned here.',
  })
  @ApiOkResponse({ type: InvestmentPackageListResponseDto })
  @ApiErrorResponses(429)
  listPackages(): Promise<InvestmentPackageListResponseDto> {
    return this.packages.listActive();
  }

  @Public()
  @Get('packages/:packageId')
  @ApiOperation({
    summary: 'Get an active investment package',
    description: 'Inactive or unknown packages answer 404 for member-facing access.',
  })
  @ApiOkResponse({ type: InvestmentPackageResponseDto })
  @ApiErrorResponses(404, 429)
  getPackage(@Param('packageId') packageId: string): Promise<InvestmentPackageResponseDto> {
    return this.packages.getActive(packageId);
  }

  @Get('me')
  @ApiOperation({ summary: 'List the authenticated member investment records' })
  @ApiOkResponse({ type: InvestmentListResponseDto })
  @ApiErrorResponses(401, 429)
  listOwn(
    @CurrentMember() member: AuthenticatedMember,
    @Query() query: InvestmentListQueryDto,
  ): Promise<InvestmentListResponseDto> {
    return this.investments.listOwnInvestments(member, query);
  }

  @Post('me')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Initiate an investment record (PENDING_PAYMENT)',
    description:
      'The server takes the amount and currency from the stored package; clients cannot submit a price. The investment becomes ACTIVE only after a trusted payment verification. It never activates on request.',
  })
  @ApiCreatedResponse({ type: InvestmentInitiationResponseDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429, 503)
  initiate(
    @CurrentMember() member: AuthenticatedMember,
    @Body() dto: InitiateInvestmentDto,
  ): Promise<InvestmentInitiationResponseDto> {
    return this.investments.initiateInvestment(member, dto);
  }

  @Get('me/:reference')
  @ApiOperation({ summary: 'Get one of the authenticated member investment records' })
  @ApiOkResponse({ type: InvestmentDetailResponseDto })
  @ApiErrorResponses(401, 404, 429)
  getOwn(
    @CurrentMember() member: AuthenticatedMember,
    @Param('reference') reference: string,
  ): Promise<InvestmentDetailResponseDto> {
    return this.investments.getOwnInvestment(member, reference);
  }
}