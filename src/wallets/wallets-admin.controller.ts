import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ADMINISTRATIVE_ROLES, MEMBER_MANAGEMENT_ROLES } from '../common/enums/member-role.enum';
import {
  AdjustWalletDto,
  AdminListPayoutsQueryDto,
  AdminListWalletTransactionsQueryDto,
  AdminListWalletsQueryDto,
  RecordExternalPayoutDto,
} from './dto/wallet.dto';
import {
  PayoutDto,
  PayoutListResponseDto,
  WalletDto,
  WalletListResponseDto,
  WalletReconciliationReportDto,
  WalletTransactionListResponseDto,
} from './dto/wallet-response.dto';
import { PayoutsService } from './payouts.service';
import { WalletsService } from './wallets.service';

/**
 * Administrative wallet, payout and reconciliation endpoints. Reads are open to
 * all administrative roles; wallet adjustments and payout recording are
 * restricted to SUPER_ADMIN/ADMIN, throttled and audited.
 */
@ApiTags('Wallets (admin)')
@Controller('wallets/admin')
@Roles(...ADMINISTRATIVE_ROLES)
export class WalletsAdminController {
  constructor(
    private readonly wallets: WalletsService,
    private readonly payouts: PayoutsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List member wallets with optional filters' })
  @ApiOkResponse({ type: WalletListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listWallets(@Query() query: AdminListWalletsQueryDto): Promise<WalletListResponseDto> {
    return this.wallets.adminListWallets(query);
  }

  @Get('reconciliation')
  @ApiOperation({
    summary: 'Reconcile wallets against the ledger, commissions and payouts',
    description:
      'Read-only report: detects balance mismatches, orphan ledger entries, uncredited APPROVED/PAID commissions and unsettled payouts.',
  })
  @ApiOkResponse({ type: WalletReconciliationReportDto })
  @ApiErrorResponses(401, 403, 429)
  reconciliation(@CurrentMember() actor: AuthenticatedMember): Promise<WalletReconciliationReportDto> {
    return this.wallets.reconciliationReport(actor);
  }

  @Get('transactions')
  @ApiOperation({ summary: 'List wallet transactions with filters (member, wallet, type, currency, source, date range)' })
  @ApiOkResponse({ type: WalletTransactionListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listTransactions(
    @Query() query: AdminListWalletTransactionsQueryDto,
  ): Promise<WalletTransactionListResponseDto> {
    return this.wallets.adminListTransactions(query);
  }

  @Get('payouts')
  @ApiOperation({ summary: 'List settled payout records with optional filters' })
  @ApiOkResponse({ type: PayoutListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  listPayouts(@Query() query: AdminListPayoutsQueryDto): Promise<PayoutListResponseDto> {
    return this.payouts.adminListPayouts(query);
  }

  @Post('payouts')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Record an externally settled payout (audited)',
    description:
      'No bank or payout provider is integrated. Records that a payout settled outside the system: reserves and settles the amount against the member wallet in one transaction and optionally allocates it to APPROVED commissions. The settlement reference must be unique.',
  })
  @ApiCreatedResponse({ type: PayoutDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  recordPayout(
    @CurrentMember() actor: AuthenticatedMember,
    @Body() dto: RecordExternalPayoutDto,
  ): Promise<PayoutDto> {
    return this.payouts.recordExternalSettlement(actor, dto);
  }

  @Get('payouts/:reference')
  @ApiOperation({ summary: 'Retrieve a settled payout record' })
  @ApiOkResponse({ type: PayoutDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getPayout(@Param('reference') reference: string): Promise<PayoutDto> {
    return this.payouts.adminGetPayout(reference);
  }

  @Get('members/:memberId')
  @ApiOperation({ summary: "Retrieve a member's wallet (creates the USD wallet on first access)" })
  @ApiOkResponse({ type: WalletDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getWalletByMember(@Param('memberId') memberId: string): Promise<WalletDto> {
    return this.wallets.adminGetWallet(memberId);
  }

  @Post('members/:memberId/adjust')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Make an audited wallet adjustment with a mandatory reason',
    description:
      'Only ADMIN_CREDIT and ADMIN_DEBIT are accepted, in integer minor units. Balances are never edited directly: every adjustment writes an immutable ledger entry inside the same transaction.',
  })
  @ApiOkResponse({ type: WalletDto })
  @ApiErrorResponses(400, 401, 403, 404, 409, 429)
  adjustWallet(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('memberId') memberId: string,
    @Body() dto: AdjustWalletDto,
  ): Promise<WalletDto> {
    return this.wallets.adjustWallet(actor, memberId, dto);
  }
}