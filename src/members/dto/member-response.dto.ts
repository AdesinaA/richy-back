import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString, IsUrl, Matches, MaxLength } from 'class-validator';
import { AccountStatus } from '../../common/enums/account-status.enum';
import { MemberRole } from '../../common/enums/member-role.enum';

export class MemberProfileDto {
  @ApiPropertyOptional({ example: 'Private investor focused on long-term yield.' })
  bio?: string;

  @ApiPropertyOptional({ example: 'AE' })
  country?: string;

  @ApiPropertyOptional({ example: 'Dubai' })
  city?: string;

  @ApiPropertyOptional({ example: 'Asia/Dubai' })
  timezone?: string;

  @ApiPropertyOptional({ example: 'https://cdn.richkris.example/avatars/member.png' })
  avatarUrl?: string;

  @ApiPropertyOptional({ example: '1988-04-12T00:00:00.000Z', type: String, format: 'date-time' })
  dateOfBirth?: string;
}

/** Writable subset of the member profile accepted on update requests. */
export class ProfileInputDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  bio?: string;

  @ApiPropertyOptional({ example: 'AE', minLength: 2, maxLength: 2 })
  @IsOptional()
  @Matches(/^[A-Za-z]{2}$/, { message: 'country must be a 2-letter ISO country code' })
  country?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  city?: string;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ example: 'https://cdn.richkris.example/avatars/member.png' })
  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(2048)
  avatarUrl?: string;

  @ApiPropertyOptional({ example: '1988-04-12', format: 'date' })
  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;
}

export class MemberSuspensionDto {
  @ApiPropertyOptional({ example: '2026-01-01T00:00:00.000Z' })
  suspendedAt?: string;

  @ApiPropertyOptional({ example: 'Repeated policy violations' })
  reason?: string;

  @ApiPropertyOptional({ example: '2026-02-01T00:00:00.000Z' })
  suspendedUntil?: string;

  @ApiPropertyOptional({ example: 'RK7F3KQ2M9AB' })
  suspendedByMemberId?: string;
}

export class MemberResponseDto {
  @ApiProperty({ example: '665f1c2a9b1e4a0012a3b4c5', description: 'Internal MongoDB id' })
  id!: string;

  @ApiProperty({ example: 'RK7F3KQ2M9AB', description: 'Public member identifier' })
  memberId!: string;

  @ApiPropertyOptional({
    example: 'RF7F3KQ2M9AB',
    nullable: true,
    description: 'Public referral code (null for legacy records created before Phase 3)',
  })
  referralCode?: string | null;

  @ApiProperty({ example: 'Ada' })
  firstName!: string;

  @ApiProperty({ example: 'Lovelace' })
  lastName!: string;

  @ApiProperty({ example: 'ada@example.com' })
  email!: string;

  @ApiPropertyOptional({ example: '+971501234567', nullable: true })
  phoneNumber?: string | null;

  @ApiProperty({ enum: MemberRole, example: MemberRole.Member })
  role!: MemberRole;

  @ApiProperty({ enum: AccountStatus, example: AccountStatus.PendingVerification })
  status!: AccountStatus;

  @ApiProperty({ example: false })
  emailVerified!: boolean;

  @ApiProperty({ example: null, nullable: true })
  emailVerifiedAt!: string | null;

  @ApiProperty({ example: false })
  phoneVerified!: boolean;

  @ApiProperty({ type: MemberProfileDto })
  profile!: MemberProfileDto;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  registeredAt!: string;

  @ApiProperty({ example: null, nullable: true })
  lastLoginAt!: string | null;

  @ApiPropertyOptional({ type: MemberSuspensionDto, nullable: true })
  suspension?: MemberSuspensionDto | null;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-01-01T00:00:00.000Z' })
  updatedAt!: string;
}

export class MemberListResponseDto {
  @ApiProperty({ type: [MemberResponseDto] })
  items!: MemberResponseDto[];

  @ApiProperty({ example: 42 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 3 })
  pages!: number;
}