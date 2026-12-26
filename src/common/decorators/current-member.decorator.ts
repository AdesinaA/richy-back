import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { AuthenticatedMember } from '../../auth/interfaces/authenticated-member.interface';

/**
 * Injects the identity resolved by `JwtAuthGuard`. Only usable on routes that
 * are protected (i.e. not marked with `@Public()`).
 */
export const CurrentMember = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedMember => {
    const request = context.switchToHttp().getRequest<{ member?: AuthenticatedMember }>();
    if (!request.member) {
      throw new Error('CurrentMember used on a route without an authenticated member');
    }
    return request.member;
  },
);