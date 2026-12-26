import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import { ListPayoutsQueryDto, ListWalletTransactionsQueryDto } from './dto/wallet.dto';
import {
  PayoutListResponseDto,
  WalletDto,
  WalletTransactionListResponseDto,
} from './dto/wallet-response.dto';
import { PayoutsService } from './payouts.service';
import { WalletsService } from './wallets.service';

/**
 * Member cash wallet endpoints. Every query is scoped to the authenticated
 * member; no route accepts another member's identifier.
 */
@ApiTags('Wallets')
@Controller('wallets')
export class WalletsController {
  constructor(
    private readonly wallets: WalletsService,
    private readonly payouts: PayoutsService,
  ) {}

  @Get('me')
  @ApiOperation({ summary: 'Retrieve the authenticated member wallet balance' })
  @ApiOkResponse({ type: WalletDto })
  @ApiErrorResponses(401, 429)
  getOwnWallet(@CurrentMember() member: AuthenticatedMember): Promise<WalletDto> {
    return this.wallets.getOwnWallet(member);
  }

  @Get('me/transactions')
  @ApiOperation({ summary: 'Retrieve the authenticated member wallet transaction history' })
  @ApiOkResponse({ type: WalletTransactionListResponseDto })
  @ApiErrorResponses(400, 401, 429)
  listOwnTransactions(
    @CurrentMember() member: AuthenticatedMember,
    @Query() query: ListWalletTransactionsQueryDto,
  ): Promise<WalletTransactionListResponseDto> {
    return this.wallets.listOwnTransactions(member, query);
  }

  @Get('me/payouts')
  @ApiOperation({ summary: 'Retrieve the authenticated member settled payout history' })
  @ApiOkResponse({ type: PayoutListResponseDto })
  @ApiErrorResponses(400, 401, 429)
  listOwnPayouts(
    @CurrentMember() member: AuthenticatedMember,
    @Query() query: ListPayoutsQueryDto,
  ): Promise<PayoutListResponseDto> {
    return this.payouts.listOwnPayouts(member, query);
  }
}