import { ExecutionContext, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { AccountStatus } from '../../common/enums/account-status.enum';
import { MemberRole } from '../../common/enums/member-role.enum';
import { AppException } from '../../common/exceptions/app.exception';
import type { AuthenticatedMember } from '../interfaces/authenticated-member.interface';
import { extractBearerToken, JwtAuthGuard } from './jwt-auth.guard';
import { RolesGuard } from './roles.guard';

const contextFor = (request: Record<string, unknown>): ExecutionContext =>
  ({
    getType: () => 'http',
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => request }),
  }) as unknown as ExecutionContext;

const reflectorWith = (metadata: Record<string, unknown>): Reflector =>
  ({
    getAllAndOverride: (key: string) => metadata[key],
  }) as unknown as Reflector;

describe('extractBearerToken', () => {
  it('parses the Authorization header case-insensitively', () => {
    expect(extractBearerToken('Bearer abc.def')).toBe('abc.def');
    expect(extractBearerToken(['bearer  abc'])).toBe('abc');
    expect(extractBearerToken('Basic abc')).toBeNull();
    expect(extractBearerToken(undefined)).toBeNull();
  });
});

describe('JwtAuthGuard', () => {
  const tokens = { verifyAccessToken: jest.fn() };
  const sessions = { isSessionActive: jest.fn() };
  const members = { findForAuth: jest.fn() };

  const build = (metadata: Record<string, unknown> = {}) =>
    new JwtAuthGuard(
      reflectorWith(metadata),
      tokens as never,
      members as never,
      sessions as never,
    );

  beforeEach(() => jest.clearAllMocks());

  it('bypasses authentication for @Public() routes', async () => {
    const guard = build({ [IS_PUBLIC_KEY]: true });
    await expect(guard.canActivate(contextFor({ headers: {} }))).resolves.toBe(true);
    expect(tokens.verifyAccessToken).not.toHaveBeenCalled();
  });

  it('rejects requests without a bearer token', async () => {
    const guard = build();
    await expect(guard.canActivate(contextFor({ headers: {} }))).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(guard.canActivate(contextFor({ headers: {} }))).rejects.toBeInstanceOf(AppException);
  });

  it('resolves the member and attaches identity to the request', async () => {
    tokens.verifyAccessToken.mockResolvedValue({ sub: '665f1c2a9b1e4a0012a3b4c5', sid: 'sess-1', role: MemberRole.Member });
    members.findForAuth.mockResolvedValue({
      _id: '665f1c2a9b1e4a0012a3b4c5',
      memberId: 'RK7F3KQ2M9AB',
      email: 'ada@example.com',
      firstName: 'Ada',
      lastName: 'Lovelace',
      role: MemberRole.Member,
      status: AccountStatus.Active,
      emailVerified: true,
    });
    sessions.isSessionActive.mockResolvedValue(true);

    const request: Record<string, unknown> = { headers: { authorization: 'Bearer token' } };
    await expect(build().canActivate(contextFor(request))).resolves.toBe(true);
    expect(request.member).toMatchObject({ memberId: 'RK7F3KQ2M9AB', sessionId: 'sess-1' });
  });

  it('rejects blocked accounts and revoked sessions', async () => {
    tokens.verifyAccessToken.mockResolvedValue({ sub: 'id', sid: 'sess-1', role: MemberRole.Member });
    members.findForAuth.mockResolvedValue({ status: AccountStatus.Suspended });
    const request = { headers: { authorization: 'Bearer token' } };

    await expect(build().canActivate(contextFor(request))).rejects.toMatchObject({ code: 'UNAUTHORIZED' });

    members.findForAuth.mockResolvedValue({ _id: 'id', status: AccountStatus.Active });
    sessions.isSessionActive.mockResolvedValue(false);
    await expect(build().canActivate(contextFor(request))).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
});

describe('RolesGuard', () => {
  const member = (role: MemberRole): AuthenticatedMember =>
    ({
      id: 'id',
      memberId: 'RK1',
      email: 'a@example.com',
      firstName: 'A',
      lastName: 'B',
      role,
      status: AccountStatus.Active,
      emailVerified: true,
      sessionId: 'sid',
    }) as AuthenticatedMember;

  it('allows routes without role metadata', () => {
    expect(new RolesGuard(reflectorWith({})).canActivate(contextFor({ member: member(MemberRole.Member) }))).toBe(true);
  });

  it('enforces the listed roles and lets SUPER_ADMIN through', () => {
    const reflector = reflectorWith({ [ROLES_KEY]: [MemberRole.Admin] });
    const guard = new RolesGuard(reflector);

    expect(guard.canActivate(contextFor({ member: member(MemberRole.Admin) }))).toBe(true);
    expect(guard.canActivate(contextFor({ member: member(MemberRole.SuperAdmin) }))).toBe(true);
    expect(() => guard.canActivate(contextFor({ member: member(MemberRole.Member) }))).toThrow(AppException);
    expect(() => guard.canActivate(contextFor({}))).toThrow(AppException);
  });
});