import { Controller, Get, Param, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import { Public } from '../common/decorators/public.decorator';
import { GenealogyQueryDto, ReferralsQueryDto, TreeQueryDto } from './dto/network-query.dto';
import {
  NetworkBinaryResponseDto,
  NetworkGenealogyResponseDto,
  NetworkReferralListDto,
  NetworkSponsorResponseDto,
  NetworkSummaryDto,
  ReferralLookupResponseDto,
} from './dto/network-response.dto';
import { NetworkQueryService } from './services/network-query.service';

@ApiTags('Network')
@Controller('network')
export class NetworkController {
  constructor(private readonly network: NetworkQueryService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get the authenticated member network summary' })
  @ApiOkResponse({ type: NetworkSummaryDto })
  @ApiErrorResponses(401, 429)
  getOwnSummary(@CurrentMember() member: AuthenticatedMember): Promise<NetworkSummaryDto> {
    return this.network.getOwnSummary(member);
  }

  @Get('me/sponsor')
  @ApiOperation({ summary: 'Get the authenticated member direct sponsor' })
  @ApiOkResponse({ type: NetworkSponsorResponseDto })
  @ApiErrorResponses(401, 429)
  getOwnSponsor(@CurrentMember() member: AuthenticatedMember): Promise<NetworkSponsorResponseDto> {
    return this.network.getOwnSponsor(member);
  }

  @Get('me/referrals')
  @ApiOperation({ summary: 'List members personally sponsored by the authenticated member' })
  @ApiOkResponse({ type: NetworkReferralListDto })
  @ApiErrorResponses(400, 401, 429)
  getOwnReferrals(
    @CurrentMember() member: AuthenticatedMember,
    @Query() query: ReferralsQueryDto,
  ): Promise<NetworkReferralListDto> {
    return this.network.getOwnReferrals(member, query);
  }

  @Get('me/binary')
  @ApiOperation({
    summary: 'Get the authenticated member binary placement summary',
    description: 'Subtree traversal is bounded by the depth query parameter (maximum 10).',
  })
  @ApiOkResponse({ type: NetworkBinaryResponseDto })
  @ApiErrorResponses(400, 401, 429)
  getOwnBinary(
    @CurrentMember() member: AuthenticatedMember,
    @Query() query: TreeQueryDto,
  ): Promise<NetworkBinaryResponseDto> {
    return this.network.getOwnBinary(member, query);
  }

  @Get('me/genealogy')
  @ApiOperation({
    summary: 'Get the authenticated member sponsor genealogy summary',
    description: 'Ancestry, bounded generation counts and paginated descendants.',
  })
  @ApiOkResponse({ type: NetworkGenealogyResponseDto })
  @ApiErrorResponses(400, 401, 429)
  getOwnGenealogy(
    @CurrentMember() member: AuthenticatedMember,
    @Query() query: GenealogyQueryDto,
  ): Promise<NetworkGenealogyResponseDto> {
    return this.network.getOwnGenealogy(member, query);
  }

  /**
   * Public because the registration form validates a referral code before the
   * visitor has an account. It only confirms validity and returns a masked
   * sponsor identity; it never exposes contact details. Throttled per route.
   */
  @Public()
  @Get('referrals/:code')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Validate a referral code and return safe sponsor information' })
  @ApiOkResponse({ type: ReferralLookupResponseDto })
  @ApiErrorResponses(400, 429)
  lookupReferral(@Param('code') code: string): Promise<ReferralLookupResponseDto> {
    return this.network.lookupReferral(code);
  }
}