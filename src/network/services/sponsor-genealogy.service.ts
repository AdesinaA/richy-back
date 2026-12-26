import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { AccountStatus } from '../../common/enums/account-status.enum';
import { AppException } from '../../common/exceptions/app.exception';
import { Member, MemberDocument } from '../../members/schemas/member.schema';
import { MembershipPaymentStatus } from '../../payments/enums/membership-payment-status.enum';
import { RelationshipStatus } from '../enums/relationship-status.enum';
import { isDuplicateKeyError } from '../network-errors.util';
import { isValidReferralLookup, normalizeReferralCode } from '../referral-code.util';
import { SponsorLink, SponsorLinkDocument } from '../schemas/sponsor-link.schema';

/** Account states that may still refer new members. */
export const ELIGIBLE_REFERRER_STATUSES: AccountStatus[] = [
  AccountStatus.Active,
  AccountStatus.PendingVerification,
];

export interface AssignSponsorInput {
  member: MemberDocument;
  sponsor: MemberDocument;
  session?: ClientSession;
}

export interface DescendantQuery {
  maxRelativeDepth: number;
  page: number;
  limit: number;
}

export interface DescendantResult {
  /** Generation of the member whose descendants are listed (0 = tree root). */
  memberGeneration: number;
  items: SponsorLinkDocument[];
  total: number;
}

export interface GenerationCount {
  /** Generation relative to the member (1 = direct referral). */
  generation: number;
  count: number;
}

const toObjectId = (value: string): Types.ObjectId | null =>
  Types.ObjectId.isValid(value) ? new Types.ObjectId(value) : null;

const invalidSponsor = (): AppException =>
  new AppException('INVALID_SPONSOR_CODE', 'The referral code is not valid', HttpStatus.BAD_REQUEST);

/**
 * Sponsor genealogy: records who personally referred each member and answers
 * ancestry/descendant queries. Relationships are created once at enrolment and
 * can never be changed through ordinary member operations; `assignSponsor`
 * refuses to overwrite an existing relationship.
 *
 * Materialised strategy: each link stores the ancestor chain (root first) and
 * its generation depth. Ancestor lookup is a single document read, descendant
 * lookup/counts use the multikey `ancestors` index, and generation counts are a
 * grouped aggregation over that same index — no recursive queries and no
 * collection scans. Trade-off: the chain is written once and never rewritten
 * (relationships are immutable in this phase), so there is no propagation cost.
 */
@Injectable()
export class SponsorGenealogyService {
  constructor(
    @InjectModel(SponsorLink.name) private readonly linkModel: Model<SponsorLinkDocument>,
    @InjectModel(Member.name) private readonly memberModel: Model<MemberDocument>,
  ) {}

  /**
   * Resolves a sponsor from a referral code or public member id. Unknown,
   * malformed and ineligible sponsors all produce the same generic error.
   */
  async resolveSponsor(code: string): Promise<{ sponsor: MemberDocument; presentedCode: string }> {
    const normalized = normalizeReferralCode(code);
    if (!isValidReferralLookup(normalized)) {
      throw invalidSponsor();
    }
    const sponsor = await this.memberModel
      .findOne({ $or: [{ referralCode: normalized }, { memberId: normalized }] })
      .exec();
    if (!sponsor || !this.isEligibleReferrer(sponsor)) {
      throw invalidSponsor();
    }
    return { sponsor, presentedCode: normalized };
  }

  /**
   * Sponsorship eligibility (Phase 4): a sponsor must hold a referral code,
   * have a PAID membership payment status and be ACTIVE or PENDING_VERIFICATION.
   * Unpaid, pending-payment, refunded, disputed, suspended and deactivated
   * accounts can never sponsor or receive a valid referral lookup.
   */
  isEligibleReferrer(member: MemberDocument): boolean {
    return (
      Boolean(member.referralCode) &&
      ELIGIBLE_REFERRER_STATUSES.includes(member.status) &&
      member.membershipPaymentStatus === MembershipPaymentStatus.Paid
    );
  }

  /** Active sponsor link of a member (their own genealogy record), if any. */
  async getActiveLink(memberInternalId: string, session?: ClientSession): Promise<SponsorLinkDocument | null> {
    const memberRef = toObjectId(memberInternalId);
    if (!memberRef) {
      return null;
    }
    const query = this.linkModel.findOne({ memberRef, status: RelationshipStatus.Active });
    if (session) {
      query.session(session);
    }
    return query.exec();
  }

  /** Generation depth of a member (0 = root member without a sponsor). */
  async getGeneration(memberInternalId: string, session?: ClientSession): Promise<number> {
    const link = await this.getActiveLink(memberInternalId, session);
    return link?.depth ?? 0;
  }

