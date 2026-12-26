import type { MemberDocument } from './schemas/member.schema';
import type {
  MemberListResponseDto,
  MemberProfileDto,
  MemberResponseDto,
  MemberSuspensionDto,
} from './dto/member-response.dto';

const iso = (value?: Date | null): string | null => (value ? value.toISOString() : null);

function toProfile(doc: MemberDocument): MemberProfileDto {
  const profile = doc.profile ?? {};
  return {
    ...(profile.bio !== undefined ? { bio: profile.bio } : {}),
    ...(profile.country !== undefined ? { country: profile.country } : {}),
    ...(profile.city !== undefined ? { city: profile.city } : {}),
    ...(profile.timezone !== undefined ? { timezone: profile.timezone } : {}),
    ...(profile.avatarUrl !== undefined ? { avatarUrl: profile.avatarUrl } : {}),
    ...(profile.dateOfBirth ? { dateOfBirth: profile.dateOfBirth.toISOString() } : {}),
  };
}

function toSuspension(doc: MemberDocument): MemberSuspensionDto | null {
  const suspension = doc.suspension;
  if (!suspension || !suspension.suspendedAt) {
    return null;
  }
  return {
    suspendedAt: suspension.suspendedAt.toISOString(),
    ...(suspension.reason ? { reason: suspension.reason } : {}),
    ...(suspension.suspendedUntil ? { suspendedUntil: suspension.suspendedUntil.toISOString() } : {}),
    ...(suspension.suspendedByMemberId ? { suspendedByMemberId: suspension.suspendedByMemberId } : {}),
  };
}

/**
 * Explicit serializer: only whitelisted, non-sensitive fields are copied so
 * password hashes and token hashes can never leak through a response.
 */
export function toMemberResponse(doc: MemberDocument): MemberResponseDto {
  const timestamps = doc as unknown as { createdAt?: Date; updatedAt?: Date };
  return {
    id: String(doc._id),
    memberId: doc.memberId,
    referralCode: doc.referralCode ?? null,
    firstName: doc.firstName,
    lastName: doc.lastName,
    email: doc.email,
    phoneNumber: doc.phoneNumber ?? null,
    role: doc.role,
    status: doc.status,
    emailVerified: doc.emailVerified,
    emailVerifiedAt: iso(doc.emailVerifiedAt),
    phoneVerified: doc.phoneVerified,
    profile: toProfile(doc),
    registeredAt: (doc.registeredAt ?? timestamps.createdAt ?? new Date()).toISOString(),
    lastLoginAt: iso(doc.lastLoginAt),
    suspension: toSuspension(doc),
    createdAt: (timestamps.createdAt ?? new Date()).toISOString(),
    updatedAt: (timestamps.updatedAt ?? new Date()).toISOString(),
  };
}

export function toMemberListResponse(
  items: MemberDocument[],
  total: number,
  page: number,
  limit: number,
): MemberListResponseDto {
  return {
    items: items.map(toMemberResponse),
    total,
    page,
    limit,
    pages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}