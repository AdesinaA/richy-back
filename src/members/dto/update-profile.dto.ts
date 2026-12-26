import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsOptional, IsString, Length, Matches, ValidateNested } from 'class-validator';
import { ProfileInputDto } from './member-response.dto';

/** Self-service profile payload: whitelisted fields only. */
export class UpdateProfileDto {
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

  @ApiPropertyOptional({ type: ProfileInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ProfileInputDto)
  profile?: ProfileInputDto;
}