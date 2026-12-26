import { AccountStatus } from '../common/enums/account-status.enum';
import { MemberRole } from '../common/enums/member-role.enum';
import { toMemberListResponse, toMemberResponse } from './member.mapper';
import type { MemberDocument } from './schemas/member.schema';

const buildDoc = (overrides: Partial<Record<string, unknown>> = {}): MemberDocument =>
  ({
    _id: '665f1c2a9b1e4a0012a3b4c5',
    memberId: 'RK7F3KQ2M9AB',
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    role: MemberRole.Member,
    status: AccountStatus.Active,
    emailVerified: true,
    emailVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
    phoneVerified: false,
    phoneVerifiedAt: null,
    profile: { city: 'Dubai' },
    registeredAt: new Date('2026-01-01T00:00:00.000Z'),
    lastLoginAt: null,
    suspension: null,
    passwordHash: '$argon2id$secret',
    emailVerificationTokenHash: 'hash',
    passwordResetTokenHash: 'hash',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-02T00:00:00.000Z'),
    ...overrides,
  }) as unknown as MemberDocument;

describe('member.mapper', () => {
  it('serializes whitelisted fields and never leaks secrets', () => {
    const response = toMemberResponse(buildDoc());

    expect(response).toMatchObject({
      id: '665f1c2a9b1e4a0012a3b4c5',
      memberId: 'RK7F3KQ2M9AB',
      email: 'ada@example.com',
      role: MemberRole.Member,
      status: AccountStatus.Active,
      phoneNumber: null,
      profile: { city: 'Dubai' },
      suspension: null,
    });
    const serialized = JSON.stringify(response);
    expect(serialized).not.toContain('secret');
    expect(serialized).not.toMatch(/passwordHash|TokenHash|failedLoginAttempts|lockUntil/);
  });

  it('maps suspension metadata and computes page counts', () => {
    const doc = buildDoc({
      suspension: {
        suspendedAt: new Date('2026-02-01T00:00:00.000Z'),
        reason: 'Policy violation',
        suspendedByMemberId: 'RKADMIN0001',
      },
    });

    expect(toMemberResponse(doc).suspension).toEqual({
      suspendedAt: '2026-02-01T00:00:00.000Z',
      reason: 'Policy violation',
      suspendedByMemberId: 'RKADMIN0001',
    });
    expect(toMemberListResponse([doc], 41, 2, 20)).toMatchObject({ total: 41, page: 2, limit: 20, pages: 3 });
    expect(toMemberListResponse([], 0, 1, 20).pages).toBe(0);
  });
});