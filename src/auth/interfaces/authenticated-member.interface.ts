import type { AccountStatus } from '../../common/enums/account-status.enum';
import type { MemberRole } from '../../common/enums/member-role.enum';

/** Verified identity attached to the request by `JwtAuthGuard`. */
export interface AuthenticatedMember {
  /** Internal MongoDB id (ObjectId as string). */
  id: string;
  /** Public, non-guessable member identifier. */
  memberId: string;
  email: string;
  firstName: string;
  lastName: string;
  role: MemberRole;
  status: AccountStatus;
  emailVerified: boolean;
  /** Session (`sid` claim) the access token was issued for. */
  sessionId: string;
}

export interface AuthenticatedRequest {
  member?: AuthenticatedMember;
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  get?(name: string): string | undefined;
}