  /**
   * Creates the immutable sponsor link. Rejects self-sponsorship, duplicate
   * relationships and any relationship that would introduce a cycle (sponsor
   * being a descendant of the member). Enforced in the service and backed by
   * the `uniq_active_sponsor_member` index for concurrent registrations.
   */
  async assignSponsor(input: AssignSponsorInput): Promise<SponsorLinkDocument> {
    const { member, sponsor, session } = input;
    const memberId = String(member._id);
    const sponsorId = String(sponsor._id);

    if (memberId === sponsorId) {
      throw new AppException(
        'SELF_SPONSORSHIP_FORBIDDEN',
        'A member cannot be their own sponsor',
        HttpStatus.CONFLICT,
      );
    }

    const existing = await this.getActiveLink(memberId, session);
    if (existing) {
      throw new AppException(
        'SPONSOR_ALREADY_ASSIGNED',
        'The sponsor relationship for this member has already been established and cannot be changed',
        HttpStatus.CONFLICT,
      );
    }

    const sponsorLink = await this.getActiveLink(sponsorId, session);
    const sponsorAncestors = (sponsorLink?.ancestors ?? []).map((ancestor) => String(ancestor));
    if (sponsorId === memberId || sponsorAncestors.includes(memberId)) {
      throw new AppException(
        'SPONSOR_CYCLE_DETECTED',
        'This sponsor relationship would create a circular ancestry',
        HttpStatus.CONFLICT,
      );
    }

    const ancestors = [...sponsorAncestors.map((id) => new Types.ObjectId(id)), new Types.ObjectId(sponsorId)];

    try {
      const [created] = await this.linkModel.create(
        [
          {
            memberRef: member._id,
            memberPublicId: member.memberId,
            sponsorRef: sponsor._id,
            sponsorPublicId: sponsor.memberId,
            sponsorCode: sponsor.referralCode ?? sponsor.memberId,
            ancestors,
            depth: ancestors.length,
            status: RelationshipStatus.Active,
            endedAt: null,
            endedByMemberId: null,
            endReason: null,
          },
        ],
        session ? { session } : {},
      );
      return created;
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new AppException(
          'SPONSOR_ALREADY_ASSIGNED',
          'A sponsor relationship already exists for this member',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  /** Direct referrals of a member, oldest first, paginated. */
  async listDirectReferrals(
    sponsorInternalId: string,
    page: number,
    limit: number,
  ): Promise<{ items: SponsorLinkDocument[]; total: number }> {
    const sponsorRef = toObjectId(sponsorInternalId);
    if (!sponsorRef) {
      return { items: [], total: 0 };
    }
    const filter = { sponsorRef, status: RelationshipStatus.Active };
    const [items, total] = await Promise.all([
      this.linkModel
        .find(filter)
        .sort({ createdAt: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.linkModel.countDocuments(filter).exec(),
    ]);
    return { items, total };
  }

  /** Descendants of a member within a bounded relative depth, paginated. */
  async countDirectReferrals(sponsorInternalId: string): Promise<number> {
    const sponsorRef = toObjectId(sponsorInternalId);
    if (!sponsorRef) {
      return 0;
    }
    return this.linkModel.countDocuments({ sponsorRef, status: RelationshipStatus.Active }).exec();
  }

  /** Descendants of a member within a bounded relative depth, paginated. */
  async listDescendants(memberInternalId: string, query: DescendantQuery): Promise<DescendantResult> {
    const memberRef = toObjectId(memberInternalId);
    if (!memberRef) {
      return { memberGeneration: 0, items: [], total: 0 };
    }
    const memberGeneration = await this.getGeneration(memberInternalId);
    const filter = {
      ancestors: memberRef,
      status: RelationshipStatus.Active,
      depth: { $lte: memberGeneration + query.maxRelativeDepth },
    };
    const [items, total] = await Promise.all([
      this.linkModel
        .find(filter)
        .sort({ depth: 1, createdAt: 1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .exec(),
      this.linkModel.countDocuments(filter).exec(),
    ]);
    return { memberGeneration, items, total };
  }

  /** Number of descendants, optionally bounded by relative depth. */
  async countDescendants(memberInternalId: string, maxRelativeDepth?: number): Promise<number> {
    const memberRef = toObjectId(memberInternalId);
    if (!memberRef) {
      return 0;
    }
    const filter: Record<string, unknown> = { ancestors: memberRef, status: RelationshipStatus.Active };
    if (maxRelativeDepth !== undefined) {
      const memberGeneration = await this.getGeneration(memberInternalId);
      filter.depth = { $lte: memberGeneration + maxRelativeDepth };
    }
    return this.linkModel.countDocuments(filter).exec();
  }

  /** Referral counts per generation (relative to the member), bounded depth. */
  async countGenerations(memberInternalId: string, maxRelativeDepth: number): Promise<GenerationCount[]> {
    const memberRef = toObjectId(memberInternalId);
    if (!memberRef) {
      return [];
    }
    const memberGeneration = await this.getGeneration(memberInternalId);
    const rows = await this.linkModel
      .aggregate<{ _id: number; count: number }>([
        {
          $match: {
            ancestors: memberRef,
            status: RelationshipStatus.Active,
            depth: { $lte: memberGeneration + maxRelativeDepth },
          },
        },
        { $group: { _id: '$depth', count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ])
      .exec();
    return rows.map((row) => ({ generation: row._id - memberGeneration, count: row.count }));
  }

  /** Full sponsor relationship history for a member (active and superseded). */
  async getLinkHistory(memberInternalId: string): Promise<SponsorLinkDocument[]> {
    const memberRef = toObjectId(memberInternalId);
    if (!memberRef) {
      return [];
    }
    return this.linkModel.find({ memberRef }).sort({ createdAt: 1 }).exec();
  }

  /** Compensation helper for enrolment rollback on deployments without transactions. */
  async deleteActiveLinkForMember(memberInternalId: string): Promise<void> {
    const memberRef = toObjectId(memberInternalId);
    if (!memberRef) {
      return;
    }
    await this.linkModel.deleteOne({ memberRef, status: RelationshipStatus.Active }).exec();
  }
}