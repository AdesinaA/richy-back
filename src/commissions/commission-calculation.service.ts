import { HttpStatus, Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import type { AccountStatus } from '../common/enums/account-status.enum';
import { AppException } from '../common/exceptions/app.exception';
import { MembersService } from '../members/members.service';
import { MembershipPaymentStatus } from '../payments/enums/membership-payment-status.enum';
import {
  ELIGIBLE_REFERRER_STATUSES,
  SponsorGenealogyService,
} from '../network/services/sponsor-genealogy.service';
import { CommissionSkipReason } from './enums/commission-status.enum';
import type { CommissionRuleDocument } from './schemas/commission-rule.schema';
import {
  aggregateCapMinor,
  applyAggregateCap,
  applyRateBps,
  resolveRateBps,
} from './util/commission-calculation.util';

export interface CommissionCalculationInput {
  /** Internal id of the investing member (the root of the sponsor chain). */
  investorRef: Types.ObjectId;
  /** Original qualifying investment amount in integer minor units. */
  amountMinor: number;
  currency: string;
  rule: CommissionRuleDocument;
  session?: ClientSession;
}

export interface CalculatedCommissionEntry {
  generation: number;
  beneficiaryMemberId: string;
  beneficiaryRef: Types.ObjectId;
  rateBps: number;
  commissionAmountMinor: number;
}

export interface SkippedGeneration {
  generation: number;
  reason: CommissionSkipReason;
  sponsorMemberId: string | null;
}

export interface CommissionCalculationResult {
  originalAmountMinor: number;
  currency: string;
  commissionRuleVersion: string;
  maxAggregateBps: number;
  aggregateCapMinor: number;
  aggregateCommissionMinor: number;
  remainingCapMinor: number;
  generationsTraversed: number;
  entries: CalculatedCommissionEntry[];
  skipped: SkippedGeneration[];
}

/**
 * Dedicated commission calculation service (Phase 6). Controllers never
 * calculate commissions: the amount, currency and rule come from persisted
 * records, the sponsor chain is resolved from the sponsor genealogy (never the
 * binary placement), and every generation is calculated independently from the
 * ORIGINAL investment amount with integer minor-unit arithmetic.
 *
 * Traversal rules:
 * - generation 1 is the investor's direct sponsor; generation N is the (N-1)th
 *   sponsor's sponsor;
 * - a generation is never compressed: a skipped/ineligible ancestor keeps its
 *   generation number and the chain continues upward;
 * - a missing sponsor link ends the chain (no beneficiary is fabricated);
 * - a repeated member in the chain is treated as cyclic genealogy and stops the
 *   traversal, so corrupted data can never loop forever.
 */
@Injectable()
export class CommissionCalculationService {
  constructor(
    private readonly genealogy: SponsorGenealogyService,
    private readonly members: MembersService,
  ) {}

  async calculate(input: CommissionCalculationInput): Promise<CommissionCalculationResult> {
    const { amountMinor, currency, rule, session } = input;
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
      throw new AppException(
        'INVALID_INVESTMENT_AMOUNT',
        'The investment amount must be a positive integer number of minor units',
        HttpStatus.CONFLICT,
      );
    }

    const capMinor = aggregateCapMinor(amountMinor, rule.maxAggregateBps);
    const entries: CalculatedCommissionEntry[] = [];
    const skipped: SkippedGeneration[] = [];
    const visited = new Set<string>([String(input.investorRef)]);
    const processedGenerations = new Set<number>();
    let generated = 0;
    let generationsTraversed = 0;
    let currentRef: string | null = String(input.investorRef);

    for (let generation = 1; generation <= rule.maxGeneration; generation += 1) {
      if (currentRef === null) {
        skipped.push({ generation, reason: CommissionSkipReason.NoSponsor, sponsorMemberId: null });
        continue;
      }
      const link = await this.genealogy.getActiveLink(currentRef, session);
      const sponsorRef = link ? String(link.sponsorRef) : null;

      if (!sponsorRef || !Types.ObjectId.isValid(sponsorRef)) {
        // No further ancestor: generations above this one have no sponsor either.
        skipped.push({ generation, reason: CommissionSkipReason.NoSponsor, sponsorMemberId: null });
        currentRef = null;
        continue;
      }

      if (visited.has(sponsorRef)) {
        skipped.push({
          generation,
          reason: CommissionSkipReason.CyclicGenealogy,
          sponsorMemberId: link?.sponsorPublicId ?? null,
        });
        currentRef = null;
        continue;
      }
      visited.add(sponsorRef);
      generationsTraversed += 1;

      if (processedGenerations.has(generation)) {
        skipped.push({
          generation,
          reason: CommissionSkipReason.DuplicateGeneration,
          sponsorMemberId: link?.sponsorPublicId ?? null,
        });
        currentRef = sponsorRef;
        continue;
      }
      processedGenerations.add(generation);

      const sponsor = await this.members.findById(sponsorRef, session);
      if (!sponsor) {
        skipped.push({
          generation,
          reason: CommissionSkipReason.SponsorIneligible,
          sponsorMemberId: link?.sponsorPublicId ?? null,
        });
        currentRef = sponsorRef;
        continue;
      }
      if (!this.isCommissionEligible(sponsor.status, sponsor.membershipPaymentStatus)) {
        skipped.push({
          generation,
          reason: CommissionSkipReason.SponsorIneligible,
          sponsorMemberId: sponsor.memberId,
        });
        currentRef = sponsorRef;
        continue;
      }

      const rateBps = resolveRateBps(generation, rule.rates ?? [], rule.maxGeneration);
      if (rateBps === null) {
        skipped.push({
          generation,
          reason: CommissionSkipReason.RateNotConfigured,
          sponsorMemberId: sponsor.memberId,
        });
        currentRef = sponsorRef;
        continue;
      }

      const raw = applyRateBps(amountMinor, rateBps);
      if (raw <= 0) {
        skipped.push({
          generation,
          reason: CommissionSkipReason.RoundingZero,
          sponsorMemberId: sponsor.memberId,
        });
        currentRef = sponsorRef;
        continue;
      }

      const { commissionMinor, capped } = applyAggregateCap(raw, generated, capMinor);
      if (commissionMinor <= 0) {
        skipped.push({
          generation,
          reason: CommissionSkipReason.AggregateCapReached,
          sponsorMemberId: sponsor.memberId,
        });
        currentRef = sponsorRef;
        continue;
      }
      if (capped) {
        skipped.push({
          generation,
          reason: CommissionSkipReason.AggregateCapReached,
          sponsorMemberId: sponsor.memberId,
        });
      }

      generated += commissionMinor;
      entries.push({
        generation,
        beneficiaryMemberId: sponsor.memberId,
        beneficiaryRef: sponsor._id,
        rateBps,
        commissionAmountMinor: commissionMinor,
      });
      currentRef = sponsorRef;
    }

    return {
      originalAmountMinor: amountMinor,
      currency: currency.trim().toUpperCase(),
      commissionRuleVersion: rule.versionId,
      maxAggregateBps: rule.maxAggregateBps,
      aggregateCapMinor: capMinor,
      aggregateCommissionMinor: generated,
      remainingCapMinor: Math.max(0, capMinor - generated),
      generationsTraversed,
      entries,
      skipped,
    };
  }

  /**
   * Existing account and membership eligibility rules: a beneficiary must hold
   * an ACTIVE or PENDING_VERIFICATION account (not suspended/deactivated) and a
   * PAID membership registration fee.
   */
  isCommissionEligible(status: AccountStatus, membershipPaymentStatus: MembershipPaymentStatus): boolean {
    return (
      ELIGIBLE_REFERRER_STATUSES.includes(status) &&
      membershipPaymentStatus === MembershipPaymentStatus.Paid
    );
  }
}