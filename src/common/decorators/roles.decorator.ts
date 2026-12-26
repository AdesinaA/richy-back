import { SetMetadata } from '@nestjs/common';
import type { MemberRole } from '../enums/member-role.enum';

export const ROLES_KEY = 'auth:roles';

/** Restricts a route (or controller) to the listed roles (SUPER_ADMIN is always allowed). */
export const Roles = (...roles: MemberRole[]): MethodDecorator & ClassDecorator => SetMetadata(ROLES_KEY, roles);