import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import { ListRewardsTransactionsQueryDto } from './dto/wallet.dto';
import {
  RewardsAccountDto,
  RewardsTransactionListResponseDto,
} from './dto/wallet-response.dto';
import { RewardsService } from './rewards.service';

/** Member renewal rewards endpoints. Points are separate from cash wallets. */
@ApiTags('Rewards')
@Controller('rewards')
export class RewardsController {
  constructor(private readonly rewards: RewardsService) {}

  @Get('me')
  @ApiOperation({
    summary: 'Retrieve the authenticated member rewards points balance',
    description:
      'Points are a separate rewards domain: they are not cash, not investment capital, not commissions and not withdrawable.',
  })
  @ApiOkResponse({ type: RewardsAccountDto })
  @ApiErrorResponses(401, 429)
  getOwnAccount(@CurrentMember() member: AuthenticatedMember): Promise<RewardsAccountDto> {
    return this.rewards.getOwnAccount(member);
  }

  @Get('me/transactions')
  @ApiOperation({ summary: 'Retrieve the authenticated member rewards points transaction history' })
  @ApiOkResponse({ type: RewardsTransactionListResponseDto })
  @ApiErrorResponses(400, 401, 429)
  listOwnTransactions(
    @CurrentMember() member: AuthenticatedMember,
    @Query() query: ListRewardsTransactionsQueryDto,
  ): Promise<RewardsTransactionListResponseDto> {
    return this.rewards.listOwnTransactions(member, query);
  }
}