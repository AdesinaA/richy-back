import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import { SessionRevokeReason } from '../auth/schemas/refresh-session.schema';
import { SessionsService } from '../auth/sessions.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AccountStatus } from '../common/enums/account-status.enum';
import { MemberRole, ROLE_RANK } from '../common/enums/member-role.enum';
import { AppException } from '../common/exceptions/app.exception';
import { ListMembersQueryDto, MemberSortField } from './dto/list-members-query.dto';
import type { MemberListResponseDto, MemberResponseDto } from './dto/member-response.dto';
import type { UpdateMemberStatusDto } from './dto/update-member-status.dto';
import type { UpdateMemberDto } from './dto/update-member.dto';
import type { UpdateProfileDto } from './dto/update-profile.dto';
import { generateMemberId } from './member-id.util';
import { generateReferralCode } from '../network/referral-code.util';
import { MembershipPaymentStatus } from '../payments/enums/membership-payment-status.enum';
import { toMemberListResponse, toMemberResponse } from './member.mapper';
import { Member, MemberDocument, MemberProfile } from './schemas/member.schema';

export interface CreateMemberInput {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber?: string;
  passwordHash: string;
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  (error as { code?: unknown }).code === 11000;

/**
 * Member records: registration persistence, self-service profile updates and
 * administrative member management. Authorization decisions live here (never
 * only in the controller) so they hold for every caller.
 */
@Injectable()
export class MembersService {
  constructor(
    @InjectModel(Member.name) private readonly memberModel: Model<MemberDocument>,
    private readonly sessions: SessionsService,
    private readonly audit: AuditService,
  ) {}

