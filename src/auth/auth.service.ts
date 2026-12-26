import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { AccountStatus, BLOCKED_ACCOUNT_STATUSES } from '../common/enums/account-status.enum';
import { AppException } from '../common/exceptions/app.exception';
import { MailService } from '../mail/mail.service';
import { toMemberResponse } from '../members/member.mapper';
import { Member, MemberDocument } from '../members/schemas/member.schema';
import { MembersService } from '../members/members.service';
import { SponsorGenealogyService } from '../network/services/sponsor-genealogy.service';
import { PaymentsService } from '../payments/payments.service';
import type {
  AuthSessionResponseDto,
  MessageResponseDto,
  RegisterResponseDto,
} from './dto/auth-response.dto';
import type { LoginDto } from './dto/login.dto';
import type {
  ForgotPasswordDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/token.dto';
import type { RegisterDto } from './dto/register.dto';
import { PasswordService } from './password.service';
import { SessionRevokeReason } from './schemas/refresh-session.schema';
import { SessionsService } from './sessions.service';
import { TokenService } from './token.service';

/** Generic credential failure: never reveals whether the email exists. */
const INVALID_CREDENTIALS_MESSAGE = 'Invalid email or password';
const INVALID_TOKEN_MESSAGE = 'This link is invalid or has expired';
const GENERIC_RESET_REQUEST_MESSAGE =
  'If an account exists for that email address, a password reset link has been sent.';

/**
 * Refresh token plus the JSON-safe token payload. The raw refresh token is
 * returned separately from `tokens` so the controller can place it in the
 * HttpOnly cookie and never serialise it into a response body.
 */
export interface IssuedRefreshToken {
refreshToken: string;
refreshTokenExpiresAt: Date;
}

export interface LoginResult extends IssuedRefreshToken {
session: AuthSessionResponseDto;
}

export interface RefreshResult extends IssuedRefreshToken {
tokens: AuthSessionResponseDto['tokens'];
}

@Injectable()
export class AuthService {
  /** Used to equalize timing when an email is unknown. */
  private dummyHash: string | null = null;

  constructor(
    @InjectModel(Member.name) private readonly memberModel: Model<MemberDocument>,
    private readonly members: MembersService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly sessions: SessionsService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly sponsors: SponsorGenealogyService,
    private readonly payments: PaymentsService,
  ) {}

  // ---- Registration --------------------------------------------------------

  async register(dto: RegisterDto): Promise<RegisterResponseDto> {
    const email = dto.email.trim().toLowerCase();

    const existing = await this.memberModel.exists({ email });
    if (existing) {
      throw new AppException(
        'EMAIL_IN_USE',
        'An account with this email address already exists',
        HttpStatus.CONFLICT,
      );
    }

    const passwordHash = await this.passwords.hash(dto.password);

    // Phase 4: validate the sponsor code up front (so an invalid code never
    // creates an account), then create an UNPAID member plus a pending USD 30
    // registration payment. No sponsor link or binary placement is created
    // here: network enrolment happens only when the payment is verified.
    const sponsor = dto.sponsorCode ? (await this.sponsors.resolveSponsor(dto.sponsorCode)).sponsor : null;

    const member = await this.members.createMember({
      firstName: dto.firstName,
      lastName: dto.lastName,
      email,
      ...(dto.phoneNumber ? { phoneNumber: dto.phoneNumber } : {}),
      passwordHash,
    });

    const actor = {
      id: String(member._id),
      memberId: member.memberId,
      email: member.email,
      firstName: member.firstName,
      lastName: member.lastName,
      role: member.role,
      status: member.status,
      emailVerified: member.emailVerified,
      sessionId: '',
    };
    let payment;
    try {
      payment = await this.payments.initiateRegistrationPayment(
        actor,
        {},
        {
          ...(sponsor ? { sponsorCode: sponsor.referralCode ?? sponsor.memberId } : {}),
          ...(dto.preferredSide ? { preferredSide: dto.preferredSide } : {}),
        },
      );
    } catch (error) {
      // Compensate: a member without a pending payment would be unpayable.
      await this.members.deleteNewlyCreatedMember(String(member._id)).catch(() => undefined);
      throw error;
    }

    const verification = this.tokens.generateOpaqueToken(
      this.config.getOrThrow<number>('auth.emailVerificationTtlSeconds'),
    );
    await this.memberModel
      .updateOne(
        { _id: member._id },
        {
          $set: {
            emailVerificationTokenHash: verification.hash,
            emailVerificationExpiresAt: verification.expiresAt,
            emailVerificationSentAt: new Date(),
          },
        },
      )
      .exec();

    const delivery = await this.mail.sendVerificationEmail({
      to: member.email,
      firstName: member.firstName,
      token: verification.token,
    });

    this.audit.record({
      action: 'auth.registered',
      outcome: 'success',
      actorMemberId: member.memberId,
      metadata: {
        verificationEmailDelivered: delivery.delivered,
        paymentReference: payment.payment.reference,
        amountMinor: payment.payment.amountMinor,
        currency: payment.payment.currency,
        providerConfigured: payment.providerConfigured,
        sponsorIntent: sponsor !== null,
        sponsorAssigned: false,
        placementMethod: null,
      },
    });

    return {
      member: toMemberResponse(member),
      payment,
      verificationEmailDelivered: delivery.delivered,
      message:
        'Verify your email address and complete the membership registration fee to activate your membership.',
    };
  }

  // ---- Login ---------------------------------------------------------------

async login(dto: LoginDto, clientIp?: string): Promise<LoginResult> {
    const email = dto.email.trim().toLowerCase();
    const member = await this.memberModel.findOne({ email }).select('+passwordHash').exec();

    if (!member) {
      // Equalize timing so unknown emails are not distinguishable.
      await this.passwords.verify(await this.getDummyHash(), dto.password);
      this.audit.record({ action: 'auth.login', outcome: 'failure', metadata: { reason: 'invalid_credentials' } });
      throw new AppException('INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE, HttpStatus.UNAUTHORIZED);
    }

    // Select the lock counter explicitly: both fields are `select: false`.
    const security = await this.memberModel
      .findById(member._id)
      .select('+failedLoginAttempts +lockUntil')
      .lean()
      .exec();
    const lockUntil = security?.lockUntil ? new Date(security.lockUntil as Date) : null;
    const failedAttempts = Number(security?.failedLoginAttempts ?? 0);

    if (lockUntil && lockUntil.getTime() > Date.now()) {
      this.audit.record({
        action: 'auth.login',
        outcome: 'failure',
        actorMemberId: member.memberId,
        metadata: { reason: 'locked' },
      });
      throw new AppException(
        'ACCOUNT_TEMPORARILY_LOCKED',
        'Too many failed login attempts. Please try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const passwordValid = await this.passwords.verify(member.passwordHash, dto.password);
    if (!passwordValid) {
      await this.registerFailedAttempt(member, failedAttempts);
      this.audit.record({
        action: 'auth.login',
        outcome: 'failure',
        actorMemberId: member.memberId,
        metadata: { reason: 'invalid_credentials' },
      });
      throw new AppException('INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE, HttpStatus.UNAUTHORIZED);
    }

    if (BLOCKED_ACCOUNT_STATUSES.includes(member.status)) {
      this.audit.record({
        action: 'auth.login',
        outcome: 'failure',
        actorMemberId: member.memberId,
        metadata: { reason: 'account_blocked', status: member.status },
      });
      throw new AppException(
        'ACCOUNT_UNAVAILABLE',
        'This account is not available for sign-in',
        HttpStatus.FORBIDDEN,
      );
    }

    // Clear brute-force state and record the successful login.
    const loginAt = new Date();
    const updates: Record<string, unknown> = {
      lastLoginAt: loginAt,
      failedLoginAttempts: 0,
      lockUntil: null,
    };
    if (this.passwords.needsRehash(member.passwordHash)) {
      updates.passwordHash = await this.passwords.hash(dto.password);
    }
    if (clientIp) {
      updates.lastLoginIpHash = this.tokens.hashToken(clientIp);
    }
    await this.memberModel.updateOne({ _id: member._id }, { $set: updates }).exec();
    member.lastLoginAt = loginAt;

const issued = await this.issueSession(member);

    this.audit.record({
      action: 'auth.login',
      outcome: 'success',
      actorMemberId: member.memberId,
      actorRole: member.role,
    });

return {
session: { tokens: issued.tokens, member: toMemberResponse(member) },
refreshToken: issued.refreshToken,
refreshTokenExpiresAt: issued.refreshTokenExpiresAt,
};
  }

  private async getDummyHash(): Promise<string> {
    if (!this.dummyHash) {
      this.dummyHash = await this.passwords.hash('not-a-real-password-placeholder');
    }
    return this.dummyHash;
  }

  private async registerFailedAttempt(member: MemberDocument, previousAttempts: number): Promise<void> {
    const maxAttempts = this.config.getOrThrow<number>('auth.maxLoginAttempts');
    const lockSeconds = this.config.getOrThrow<number>('auth.loginLockSeconds');
    const attempts = previousAttempts + 1;
    // Lock once the failing attempt reaches the configured maximum.
    const lock = attempts >= maxAttempts ? new Date(Date.now() + lockSeconds * 1000) : null;

    await this.memberModel
      .updateOne(
        { _id: member._id },
        {
          $set: {
            failedLoginAttempts: lock ? maxAttempts : attempts,
            ...(lock ? { lockUntil: lock } : {}),
          },
        },
      )
      .exec();
  }

private async issueSession(
member: MemberDocument,
): Promise<{ tokens: AuthSessionResponseDto['tokens'] } & IssuedRefreshToken> {
    const refresh = this.tokens.generateOpaqueToken();
    const session = await this.sessions.create({
      memberId: String(member._id),
      tokenHash: refresh.hash,
      expiresAt: refresh.expiresAt,
    });

    const access = await this.tokens.issueAccessToken({
      sub: String(member._id),
      mid: member.memberId,
      role: member.role,
      sid: session._id.toString(),
    });

    return {
tokens: {
      accessToken: access.token,
      tokenType: 'Bearer',
      expiresIn: access.expiresIn,
      expiresAt: access.expiresAt.toISOString(),
refreshTokenExpiresAt: refresh.expiresAt.toISOString(),
},
      refreshToken: refresh.token,
refreshTokenExpiresAt: refresh.expiresAt,
    };
  }

  // ---- Refresh / logout ----------------------------------------------------

async refresh(presentedRefreshToken: string): Promise<RefreshResult> {
const presentedHash = this.tokens.hashToken(presentedRefreshToken);
    const next = this.tokens.generateOpaqueToken();

    const outcome = await this.sessions.rotate({
      presentedTokenHash: presentedHash,
      nextTokenHash: next.hash,
      nextExpiresAt: next.expiresAt,
    });

    if (outcome.kind === 'reuse') {
      this.audit.record({
        action: 'auth.refresh_token_reuse',
        outcome: 'failure',
        metadata: { familyRevoked: true },
      });
      throw new AppException('SESSION_REVOKED', 'Session is no longer valid', HttpStatus.UNAUTHORIZED);
    }
    if (outcome.kind !== 'rotated') {
      throw new AppException('INVALID_REFRESH_TOKEN', 'Refresh token is invalid or expired', HttpStatus.UNAUTHORIZED);
    }

    const member = await this.members.findForAuth(outcome.memberId);
    if (!member || BLOCKED_ACCOUNT_STATUSES.includes(member.status)) {
      await this.sessions.revokeFamily(outcome.familyId, SessionRevokeReason.AccountBlocked);
      throw new AppException('SESSION_REVOKED', 'Session is no longer valid', HttpStatus.UNAUTHORIZED);
    }

    const access = await this.tokens.issueAccessToken({
      sub: outcome.memberId,
      mid: member.memberId,
      role: member.role,
      sid: outcome.sessionId,
    });

    return {
tokens: {
      accessToken: access.token,
      tokenType: 'Bearer',
      expiresIn: access.expiresIn,
      expiresAt: access.expiresAt.toISOString(),
refreshTokenExpiresAt: next.expiresAt.toISOString(),
},
      refreshToken: next.token,
refreshTokenExpiresAt: next.expiresAt,
    };
  }

async logout(refreshToken: string | null): Promise<MessageResponseDto> {
if (!refreshToken) {
this.audit.record({ action: 'auth.logout', outcome: 'success', metadata: { revoked: false } });
return { message: 'Session terminated' };
}
    const revoked = await this.sessions.revokeByTokenHash(
this.tokens.hashToken(refreshToken),
      SessionRevokeReason.Logout,
    );
    this.audit.record({ action: 'auth.logout', outcome: 'success', metadata: { revoked } });
    // Always succeed so logout cannot be used to probe token validity.
    return { message: 'Session terminated' };
  }

  // ---- Email verification --------------------------------------------------

  async verifyEmail(dto: VerifyEmailDto): Promise<MessageResponseDto> {
    const hash = this.tokens.hashToken(dto.token);
    const member = await this.memberModel
      .findOne({ emailVerificationTokenHash: hash })
      .select('+emailVerificationTokenHash +emailVerificationExpiresAt')
      .exec();

    if (!member || !member.emailVerificationTokenHash) {
      throw new AppException('INVALID_VERIFICATION_TOKEN', INVALID_TOKEN_MESSAGE, HttpStatus.BAD_REQUEST);
    }
    const expiresAt = member.emailVerificationExpiresAt ?? null;
    if (!expiresAt || expiresAt.getTime() <= Date.now()) {
      throw new AppException('VERIFICATION_TOKEN_EXPIRED', INVALID_TOKEN_MESSAGE, HttpStatus.BAD_REQUEST);
    }

    const verifiedAt = new Date();
    await this.memberModel
      .updateOne(
        { _id: member._id, emailVerificationTokenHash: hash },
        {
          $set: {
            emailVerified: true,
            emailVerifiedAt: verifiedAt,
            ...(member.status === AccountStatus.PendingVerification ? { status: AccountStatus.Active } : {}),
          },
          $unset: {
            emailVerificationTokenHash: '',
            emailVerificationExpiresAt: '',
            emailVerificationSentAt: '',
          },
        },
      )
      .exec();

    this.audit.record({
      action: 'auth.email_verified',
      outcome: 'success',
      actorMemberId: member.memberId,
    });

    return { message: 'Email address verified' };
  }

  async resendVerification(email: string): Promise<MessageResponseDto> {
    const normalized = email.trim().toLowerCase();
    const member = await this.memberModel
      .findOne({ email: normalized })
      .select('+emailVerificationSentAt +emailVerificationTokenHash')
      .exec();

    if (
      member &&
      !member.emailVerified &&
      !BLOCKED_ACCOUNT_STATUSES.includes(member.status)
    ) {
      const cooldownMs = this.config.getOrThrow<number>('auth.verificationResendCooldownSeconds') * 1000;
      const sentAt = member.emailVerificationSentAt ?? null;
      if (cooldownMs === 0 || !sentAt || Date.now() - sentAt.getTime() >= cooldownMs) {
        const verification = this.tokens.generateOpaqueToken(
          this.config.getOrThrow<number>('auth.emailVerificationTtlSeconds'),
        );
        await this.memberModel
          .updateOne(
            { _id: member._id },
            {
              $set: {
                emailVerificationTokenHash: verification.hash,
                emailVerificationExpiresAt: verification.expiresAt,
                emailVerificationSentAt: new Date(),
              },
            },
          )
          .exec();
        await this.mail.sendVerificationEmail({
          to: member.email,
          firstName: member.firstName,
          token: verification.token,
        });
      }
    }

    // Generic response: never reveals whether the account exists or its state.
    return {
      message: 'If an account exists for that email address, a verification link has been sent.',
    };
  }

  // ---- Password reset ------------------------------------------------------

  async requestPasswordReset(dto: ForgotPasswordDto): Promise<MessageResponseDto> {
    const normalized = dto.email.trim().toLowerCase();
    const member = await this.memberModel.findOne({ email: normalized }).exec();

    if (member && !BLOCKED_ACCOUNT_STATUSES.includes(member.status)) {
      const reset = this.tokens.generateOpaqueToken(
        this.config.getOrThrow<number>('auth.passwordResetTtlSeconds'),
      );
      await this.memberModel
        .updateOne(
          { _id: member._id },
          {
            $set: {
              passwordResetTokenHash: reset.hash,
              passwordResetExpiresAt: reset.expiresAt,
            },
          },
        )
        .exec();
      await this.mail.sendPasswordResetEmail({
        to: member.email,
        firstName: member.firstName,
        token: reset.token,
      });
    }

    this.audit.record({ action: 'auth.password_reset_requested', outcome: 'success' });
    return { message: GENERIC_RESET_REQUEST_MESSAGE };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<MessageResponseDto> {
    const hash = this.tokens.hashToken(dto.token);
    const member = await this.memberModel
      .findOne({ passwordResetTokenHash: hash })
      .select('+passwordResetTokenHash +passwordResetExpiresAt')
      .exec();

    if (!member || !member.passwordResetTokenHash) {
      throw new AppException('INVALID_RESET_TOKEN', INVALID_TOKEN_MESSAGE, HttpStatus.BAD_REQUEST);
    }
    const expiresAt = member.passwordResetExpiresAt ?? null;
    if (!expiresAt || expiresAt.getTime() <= Date.now()) {
      throw new AppException('RESET_TOKEN_EXPIRED', INVALID_TOKEN_MESSAGE, HttpStatus.BAD_REQUEST);
    }

    const passwordHash = await this.passwords.hash(dto.password);
    const result = await this.memberModel
      .updateOne(
        { _id: member._id, passwordResetTokenHash: hash },
        {
          $set: {
            passwordHash,
            passwordChangedAt: new Date(),
            failedLoginAttempts: 0,
            lockUntil: null,
          },
          $unset: {
            passwordResetTokenHash: '',
            passwordResetExpiresAt: '',
          },
        },
      )
      .exec();

    if (result.modifiedCount === 0) {
      throw new AppException('INVALID_RESET_TOKEN', INVALID_TOKEN_MESSAGE, HttpStatus.BAD_REQUEST);
    }

    const revoked = await this.sessions.revokeAllForMember(
      String(member._id),
      SessionRevokeReason.PasswordReset,
    );

    this.audit.record({
      action: 'auth.password_reset',
      outcome: 'success',
      actorMemberId: member.memberId,
      metadata: { revokedSessions: revoked },
    });

    return { message: 'Password updated. All existing sessions have been revoked.' };
  }
}