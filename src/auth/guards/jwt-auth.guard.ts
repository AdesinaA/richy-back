import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { BLOCKED_ACCOUNT_STATUSES } from '../../common/enums/account-status.enum';
import { AppException } from '../../common/exceptions/app.exception';
import type { AuthenticatedMember, AuthenticatedRequest } from '../interfaces/authenticated-member.interface';
import { SessionsService } from '../sessions.service';
import { TokenService } from '../token.service';
import { MembersService } from '../../members/members.service';

export function extractBearerToken(header: string | string[] | undefined): string | null {
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(value.trim());
  return match ? match[1] : null;
}

const unauthorized = (): AppException =>
  new AppException('UNAUTHORIZED', 'Authentication required', HttpStatus.UNAUTHORIZED);

/**
 * Global authentication guard. Every route requires a valid, unexpired access
 * token unless it is explicitly marked with `@Public()`. The member record and
 * session are re-checked on each request so role changes, suspensions and
 * revoked sessions take effect immediately.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly members: MembersService,
    private readonly sessions: SessionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = extractBearerToken(request.headers?.authorization);
    if (!token) {
      throw unauthorized();
    }

    const payload = await this.tokens.verifyAccessToken(token);
    const member = await this.members.findForAuth(payload.sub);
    if (!member || BLOCKED_ACCOUNT_STATUSES.includes(member.status)) {
      throw unauthorized();
    }
    if (!(await this.sessions.isSessionActive(payload.sub, payload.sid))) {
      throw unauthorized();
    }

    const identity: AuthenticatedMember = {
      id: String(member._id),
      memberId: member.memberId,
      email: member.email,
      firstName: member.firstName,
      lastName: member.lastName,
      role: member.role,
      status: member.status,
      emailVerified: member.emailVerified,
      sessionId: payload.sid,
    };
    request.member = identity;
    return true;
  }
}