import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import { paged, toPolicyDto } from './accounting.mapper';
import type { CreatePolicyDto, ListPoliciesQueryDto } from './dto/accounting.dto';
import type {
  DistributionPolicyDto,
  DistributionPolicyListResponseDto,
} from './dto/accounting-response.dto';
import {
  canTransitionPolicyStatus,
  DistributionPolicyStatus,
  SUPPORTED_ALLOCATION_METHODS,
} from './enums/distribution.enum';
import type { InvestmentProjectDocument } from './schemas/investment-project.schema';
import { DistributionPolicy, DistributionPolicyDocument } from './schemas/distribution-policy.schema';
import { BPS_DENOMINATOR } from './util/accounting-math.util';
import { generatePolicyVersionReference } from './util/accounting-reference.util';

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000;

/**
 * Versioned distribution policies (Phase 8). Every policy is created as DRAFT
 * with explicit configuration; no default financial terms exist. Policies are
 * immutable after creation (changes require a new version) and activation is
 * refused until the allocation method and all parameters are valid.
 */
@Injectable()
export class PoliciesService {
  constructor(
    @InjectModel(DistributionPolicy.name)
    private readonly policyModel: Model<DistributionPolicyDocument>,
    private readonly audit: AuditService,
  ) {}

  async createDraft(actor: AuthenticatedMember, dto: CreatePolicyDto): Promise<DistributionPolicyDto> {
    const effectiveDate = new Date(dto.effectiveDate);
    if (Number.isNaN(effectiveDate.getTime())) {
      throw new AppException('INVALID_EFFECTIVE_DATE', 'effectiveDate must be a valid date', HttpStatus.BAD_REQUEST);
    }
    const doc = await this.policyModel.create({
      version: generatePolicyVersionReference(),
      description: dto.description?.trim() ?? null,
      currency: dto.currency.trim().toUpperCase(),
      eligibleProjectCategories: dto.eligibleProjectCategories ?? [],
      eligibleProjects: (dto.eligibleProjects ?? []).map((ref) => ref.trim().toUpperCase()),
      eligiblePackages: (dto.eligiblePackages ?? []).map((pkg) => pkg.trim().toUpperCase()),
      allocationMethod: dto.allocationMethod,
      minHoldingDays: dto.minHoldingDays ?? null,
      reserveBps: dto.reserveBps,
      deductionBps: dto.deductionBps,
      capMinor: dto.capMinor ?? null,
      walletCreditTiming: dto.walletCreditTiming,
      effectiveDate,
      status: DistributionPolicyStatus.Draft,
      createdBy: actor.memberId,
    });
    this.audit.record({
      action: 'distribution.policy.created',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: {
        policyVersion: doc.version,
        currency: doc.currency,
        allocationMethod: doc.allocationMethod,
      },
    });
    return toPolicyDto(doc, true);
  }

