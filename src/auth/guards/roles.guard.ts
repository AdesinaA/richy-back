import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { MemberRole } from '../../common/enums/member-role.enum';
import { AppException } from '../../common/exceptions/app.exception';
import type { AuthenticatedRequest } from '../interfaces/authenticated-member.interface';

/**
 * Global role guard. Runs after `JwtAuthGuard`; routes without `@Roles()`
 * metadata are available to any authenticated member. `SUPER_ADMIN` may access
 * every role-protected route.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') {
      return true;
    }

    const required = this.reflector.getAllAndOverride<MemberRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const member = request.member;
    if (!member) {
      throw new AppException('UNAUTHORIZED', 'Authentication required', HttpStatus.UNAUTHORIZED);
    }

    if (member.role === MemberRole.SuperAdmin || required.includes(member.role)) {
      return true;
    }

    throw new AppException(
      'FORBIDDEN',
      'You do not have permission to access this resource',
      HttpStatus.FORBIDDEN,
    );
  }
}