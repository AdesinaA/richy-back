import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length, Matches, MaxLength } from 'class-validator';
import { PASSWORD_PATTERN, PASSWORD_RULE_MESSAGE } from './register.dto';

/** Email-verification confirmation payload. */
export class VerifyEmailDto {
  @ApiProperty({ description: 'Opaque email-verification token from the verification email' })
  @IsString()
  @Length(20, 512)
  token!: string;
}

/** Password-reset request payload. */
export class ForgotPasswordDto {
  @ApiProperty({ example: 'ada@example.com', maxLength: 254 })
  @IsString()
  @MaxLength(254)
  email!: string;
}

/** Resend-verification request payload. */
export class ResendVerificationDto {
  @ApiProperty({ example: 'ada@example.com', maxLength: 254 })
  @IsString()
  @MaxLength(254)
  email!: string;
}

/** Password-reset completion payload. */
export class ResetPasswordDto {
  @ApiProperty({ description: 'Opaque password-reset token from the reset email' })
  @IsString()
  @Length(20, 512)
  token!: string;

  @ApiProperty({
    example: 'N3w!Str0ngPassw0rd#2026',
    minLength: 12,
    maxLength: 128,
    description: PASSWORD_RULE_MESSAGE,
  })
  @IsString()
  @MaxLength(128)
  @Matches(PASSWORD_PATTERN, { message: PASSWORD_RULE_MESSAGE })
  password!: string;
}