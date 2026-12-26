import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument, Types } from 'mongoose';
import { AccountStatus } from '../../common/enums/account-status.enum';
import { MemberRole } from '../../common/enums/member-role.enum';
import { MembershipPaymentStatus } from '../../payments/enums/membership-payment-status.enum';

export type MemberDocument = HydratedDocument<Member>;

/** Fields that must never leave the persistence layer. */
export const SENSITIVE_MEMBER_FIELDS = [
  'passwordHash',
  'emailVerificationTokenHash',
  'passwordResetTokenHash',
  'failedLoginAttempts',
  'lockUntil',
] as const;

@Schema({ _id: false })
export class MemberProfile {
  @Prop({ type: String, trim: true, maxlength: 500 })
  bio?: string;

  @Prop({ type: String, trim: true, maxlength: 2, uppercase: true })
  country?: string;

  @Prop({ type: String, trim: true, maxlength: 120 })
  city?: string;

  @Prop({ type: String, trim: true, maxlength: 64 })
  timezone?: string;

  @Prop({ type: String, trim: true, maxlength: 2048 })
  avatarUrl?: string;

  @Prop({ type: Date })
  dateOfBirth?: Date;
}

export const MemberProfileSchema = SchemaFactory.createForClass(MemberProfile);

/** Metadata recorded when an administrative role suspends an account. */
@Schema({ _id: false })
export class AccountSuspension {
  @Prop({ type: Date })
  suspendedAt?: Date;

  @Prop({ type: String, trim: true, maxlength: 500 })
  reason?: string;

  @Prop({ type: Date })
  suspendedUntil?: Date;

  @Prop({ type: String, trim: true, maxlength: 64 })
  suspendedByMemberId?: string;
}

export const AccountSuspensionSchema = SchemaFactory.createForClass(AccountSuspension);

@Schema({ timestamps: true, collection: 'members', versionKey: false })
export class Member {
  /** Public, non-sequential identifier exposed by the API. */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  memberId!: string;

  /** Public, non-sequential referral code (`RF…`). Absent on legacy records. */
  @Prop({ type: String, trim: true, uppercase: true, maxlength: 32 })
  referralCode?: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 80 })
  firstName!: string;

  @Prop({ type: String, required: true, trim: true, maxlength: 80 })
  lastName!: string;

  /** Always stored lower-cased and trimmed. */
  @Prop({ type: String, required: true, lowercase: true, trim: true, maxlength: 254 })
  email!: string;

  @Prop({ type: String, trim: true, maxlength: 32 })
  phoneNumber?: string;

  /** Argon2id encoded hash. Never selected by default and never serialized. */
  @Prop({ type: String, required: true, select: false })
  passwordHash!: string;

  @Prop({ type: String, enum: Object.values(MemberRole), default: MemberRole.Member, required: true })
  role!: MemberRole;

  @Prop({
    type: String,
    enum: Object.values(AccountStatus),
    default: AccountStatus.PendingVerification,
    required: true,
  })
  status!: AccountStatus;

  /**
   * Membership payment eligibility (Phase 4). Derived from verified payment
   * records — payments are the financial source of truth; this is the indexed
   * projection used by eligibility checks. Independent of email verification.
   */
  @Prop({
    type: String,
    enum: Object.values(MembershipPaymentStatus),
    default: MembershipPaymentStatus.Unpaid,
    required: true,
  })
  membershipPaymentStatus!: MembershipPaymentStatus;

  @Prop({ type: Boolean, default: false })
  emailVerified!: boolean;

  @Prop({ type: Date, default: null })
  emailVerifiedAt!: Date | null;

  /** Reserved for a future SMS verification flow; no external SMS provider yet. */
  @Prop({ type: Boolean, default: false })
  phoneVerified!: boolean;

  @Prop({ type: Date, default: null })
  phoneVerifiedAt!: Date | null;

  @Prop({ type: MemberProfileSchema, default: () => ({}) })
  profile!: MemberProfile;

  @Prop({ type: Date, default: () => new Date() })
  registeredAt!: Date;

  @Prop({ type: Date, default: null })
  lastLoginAt!: Date | null;

  /** Salted hash of the last login IP; the raw address is not persisted. */
  @Prop({ type: String, default: null, select: false })
  lastLoginIpHash?: string | null;

  @Prop({ type: AccountSuspensionSchema, default: null })
  suspension!: AccountSuspension | null;

  @Prop({ type: Date, default: null })
  passwordChangedAt!: Date | null;

  // ---- Internal security state (never selected by default) -----------------
  /** Sparse unique: absent (not null) when no token is outstanding. */
  @Prop({ type: String, select: false })
  emailVerificationTokenHash?: string;

  @Prop({ type: Date, default: null, select: false })
  emailVerificationExpiresAt?: Date | null;

  @Prop({ type: Date, default: null, select: false })
  emailVerificationSentAt?: Date | null;

  /** Sparse unique: absent (not null) when no token is outstanding. */
  @Prop({ type: String, select: false })
  passwordResetTokenHash?: string;

  @Prop({ type: Date, default: null, select: false })
  passwordResetExpiresAt?: Date | null;

  @Prop({ type: Number, default: 0, select: false })
  failedLoginAttempts?: number;

  @Prop({ type: Date, default: null, select: false })
  lockUntil?: Date | null;
}

export const MemberSchema = SchemaFactory.createForClass(Member);

MemberSchema.index({ email: 1 }, { unique: true, name: 'uniq_email' });
MemberSchema.index({ memberId: 1 }, { unique: true, name: 'uniq_memberId' });
MemberSchema.index({ referralCode: 1 }, { unique: true, sparse: true, name: 'uniq_referralCode' });
MemberSchema.index({ role: 1, status: 1 }, { name: 'role_status' });
MemberSchema.index({ membershipPaymentStatus: 1, status: 1 }, { name: 'payment_eligibility' });
MemberSchema.index({ createdAt: -1 }, { name: 'createdAt_desc' });
MemberSchema.index(
  { emailVerificationTokenHash: 1 },
  { unique: true, sparse: true, name: 'uniq_emailVerificationTokenHash' },
);
MemberSchema.index(
  { passwordResetTokenHash: 1 },
  { unique: true, sparse: true, name: 'uniq_passwordResetTokenHash' },
);

MemberSchema.set('toJSON', {
  versionKey: false,
  transform: (_doc, ret) => {
    const record = ret as unknown as Record<string, unknown>;
    for (const field of SENSITIVE_MEMBER_FIELDS) {
      delete record[field];
    }
    return record;
  },
});