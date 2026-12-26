import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsOptional, IsString, Length, Matches, ValidateNested } from 'class-validator';
import { MemberRole } from '../../common/enums/member-role.enum';
import { ProfileInputDto } from './member-response.dto';

/**
 * Administrative update payload. Whitelisted fields only: never password,
 * status, verification flags or tokens (status has its own endpoint).
 */
export class UpdateMemberDto {
  @ApiPropertyOptional({ example: 'Ada', maxLength: 80 })
  @IsOptional()
  @IsString()
  @Length(1, 80)
  firstName?: string;

  @ApiPropertyOptional({ example: 'Lovelace', maxLength: 80 })
  @IsOptional()
  @IsString()
  @Length(1, 80)
  lastName?: string;

  @ApiPropertyOptional({ example: '+971501234567' })
  @IsOptional()
  @Matches(/^\+?[1-9]\d{6,14}$/, { message: 'phoneNumber must be an E.164 phone number' })
  phoneNumber?: string;

  @ApiPropertyOptional({
    enum: MemberRole,
    description: 'Changing roles requires ADMIN or SUPER_ADMIN and respects role hierarchy.',
  })
  @IsOptional()
  @IsEnum(MemberRole)
  role?: MemberRole;

  @ApiPropertyOptional({ type: ProfileInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ProfileInputDto)
  profile?: ProfileInputDto;
}