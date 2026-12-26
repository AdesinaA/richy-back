import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Query,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { CurrentMember } from '../common/decorators/current-member.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { ADMINISTRATIVE_ROLES, MEMBER_MANAGEMENT_ROLES } from '../common/enums/member-role.enum';
import { ListMembersQueryDto } from './dto/list-members-query.dto';
import { MemberListResponseDto, MemberResponseDto } from './dto/member-response.dto';
import { UpdateMemberStatusDto } from './dto/update-member-status.dto';
import { UpdateMemberDto } from './dto/update-member.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { MembersService } from './members.service';

@ApiTags('Members')
@Controller('members')
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get the authenticated member profile' })
  @ApiOkResponse({ type: MemberResponseDto })
  @ApiErrorResponses(401, 429)
  getOwnProfile(@CurrentMember() member: AuthenticatedMember): Promise<MemberResponseDto> {
    return this.members.getProfile(member.id);
  }

  @Patch('me')
  @ApiOperation({
    summary: 'Update the authenticated member profile',
    description: 'Whitelisted self-service fields only (name, phone, profile). Privileged fields are ignored.',
  })
  @ApiOkResponse({ type: MemberResponseDto })
  @ApiErrorResponses(400, 401, 429)
  updateOwnProfile(
    @CurrentMember() member: AuthenticatedMember,
    @Body() dto: UpdateProfileDto,
  ): Promise<MemberResponseDto> {
    return this.members.updateOwnProfile(member.id, dto);
  }

  @Get()
  @Roles(...ADMINISTRATIVE_ROLES)
  @ApiOperation({ summary: 'List members with filtering, search, sort and pagination' })
  @ApiOkResponse({ type: MemberListResponseDto })
  @ApiErrorResponses(400, 401, 403, 429)
  list(@Query() query: ListMembersQueryDto): Promise<MemberListResponseDto> {
    return this.members.list(query);
  }

  @Get(':id')
  @Roles(...ADMINISTRATIVE_ROLES)
  @ApiOperation({ summary: 'Get a member by internal id or public member id' })
  @ApiOkResponse({ type: MemberResponseDto })
  @ApiErrorResponses(401, 403, 404, 429)
  getOne(@Param('id') id: string): Promise<MemberResponseDto> {
    return this.members.getForAdmin(id);
  }

  @Patch(':id')
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @ApiOperation({
    summary: 'Update a member (admin)',
    description:
      'Role changes are hierarchical: you may only assign roles strictly below your own, and never edit yourself or an equal/higher ranked member.',
  })
  @ApiOkResponse({ type: MemberResponseDto })
  @ApiErrorResponses(400, 401, 403, 404, 429)
  update(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('id') id: string,
    @Body() dto: UpdateMemberDto,
  ): Promise<MemberResponseDto> {
    return this.members.adminUpdate(actor, id, dto);
  }

  @Patch(':id/status')
  @HttpCode(HttpStatus.OK)
  @Roles(...MEMBER_MANAGEMENT_ROLES)
  @ApiOperation({
    summary: 'Change a member account status',
    description:
      'Suspending, deactivating or reactivating an account revokes all of its active sessions. You cannot change your own status or that of an equal/higher ranked member.',
  })
  @ApiOkResponse({ type: MemberResponseDto })
  @ApiErrorResponses(400, 401, 403, 404, 429)
  updateStatus(
    @CurrentMember() actor: AuthenticatedMember,
    @Param('id') id: string,
    @Body() dto: UpdateMemberStatusDto,
  ): Promise<MemberResponseDto> {
    return this.members.updateStatus(actor, id, dto);
  }
}