  async list(query: ListPoliciesQueryDto): Promise<DistributionPolicyListResponseDto> {
    const filter: Record<string, unknown> = {};
    if (query.status) filter.status = query.status;
    if (query.currency?.trim()) filter.currency = query.currency.trim().toUpperCase();
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [items, total] = await Promise.all([
      this.policyModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).exec(),
      this.policyModel.countDocuments(filter).exec(),
    ]);
    return paged(items.map((item) => toPolicyDto(item, true)), total, page, limit);
  }

  async get(version: string): Promise<DistributionPolicyDto> {
    return toPolicyDto(await this.requirePolicy(version), true);
  }

  async approve(actor: AuthenticatedMember, version: string): Promise<DistributionPolicyDto> {
    const policy = await this.requirePolicy(version);
    if (policy.status === DistributionPolicyStatus.Approved) {
      return toPolicyDto(policy, true);
    }
    if (!canTransitionPolicyStatus(policy.status, DistributionPolicyStatus.Approved)) {
      throw new AppException(
        'POLICY_STATUS_TRANSITION_INVALID',
        `Policy cannot transition from ${policy.status} to APPROVED`,
        HttpStatus.CONFLICT,
      );
    }
    this.assertValidForUse(policy);
    const updated = await this.policyModel
      .findOneAndUpdate(
        { _id: policy._id, status: DistributionPolicyStatus.Draft },
        {
          $set: {
            status: DistributionPolicyStatus.Approved,
            approvedBy: actor.memberId,
            approvedAt: new Date(),
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new AppException('POLICY_STATUS_CONFLICT', 'Policy status changed concurrently', HttpStatus.CONFLICT);
    }
    this.audit.record({
      action: 'distribution.policy.approved',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: { policyVersion: updated.version },
    });
    return toPolicyDto(updated, true);
  }

  async activate(actor: AuthenticatedMember, version: string): Promise<DistributionPolicyDto> {
    const policy = await this.requirePolicy(version);
    if (policy.status === DistributionPolicyStatus.Active) {
      return toPolicyDto(policy, true);
    }
    if (!canTransitionPolicyStatus(policy.status, DistributionPolicyStatus.Active)) {
      throw new AppException(
        'POLICY_STATUS_TRANSITION_INVALID',
        `Policy cannot transition from ${policy.status} to ACTIVE; it must be APPROVED first`,
        HttpStatus.CONFLICT,
      );
    }
    this.assertValidForUse(policy);
    try {
      const updated = await this.policyModel
        .findOneAndUpdate(
          { _id: policy._id, status: DistributionPolicyStatus.Approved },
          {
            $set: {
              status: DistributionPolicyStatus.Active,
              activatedBy: actor.memberId,
              activatedAt: new Date(),
            },
          },
          { new: true },
        )
        .exec();
      if (!updated) {
        throw new AppException('POLICY_STATUS_CONFLICT', 'Policy status changed concurrently', HttpStatus.CONFLICT);
      }
      this.audit.record({
        action: 'distribution.policy.activated',
        outcome: 'success',
        actorMemberId: actor.memberId,
        actorRole: actor.role,
        metadata: { policyVersion: updated.version, currency: updated.currency },
      });
      return toPolicyDto(updated, true);
    } catch (error) {
      if (error instanceof AppException) throw error;
      if (isDuplicateKeyError(error)) {
        throw new AppException(
          'POLICY_ALREADY_ACTIVE',
          `An active distribution policy already exists for ${policy.currency}`,
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  async deactivate(actor: AuthenticatedMember, version: string): Promise<DistributionPolicyDto> {
    const policy = await this.requirePolicy(version);
    if (policy.status === DistributionPolicyStatus.Inactive) {
      return toPolicyDto(policy, true);
    }
    if (!canTransitionPolicyStatus(policy.status, DistributionPolicyStatus.Inactive)) {
      throw new AppException(
        'POLICY_STATUS_TRANSITION_INVALID',
        `Policy cannot transition from ${policy.status} to INACTIVE`,
        HttpStatus.CONFLICT,
      );
    }
    const updated = await this.policyModel
      .findOneAndUpdate(
        { _id: policy._id, status: policy.status },
        {
          $set: {
            status: DistributionPolicyStatus.Inactive,
            deactivatedBy: actor.memberId,
            deactivatedAt: new Date(),
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new AppException('POLICY_STATUS_CONFLICT', 'Policy status changed concurrently', HttpStatus.CONFLICT);
    }
    this.audit.record({
      action: 'distribution.policy.deactivated',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: { policyVersion: updated.version },
    });
    return toPolicyDto(updated, true);
  }

  /** Validation gate for approval/activation: no invented defaults exist. */
  assertValidForUse(policy: DistributionPolicyDocument): void {
    if (!SUPPORTED_ALLOCATION_METHODS.includes(policy.allocationMethod)) {
      throw new AppException(
        'POLICY_METHOD_NOT_SUPPORTED',
        `Allocation method ${policy.allocationMethod} is not implemented; the policy cannot be activated`,
        HttpStatus.CONFLICT,
      );
    }
    if (
      (policy.eligibleProjects ?? []).length === 0 &&
      (policy.eligibleProjectCategories ?? []).length === 0
    ) {
      throw new AppException(
        'POLICY_SCOPE_REQUIRED',
        'A policy must explicitly target at least one project or project category',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (
      !Number.isInteger(policy.reserveBps) ||
      !Number.isInteger(policy.deductionBps) ||
      policy.reserveBps < 0 ||
      policy.deductionBps < 0 ||
      policy.reserveBps + policy.deductionBps > BPS_DENOMINATOR
    ) {
      throw new AppException(
        'POLICY_TERMS_INVALID',
        'Reserve and deduction basis points must be integers between 0 and 10000 in total',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (policy.capMinor !== null && (!Number.isInteger(policy.capMinor) || policy.capMinor <= 0)) {
      throw new AppException('POLICY_CAP_INVALID', 'capMinor must be a positive integer when set', HttpStatus.BAD_REQUEST);
    }
    if (Number.isNaN(policy.effectiveDate?.getTime?.())) {
      throw new AppException('POLICY_EFFECTIVE_DATE_INVALID', 'effectiveDate must be a valid date', HttpStatus.BAD_REQUEST);
    }
  }

  /** True when the policy scope covers the project (currency, project/category). */
  isApplicableToProject(
    policy: DistributionPolicyDocument,
    project: InvestmentProjectDocument,
    periodEndDate?: Date,
  ): boolean {
    if (policy.currency !== project.currency) return false;
    if (periodEndDate && policy.effectiveDate.getTime() > periodEndDate.getTime()) return false;
    if ((policy.eligibleProjects ?? []).length > 0) {
      return policy.eligibleProjects.includes(project.reference);
    }
    return (policy.eligibleProjectCategories ?? []).includes(project.category);
  }

  /** Resolves the single ACTIVE policy for a currency, if it applies to the project. */
  async findApplicableActivePolicy(
    project: InvestmentProjectDocument,
    periodEndDate?: Date,
  ): Promise<DistributionPolicyDocument | null> {
    const policy = await this.policyModel
      .findOne({ currency: project.currency, status: DistributionPolicyStatus.Active })
      .exec();
    if (!policy) return null;
    return this.isApplicableToProject(policy, project, periodEndDate) ? policy : null;
  }

  async requirePolicy(version: string): Promise<DistributionPolicyDocument> {
    const policy = await this.policyModel
      .findOne({ version: version.trim().toUpperCase() })
      .exec();
    if (!policy) {
      throw new AppException('POLICY_NOT_FOUND', 'Distribution policy version not found', HttpStatus.NOT_FOUND);
    }
    return policy;
  }
}