  async createMember(input: CreateMemberInput, session?: ClientSession): Promise<MemberDocument> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        return await this.insertMember(input, session);
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          // Duplicate public ids/codes are retryable; a duplicate email is terminal.
          const keyPattern = (error as { keyPattern?: Record<string, unknown> }).keyPattern ?? {};
          if (keyPattern.email !== undefined) {
            throw new AppException(
              'EMAIL_IN_USE',
              'An account with this email address already exists',
              HttpStatus.CONFLICT,
            );
          }
          if (keyPattern.memberId !== undefined || keyPattern.referralCode !== undefined) {
            continue;
          }
          throw new AppException(
            'CONFLICT',
            'Unable to create the member account',
            HttpStatus.CONFLICT,
          );
        }
        throw error;
      }
    }
    throw new AppException('CONFLICT', 'Unable to allocate a unique member id', HttpStatus.CONFLICT);
  }

  private async insertMember(input: CreateMemberInput, session?: ClientSession): Promise<MemberDocument> {
    const [created] = await this.memberModel.create(
      [
        {
          memberId: generateMemberId(),
          referralCode: generateReferralCode(),
          firstName: input.firstName.trim(),
          lastName: input.lastName.trim(),
          email: input.email.trim().toLowerCase(),
          ...(input.phoneNumber ? { phoneNumber: input.phoneNumber.trim() } : {}),
          passwordHash: input.passwordHash,
          role: MemberRole.Member,
          status: AccountStatus.PendingVerification,
          membershipPaymentStatus: MembershipPaymentStatus.Unpaid,
          emailVerified: false,
          emailVerifiedAt: null,
          phoneVerified: false,
          phoneVerifiedAt: null,
          profile: {},
          registeredAt: new Date(),
          lastLoginAt: null,
          suspension: null,
        },
      ],
      session ? { session } : {},
    );
    return created;
  }

  /** Looks up an authenticated identity; sensitive fields are excluded by schema. */
  async findForAuth(mongoId: string): Promise<MemberDocument | null> {
    if (!Types.ObjectId.isValid(mongoId)) {
      return null;
    }
    return this.memberModel.findById(mongoId).exec();
  }

  /**
   * Updates the derived membership payment eligibility. Called by the payment
   * verification flow inside the same MongoDB transaction as the payment
   * update; never exposed to members directly.
   */
  async updateMembershipPaymentStatus(
    mongoId: string,
    status: MembershipPaymentStatus,
    session?: ClientSession,
  ): Promise<MemberDocument | null> {
    if (!Types.ObjectId.isValid(mongoId)) {
      return null;
    }
    const query = this.memberModel.findOneAndUpdate(
      { _id: mongoId },
      { $set: { membershipPaymentStatus: status } },
      { new: true, ...(session ? { session } : {}) },
    );
    return query.exec();
  }

  /** Payment activation is only permitted for ACTIVE or PENDING_VERIFICATION accounts. */
  async activateMembershipPayment(
    mongoId: string,
    session?: ClientSession,
  ): Promise<MemberDocument | null> {
    if (!Types.ObjectId.isValid(mongoId)) {
      return null;
    }
    const query = this.memberModel.findOneAndUpdate(
      { _id: mongoId, status: { $in: [AccountStatus.Active, AccountStatus.PendingVerification] } },
      { $set: { membershipPaymentStatus: MembershipPaymentStatus.Paid } },
      { new: true, ...(session ? { session } : {}) },
    );
    return query.exec();
  }

  /** Finds a member by internal id without creating it; returns null when absent. */
  async findById(mongoId: string, session?: ClientSession): Promise<MemberDocument | null> {
    if (!Types.ObjectId.isValid(mongoId)) {
      return null;
    }
    const query = this.memberModel.findById(mongoId);
    if (session) {
      query.session(session);
    }
    return query.exec();
  }

  /** Members marked paid without a matching verified registration payment (reconciliation). */
  async findPaidMembers(): Promise<MemberDocument[]> {
    return this.memberModel
      .find({ membershipPaymentStatus: MembershipPaymentStatus.Paid })
      .sort({ createdAt: 1 })
      .limit(500)
      .exec();
  }

  /** Resolves either the internal ObjectId or the public member id. */
  async findByIdentifier(identifier: string): Promise<MemberDocument | null> {
    if (Types.ObjectId.isValid(identifier) && String(new Types.ObjectId(identifier)) === identifier) {
      return this.memberModel.findById(identifier).exec();
    }
    return this.memberModel.findOne({ memberId: identifier }).exec();
  }

  private async requireMember(identifier: string): Promise<MemberDocument> {
    const member = await this.findByIdentifier(identifier);
    if (!member) {
      throw new AppException('MEMBER_NOT_FOUND', 'Member not found', HttpStatus.NOT_FOUND);
    }
    return member;
  }

  /**
   * Compensation-only helper used by network enrolment when relationship
   * writes fail on a deployment without transactions. Removes a member record
   * that was created moments earlier in the same (failed) enrolment attempt.
   */
  async deleteNewlyCreatedMember(mongoId: string): Promise<void> {
    if (!Types.ObjectId.isValid(mongoId)) {
      return;
    }
    await this.memberModel.deleteOne({ _id: mongoId }).exec();
  }

  async getProfile(memberId: string): Promise<MemberResponseDto> {
    return toMemberResponse(await this.requireMember(memberId));
  }

  async updateOwnProfile(memberId: string, dto: UpdateProfileDto): Promise<MemberResponseDto> {
    const member = await this.requireMember(memberId);

    if (dto.firstName !== undefined) member.firstName = dto.firstName.trim();
    if (dto.lastName !== undefined) member.lastName = dto.lastName.trim();
    if (dto.phoneNumber !== undefined) member.phoneNumber = dto.phoneNumber.trim();
    this.applyProfile(member, dto.profile);

    await member.save();
    return toMemberResponse(member);
  }

  private applyProfile(member: MemberDocument, profile?: UpdateProfileDto['profile']): void {
    if (!profile) {
      return;
    }
    const current: MemberProfile = member.profile ?? {};
    if (profile.bio !== undefined) current.bio = profile.bio;
    if (profile.country !== undefined) current.country = profile.country.toUpperCase();
    if (profile.city !== undefined) current.city = profile.city;
    if (profile.timezone !== undefined) current.timezone = profile.timezone;
    if (profile.avatarUrl !== undefined) current.avatarUrl = profile.avatarUrl;
    if (profile.dateOfBirth !== undefined) current.dateOfBirth = new Date(profile.dateOfBirth);
    member.profile = current;
    member.markModified('profile');
  }

  async list(query: ListMembersQueryDto): Promise<MemberListResponseDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const sortBy: MemberSortField = query.sortBy ?? 'createdAt';
    const sortOrder = query.sortOrder === 'asc' ? 1 : -1;

    const filter: Record<string, unknown> = {};
    if (query.role) filter.role = query.role;
    if (query.status) filter.status = query.status;
    if (query.emailVerified !== undefined) filter.emailVerified = query.emailVerified;
    if (query.search && query.search.trim() !== '') {
      const pattern = new RegExp(escapeRegExp(query.search.trim()), 'i');
      filter.$or = [{ firstName: pattern }, { lastName: pattern }, { email: pattern }, { memberId: pattern }];
    }

    const [items, total] = await Promise.all([
      this.memberModel
        .find(filter)
        .sort({ [sortBy]: sortOrder })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.memberModel.countDocuments(filter).exec(),
    ]);

    return toMemberListResponse(items, total, page, limit);
  }

  async getForAdmin(identifier: string): Promise<MemberResponseDto> {
    return toMemberResponse(await this.requireMember(identifier));
  }

  async adminUpdate(
    actor: AuthenticatedMember,
    identifier: string,
    dto: UpdateMemberDto,
  ): Promise<MemberResponseDto> {
    const target = await this.requireMember(identifier);
    this.assertCanManage(actor, target);

    const previousRole = target.role;

    if (dto.role !== undefined && dto.role !== target.role) {
      if (actor.id === String(target._id)) {
        throw new AppException(
          'FORBIDDEN',
          'You cannot change your own role',
          HttpStatus.FORBIDDEN,
        );
      }
      if (dto.role === MemberRole.SuperAdmin && actor.role !== MemberRole.SuperAdmin) {
        throw new AppException(
          'FORBIDDEN',
          'Only a super administrator can assign the SUPER_ADMIN role',
          HttpStatus.FORBIDDEN,
        );
      }
      if (ROLE_RANK[dto.role] >= ROLE_RANK[actor.role]) {
        throw new AppException(
          'FORBIDDEN',
          'You cannot assign a role equal to or higher than your own',
          HttpStatus.FORBIDDEN,
        );
      }
      target.role = dto.role;
    }

    if (dto.firstName !== undefined) target.firstName = dto.firstName.trim();
    if (dto.lastName !== undefined) target.lastName = dto.lastName.trim();
    if (dto.phoneNumber !== undefined) target.phoneNumber = dto.phoneNumber.trim();
    this.applyProfile(target, dto.profile);

    await target.save();

    if (previousRole !== target.role) {
      this.audit.record({
        action: 'member.role.changed',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        targetMemberId: target.memberId,
        metadata: { from: previousRole, to: target.role },
      });
    } else {
      this.audit.record({
        action: 'member.profile.updated',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        targetMemberId: target.memberId,
      });
    }

    return toMemberResponse(target);
  }

  async updateStatus(
    actor: AuthenticatedMember,
    identifier: string,
    dto: UpdateMemberStatusDto,
  ): Promise<MemberResponseDto> {
    const target = await this.requireMember(identifier);
    this.assertCanManage(actor, target);

    if (actor.id === String(target._id)) {
      throw new AppException(
        'FORBIDDEN',
        'You cannot change the status of your own account',
        HttpStatus.FORBIDDEN,
      );
    }

    const nextStatus = dto.status as AccountStatus;

    if (nextStatus === AccountStatus.Active) {
      target.status = AccountStatus.Active;
      target.suspension = null;
      target.markModified('suspension');
    } else {
      target.status = nextStatus;
      target.suspension = {
        suspendedAt: new Date(),
        reason: dto.reason?.trim(),
        ...(dto.suspendedUntil ? { suspendedUntil: new Date(dto.suspendedUntil) } : {}),
        suspendedByMemberId: actor.memberId,
      };
      target.markModified('suspension');
    }

    await target.save();

    let revokedSessions = 0;
    if (nextStatus !== AccountStatus.Active) {
      revokedSessions = await this.sessions.revokeAllForMember(
        String(target._id),
        SessionRevokeReason.AccountBlocked,
      );
    }

    this.audit.record({
      action: 'member.status.updated',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      targetMemberId: target.memberId,
      metadata: {
        status: nextStatus,
        ...(dto.reason ? { hasReason: true } : {}),
        revokedSessions,
      },
    });

    return toMemberResponse(target);
  }

  /** Administrative actions may only target members with a strictly lower rank. */
  private assertCanManage(actor: AuthenticatedMember, target: MemberDocument): void {
    if (actor.role !== MemberRole.SuperAdmin && target.role === MemberRole.SuperAdmin) {
      throw new AppException(
        'FORBIDDEN',
        'You cannot manage a super administrator account',
        HttpStatus.FORBIDDEN,
      );
    }
    if (ROLE_RANK[target.role] >= ROLE_RANK[actor.role]) {
      throw new AppException(
        'FORBIDDEN',
        'You cannot manage a member with an equal or higher role',
        HttpStatus.FORBIDDEN,
      );
    }
  }
}