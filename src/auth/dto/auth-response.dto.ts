import { ApiProperty } from '@nestjs/swagger';
import { MemberResponseDto } from '../../members/dto/member-response.dto';
import { PaymentInitiationResponseDto } from '../../payments/dto/payment-response.dto';

export class AuthTokensDto {
  @ApiProperty({ description: 'Short-lived JWT access token (send as `Authorization: Bearer <token>`)' })
  accessToken!: string;

  @ApiProperty({ example: 'Bearer' })
  tokenType!: string;

  @ApiProperty({ example: 900, description: 'Access token lifetime in seconds' })
  expiresIn!: number;

  @ApiProperty({ example: '2026-01-01T00:15:00.000Z' })
  expiresAt!: string;

@ApiProperty({
example: '2026-01-31T00:00:00.000Z',
description:
'Expiry of the refresh session. The refresh token itself is delivered only through the HttpOnly cookie (Phase 11.6.2) and never appears in a response body.',
})
  refreshTokenExpiresAt!: string;
}

export class AuthSessionResponseDto {
  @ApiProperty({ type: AuthTokensDto })
  tokens!: AuthTokensDto;

  @ApiProperty({ type: MemberResponseDto })
  member!: MemberResponseDto;
}

export class RegisterResponseDto {
  @ApiProperty({ type: MemberResponseDto })
  member!: MemberResponseDto;

  @ApiProperty({
    type: PaymentInitiationResponseDto,
    description:
      'Pending membership registration fee. The account stays unpaid and is not placed in the network until this payment is verified.',
  })
  payment!: PaymentInitiationResponseDto;

  @ApiProperty({
    example: false,
    description:
      'True only when the configured mail transport actually accepted the verification email. When false, configure SMTP to enable delivery.',
  })
  verificationEmailDelivered!: boolean;

  @ApiProperty({ example: 'Verify your email address to activate your account.' })
  message!: string;
}

export class MessageResponseDto {
  @ApiProperty({ example: 'Operation completed' })
  message!: string;
}