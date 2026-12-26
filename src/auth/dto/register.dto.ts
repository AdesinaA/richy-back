import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsEnum, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
import { PlacementSide } from '../../network/enums/placement-side.enum';

/** Password policy: 12+ chars, upper, lower, digit and symbol. */
export const PASSWORD_PATTERN =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,128}$/;

export const PASSWORD_RULE_MESSAGE =
  'password must be 12-128 characters and include an uppercase letter, a lowercase letter, a number and a symbol';

export class RegisterDto {
  @ApiProperty({ example: 'Ada', maxLength: 80 })
  @IsString()
  @Length(1, 80)
  firstName!: string;

  @ApiProperty({ example: 'Lovelace', maxLength: 80 })
  @IsString()
  @Length(1, 80)
  lastName!: string;

  @ApiProperty({ example: 'ada@example.com', maxLength: 254 })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiPropertyOptional({ example: '+971501234567' })
  @IsOptional()
  @Matches(/^\+?[1-9]\d{6,14}$/, { message: 'phoneNumber must be an E.164 phone number' })
  phoneNumber?: string;

  @ApiProperty({
    example: 'Str0ng!Passw0rd#2026',
    description: PASSWORD_RULE_MESSAGE,
    minLength: 12,
    maxLength: 128,
  })
  @IsString()
  @MaxLength(128)
  @Matches(PASSWORD_PATTERN, { message: PASSWORD_RULE_MESSAGE })
  password!: string;

  /**
   * Referral code (or public member id) of the sponsoring member. The sponsor
   * is resolved and validated server-side; sponsor relationships are immutable
   * once created.
   */
  @ApiPropertyOptional({
    example: 'RF7F3KQ2M9AB',
    description: 'Referral code or public member id of the sponsoring member',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9]{8,16}$/, { message: 'sponsorCode must be a referral code or public member id' })
  sponsorCode?: string;

  /**
   * Preferred starting branch only. The backend placement engine decides the
   * actual placement parent and side; a client can never submit a parent.
   */
  @ApiPropertyOptional({
    enum: PlacementSide,
    example: PlacementSide.Left,
    description: 'Preferred binary side. The placement engine decides the final position.',
  })
  @IsOptional()
  @IsEnum(PlacementSide)
  preferredSide?: PlacementSide;
}