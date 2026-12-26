import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { setTimeout as sleep } from 'node:timers/promises';
import { AuditService } from '../../audit/audit.service';
import { AppException } from '../../common/exceptions/app.exception';
import type { MemberDocument } from '../../members/schemas/member.schema';
import { MembersService } from '../../members/members.service';
import { PlacementMethod } from '../enums/placement-method.enum';
import { PlacementSide } from '../enums/placement-side.enum';
import { isRetryableNetworkConflict, isTransactionUnsupportedError } from '../network-errors.util';
import type { BinaryPlacementDocument } from '../schemas/binary-placement.schema';
import type { SponsorLinkDocument } from '../schemas/sponsor-link.schema';
import { BinaryPlacementService } from './binary-placement.service';
import { SponsorGenealogyService } from './sponsor-genealogy.service';

export interface NetworkEnrolmentInput {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber?: string;
  passwordHash: string;
  /** Referral code (or public member id) of the sponsoring member. */
  sponsorCode?: string;
  /** Preferred starting branch; the placement engine decides the final slot. */
  preferredSide?: PlacementSide;
}

export interface NetworkEnrolmentResult {
  member: MemberDocument;
  sponsor: MemberDocument | null;
  sponsorLink: SponsorLinkDocument | null;
  placement: BinaryPlacementDocument | null;
  placementMethod: PlacementMethod | null;
}

/**
 * Options for callers that already hold a MongoDB transaction (Phase 4: the
 * payment verification flow activates membership and enrols the member in one
 * transaction).
 */
export interface NetworkEnrolmentOptions {
  session?: ClientSession;
  /**
   * Sponsor eligibility check supplied by the caller. When provided it
   * replaces the default eligibility rule (used by the payment-gated
   * registration workflow, which only allows fully eligible sponsors).
   */
  isSponsorEligible?: (sponsor: MemberDocument) => boolean;
}

/** Network choices for a member that already exists (payment-gated enrolment). */
export interface ExistingMemberEnrolmentInput {
  member: MemberDocument;
  sponsorCode?: string;
  preferredSide?: PlacementSide;
}

const MAX_CONFLICT_ATTEMPTS = 6;

/**
 * Network enrolment: creates the member together with its sponsor link and
 * binary placement.
 *
 * Concurrency strategy:
 * - The member, sponsor link and placement are written inside one MongoDB
 *   transaction when the deployment supports it (replica set / Atlas).
 * - Concurrent registrations that claim the same relationship or binary slot
 *   are rejected by the unique indexes; the aborted transaction is retried
 *   from scratch so the placement is re-planned against fresh state.
 * - On a standalone `mongod` (no transactions) the same steps run with
 *   compensating writes: a placement retry loop plus best-effort cleanup of
 *   the member record if a relationship write fails. This is weaker than a
 *   transaction and is logged as such; production should use a replica set.
 */
@Injectable()
export class NetworkEnrolmentService {
  private readonly logger = new Logger(NetworkEnrolmentService.name);

