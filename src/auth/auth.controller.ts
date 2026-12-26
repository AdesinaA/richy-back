import { Body, Controller, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { Public } from '../common/decorators/public.decorator';
import { AppException } from '../common/exceptions/app.exception';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import type { RefreshCookieConfiguration } from '../config/configuration';
import {
clearRefreshCookie,
isTrustedOrigin,
readRefreshCookie,
setRefreshCookie,
} from './refresh-cookie';
import {
  AuthSessionResponseDto,
  MessageResponseDto,
  RegisterResponseDto,
} from './dto/auth-response.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import {
  ForgotPasswordDto,
  ResendVerificationDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/token.dto';

/** Tests the auth flow end-to-end and keeps brute-force cost bounded. */
/**
 * Brute-force protection for unauthenticated credential endpoints, layered on
 * top of the global throttler. Kept generous enough for interactive use.
 */
const AUTH_THROTTLE = { default: { limit: 30, ttl: 60_000 } } as const;

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
constructor(
private readonly auth: AuthService,
private readonly config: ConfigService,
) {}

private cookieSettings(): RefreshCookieConfiguration {
return this.config.getOrThrow<RefreshCookieConfiguration>('auth.refreshCookie');
}

private refreshTokenTtlSeconds(): number {
return this.config.getOrThrow<number>('auth.refreshTokenTtlSeconds');
}

/**
 * CSRF control for cookie-authenticated endpoints (Phase 11.6.2): the request
 * Origin (or, absent that, Referer) must be one of the explicitly configured
 * frontend origins.
 */
private assertTrustedOrigin(request: Request): void {
const origins = this.config.getOrThrow<string[]>('http.corsOrigins');
if (!isTrustedOrigin(request, origins)) {
throw new AppException('FORBIDDEN_ORIGIN', 'Request origin is not allowed', HttpStatus.FORBIDDEN);
}
}

  @Public()
  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Register a new member account' })
  @ApiCreatedResponse({ type: RegisterResponseDto, description: 'Account created (pending email verification)' })
  @ApiErrorResponses(400, 409, 429)
  register(@Body() dto: RegisterDto): Promise<RegisterResponseDto> {
    return this.auth.register(dto);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({ summary: 'Authenticate with email and password' })
  @ApiOkResponse({ type: AuthSessionResponseDto, description: 'Session issued' })
  @ApiErrorResponses(400, 401, 403, 429)
async login(
@Body() dto: LoginDto,
@Req() request: Request,
@Res({ passthrough: true }) response: Response,
): Promise<AuthSessionResponseDto> {
this.assertTrustedOrigin(request);
const result = await this.auth.login(dto, request.ip);
setRefreshCookie(
response,
this.cookieSettings(),
result.refreshToken,
this.refreshTokenTtlSeconds(),
);
return result.session;
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({
    summary: 'Rotate the refresh token and issue a new access token',
    description:
      'Refresh tokens are single-use. Presenting a previously used token revokes the entire session family.',
  })
  @ApiOkResponse({ description: 'New token pair issued', type: AuthSessionResponseDto })
  @ApiErrorResponses(400, 401, 429)
async refresh(
@Req() request: Request,
@Res({ passthrough: true }) response: Response,
): Promise<AuthSessionResponseDto['tokens']> {
this.assertTrustedOrigin(request);
const settings = this.cookieSettings();
const presented = readRefreshCookie(request, settings.name);
if (!presented) {
clearRefreshCookie(response, settings);
throw new AppException(
'INVALID_REFRESH_TOKEN',
'Refresh token is invalid or expired',
HttpStatus.UNAUTHORIZED,
);
}
try {
const result = await this.auth.refresh(presented);
setRefreshCookie(response, settings, result.refreshToken, this.refreshTokenTtlSeconds());
return result.tokens;
} catch (error) {
// A rejected cookie is useless (rotated, revoked, expired): remove it.
clearRefreshCookie(response, settings);
throw error;
}
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke the session a refresh token belongs to' })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiErrorResponses(400)
async logout(
@Req() request: Request,
@Res({ passthrough: true }) response: Response,
): Promise<MessageResponseDto> {
this.assertTrustedOrigin(request);
const settings = this.cookieSettings();
const presented = readRefreshCookie(request, settings.name);
const result = await this.auth.logout(presented);
clearRefreshCookie(response, settings);
return result;
  }

  @Public()
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({ summary: 'Verify an email address using the emailed token' })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiErrorResponses(400, 429)
  verifyEmail(@Body() dto: VerifyEmailDto): Promise<MessageResponseDto> {
    return this.auth.verifyEmail(dto);
  }

  @Public()
  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ApiOperation({ summary: 'Request a new email verification link' })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiErrorResponses(400, 429)
  resendVerification(@Body() dto: ResendVerificationDto): Promise<MessageResponseDto> {
    return this.auth.resendVerification(dto.email);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ApiOperation({ summary: 'Request a password reset link (always returns the same response)' })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiErrorResponses(400, 429)
  forgotPassword(@Body() dto: ForgotPasswordDto): Promise<MessageResponseDto> {
    return this.auth.requestPasswordReset(dto);
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @Throttle(AUTH_THROTTLE)
  @ApiOperation({
    summary: 'Complete a password reset',
    description: 'Sets the new password and revokes every active session for the account.',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  @ApiErrorResponses(400, 429)
  resetPassword(@Body() dto: ResetPasswordDto): Promise<MessageResponseDto> {
    return this.auth.resetPassword(dto);
  }
}