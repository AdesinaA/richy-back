/** Roles ordered from most to least privileged. */
export enum MemberRole {
  SuperAdmin = 'SUPER_ADMIN',
  Admin = 'ADMIN',
  Support = 'SUPPORT',
  Member = 'MEMBER',
}

export const MEMBER_ROLES: MemberRole[] = [
  MemberRole.SuperAdmin,
  MemberRole.Admin,
  MemberRole.Support,
  MemberRole.Member,
];

/** Privilege rank used for hierarchical authorization checks. */
export const ROLE_RANK: Record<MemberRole, number> = {
  [MemberRole.SuperAdmin]: 40,
  [MemberRole.Admin]: 30,
  [MemberRole.Support]: 20,
  [MemberRole.Member]: 10,
};

/** Roles that may access member-management endpoints. */
export const ADMINISTRATIVE_ROLES: MemberRole[] = [
  MemberRole.SuperAdmin,
  MemberRole.Admin,
  MemberRole.Support,
];

/** Roles that may change member records or account status. */
export const MEMBER_MANAGEMENT_ROLES: MemberRole[] = [MemberRole.SuperAdmin, MemberRole.Admin];

export function isRoleAtLeast(role: MemberRole, minimum: MemberRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}