  constructor(
    private readonly members: MembersService,
    private readonly sponsors: SponsorGenealogyService,
    private readonly placements: BinaryPlacementService,
    private readonly audit: AuditService,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  async enrol(input: NetworkEnrolmentInput, options: NetworkEnrolmentOptions = {}): Promise<NetworkEnrolmentResult> {
    const preferredSide = input.preferredSide ?? PlacementSide.Left;
    const sponsor = input.sponsorCode
      ? await this.resolveSponsor(input.sponsorCode, options)
      : null;

    if (options.session) {
      // Inside a caller-owned transaction: no fallback, no compensation. The
      // caller decides how to handle failures and retries.
      const result = await this.persist(input, sponsor, preferredSide, options.session);
      this.recordSuccess(result);
      return result;
    }

    for (let attempt = 1; attempt <= MAX_CONFLICT_ATTEMPTS; attempt += 1) {
      try {
        const result = await this.runEnrolment(input, sponsor, preferredSide);
        this.recordSuccess(result);
        return result;
      } catch (error) {
        if (attempt < MAX_CONFLICT_ATTEMPTS && isRetryableNetworkConflict(error)) {
          // Another registration claimed the same relationship or position:
          // re-plan from fresh state after a short jittered pause.
          await sleep(5 + Math.floor(Math.random() * 20));
          continue;
        }
        throw error;
      }
    }
    throw new AppException(
      'CONFLICT',
      'The network enrolment could not be completed due to concurrent activity',
      HttpStatus.CONFLICT,
    );
  }

  private async resolveSponsor(
    code: string,
    options: NetworkEnrolmentOptions = {},
  ): Promise<MemberDocument> {
    try {
      const resolved = await this.sponsors.resolveSponsor(code);
      if (options.isSponsorEligible && !options.isSponsorEligible(resolved.sponsor)) {
        throw new AppException(
          'INVALID_SPONSOR_CODE',
          'The referral code is not valid',
          HttpStatus.BAD_REQUEST,
        );
      }
      return resolved.sponsor;
    } catch (error) {
      if (error instanceof AppException) {
        this.audit.record({
          action: 'network.sponsor.rejected',
          outcome: 'failure',
          metadata: { reason: error.code },
        });
      }
      throw error;
    }
  }

  /**
   * Enrols an existing, already-paid member: creates the immutable sponsor
   * link and the binary placement inside the caller's transaction. Used by the
   * payment verification flow, which owns the member record and the
   * transaction; no member is created here.
   */
  async enrolExistingMember(
    input: ExistingMemberEnrolmentInput,
    options: Pick<NetworkEnrolmentOptions, 'session' | 'isSponsorEligible'> & { session: ClientSession },
  ): Promise<NetworkEnrolmentResult> {
    const preferredSide = input.preferredSide ?? PlacementSide.Left;
    const sponsor = input.sponsorCode
      ? await this.resolveSponsor(input.sponsorCode, options)
      : null;

    const existingLink = await this.sponsors.getActiveLink(String(input.member._id), options.session);
    if (existingLink) {
      // Enrolment is applied at most once.
      return {
        member: input.member,
        sponsor,
        sponsorLink: existingLink,
        placement: await this.placements.getActivePlacement(String(input.member._id), options.session),
        placementMethod: null,
      };
    }

    let sponsorLink: SponsorLinkDocument | null = null;
    let placement: BinaryPlacementDocument | null = null;
    if (sponsor) {
      sponsorLink = await this.sponsors.assignSponsor({
        member: input.member,
        sponsor,
        session: options.session,
      });
      placement = await this.placements.placeMember({
        member: input.member,
        sponsor,
        preferredSide,
        session: options.session,
      });
    }

    const result: NetworkEnrolmentResult = {
      member: input.member,
      sponsor,
      sponsorLink,
      placement,
      placementMethod: placement?.method ?? null,
    };
    this.recordSuccess(result);
    return result;
  }

  private async runEnrolment(
    input: NetworkEnrolmentInput,
    sponsor: MemberDocument | null,
    preferredSide: PlacementSide,
  ): Promise<NetworkEnrolmentResult> {
    const session = await this.connection.startSession();
    try {
      let result: NetworkEnrolmentResult | undefined;
      try {
        result = await session.withTransaction(
          async () => this.persist(input, sponsor, preferredSide, session),
          { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
        );
      } catch (error) {
        if (!isTransactionUnsupportedError(error)) {
          throw error;
        }
        this.logger.warn(
          'MongoDB deployment does not support multi-document transactions; network enrolment uses compensating writes',
        );
        return this.persistWithCompensation(input, sponsor, preferredSide);
      }
      if (!result) {
        throw new AppException('CONFLICT', 'The network enrolment was not committed', HttpStatus.CONFLICT);
      }
      return result;
    } finally {
      await session.endSession();
    }
  }

  private async persist(
    input: NetworkEnrolmentInput,
    sponsor: MemberDocument | null,
    preferredSide: PlacementSide,
    session?: ClientSession,
  ): Promise<NetworkEnrolmentResult> {
    const member = await this.members.createMember(
      {
        firstName: input.firstName,
        lastName: input.lastName,
        email: input.email,
        phoneNumber: input.phoneNumber,
        passwordHash: input.passwordHash,
      },
      session,
    );

    let sponsorLink: SponsorLinkDocument | null = null;
    let placement: BinaryPlacementDocument | null = null;

    if (sponsor) {
      sponsorLink = await this.sponsors.assignSponsor({ member, sponsor, session });
      placement = await this.placements.placeMember({ member, sponsor, preferredSide, session });
    }

    return { member, sponsor, sponsorLink, placement, placementMethod: placement?.method ?? null };
  }

  private async persistWithCompensation(
    input: NetworkEnrolmentInput,
    sponsor: MemberDocument | null,
    preferredSide: PlacementSide,
  ): Promise<NetworkEnrolmentResult> {
    const member = await this.members.createMember({
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email,
      phoneNumber: input.phoneNumber,
      passwordHash: input.passwordHash,
    });

    try {
      let sponsorLink: SponsorLinkDocument | null = null;
      let placement: BinaryPlacementDocument | null = null;

      if (sponsor) {
        sponsorLink = await this.sponsors.assignSponsor({ member, sponsor });
        placement = await this.placements.placeMemberWithRetry({ member, sponsor, preferredSide });
      }

      return { member, sponsor, sponsorLink, placement, placementMethod: placement?.method ?? null };
    } catch (error) {
      await this.compensate(member);
      throw error;
    }
  }

  /** Best-effort rollback used only when transactions are unavailable. */
  private async compensate(member: MemberDocument): Promise<void> {
    const memberId = String(member._id);
    try {
      await this.placements.deleteActivePlacementsForMember(memberId);
      await this.sponsors.deleteActiveLinkForMember(memberId);
      await this.members.deleteNewlyCreatedMember(memberId);
      this.audit.record({
        action: 'network.enrolment.compensated',
        outcome: 'failure',
        actorMemberId: member.memberId,
        metadata: { reason: 'relationship_write_failed' },
      });
    } catch (error) {
      this.logger.error(
        `Compensating cleanup failed for member ${member.memberId}: ${(error as Error).message}`,
      );
    }
  }

  /** Audit events are emitted only after the relationships are committed. */
  private recordSuccess(result: NetworkEnrolmentResult): void {
    const { member, sponsorLink, placement } = result;
    if (sponsorLink) {
      this.audit.record({
        action: 'network.sponsor.assigned',
        outcome: 'success',
        actorMemberId: member.memberId,
        targetMemberId: sponsorLink.sponsorPublicId,
        metadata: { generation: sponsorLink.depth },
      });
    }
    if (placement) {
      this.audit.record({
        action: 'network.placement.assigned',
        outcome: 'success',
        actorMemberId: member.memberId,
        metadata: {
          parentMemberId: placement.parentPublicId,
          side: placement.side,
          method: placement.method,
          depth: placement.depth,
        },
      });
    }
  }
}