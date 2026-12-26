import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ADMINISTRATIVE_ROLES, MEMBER_MANAGEMENT_ROLES } from '../common/enums/member-role.enum';
import {
  AdjustPointsDto,
  AdminListRewardsAccountsQueryDto,
  AdminListRewardsTransactionsQueryDto,
  ReversePointsTransactionDto,
} from './dto/wallet.dto';
import {
  RewardsAccountDto,
  RewardsAccountListResponseDto,
  RewardsAdjustmentResponseDto,
  RewardsReconciliationReportDto,
  RewardsTransactionListResponseDto,
} from './dto/wallet-response.dto';
import { RewardsService } from './rewards.service';

/**
 * Administrative rewards endpoints. Points are never convertible into cash;
 * adjustments and reversals are restricted to SUPER_ADMIN/ADMIN, throttled,
 * audited and require a mandatory reason.
 */
@ApiTags('Rewards (admin)')
@Controller('rewards/admin')
@Roles(...ADMINISTRATIVE_ROLES)
export class RewardsAdminController {
  constructor(private readonly rewards: RewardsService) {}

  @Get('accounts')
  @ApiOperation({ summary: 'List member rewards accounts' })
  @ApiOkResponse({ type: RewardsAccountListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listAccounts(
    @Query() query: AdminListRewardsAccountsQueryDto,
  ): Promise<RewardsAccountListResponseDto> {
    return this.rewards.adminListAccounts(query);
  }

  @Get('reconciliation')
  @ApiOperation({
    summary: 'Reconcile rewards points accounts against the points ledger',
    description: 'Read-only report: detects points balances that disagree with the immutable ledger.',
  })
  @ApiOkResponse({ type: RewardsReconciliationReportDto })
  @ApiErrorResponses(401, 403, 429)
  reconciliation(
    @CurrentMember() actor: AuthenticatedMember,
  ): Promise<RewardsReconciliationReportDto> {
    return this.rewards.reconciliationReport(actor);
  }

  @Get('accounts/:memberId')
  @ApiOperation({ summary: "Retrieve a member's rewards account (created on first access)" })
  @ApiOkResponse({ type: RewardsAccountDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getAccount(@Param('memberId') memberId: string): Promise<RewardsAccountDto> {
    return this.rewards.adminGetAccount(memberId);
  }

  @Get('transactions')
  @ApiOperation({ summary: 'List rewards points transactions with filters (member, type, date range)' })
  @ApiOkResponse({ type: RewardsTransactionListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listTransactions(
    @Query() query: AdminListRewardsTransactionsQueryDto,
  ): Promise<RewardsTransactionListResponseDto> {
    return this.rewards.adminListTransactions(query);
  }

  @Post('accounts/:memberId/adjust')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Make an audited points adjustment with a mandatory reason',
    description:
      'Credits or debits integer points only. Points are never cash and cannot be converted into wallet balance.',
  })
  @ApiOkResponse({ type: RewardsAdjustmentResponseDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  adjust(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('memberId') memberId: string,
    @Body() dto: AdjustPointsDto,
  ): Promise<RewardsAdjustmentResponseDto> {
    return this.rewards.adminAdjust(actor, memberId, dto);
  }

  @Post('transactions/:reference/reverse')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Reverse a points transaction with a mandatory reason (audited)',
    description:
      'Writes a compensating reversal entry; the original entry is preserved and can only be reversed once.',
  })
  @ApiOkResponse({ type: RewardsAdjustmentResponseDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  reverse(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('reference') reference: string,
    @Body() dto: ReversePointsTransactionDto,
  ): Promise<RewardsAdjustmentResponseDto> {
    return this.rewards.adminReverse(actor, reference, dto);
  }
}