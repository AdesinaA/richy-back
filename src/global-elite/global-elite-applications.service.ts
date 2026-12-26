import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import type {
  AdminUpdateGlobalEliteApplicationDto,
  CreateGlobalEliteApplicationDto,
  ListGlobalEliteApplicationsQueryDto,
  ReviewGlobalEliteApplicationDto,
  UpdateGlobalEliteApplicationDto,
} from './dto/global-elite.dto';
import type {
  GlobalEliteApplicationDto,
  GlobalEliteApplicationListResponseDto,
} from './dto/global-elite-response.dto';
import {
  canTransitionGlobalEliteApplicationStatus,
  GLOBAL_ELITE_CURRENCY,
  GLOBAL_ELITE_MAX_INVESTMENT_MINOR,
  GLOBAL_ELITE_MIN_INVESTMENT_MINOR,
  GlobalEliteApplicationStatus,
  GlobalEliteProjectStatus,
} from './enums/global-elite.enum';
import {
  paged,
  toGlobalEliteApplicationDto,
} from './global-elite.mapper';
import { GlobalEliteProjectsService } from './global-elite-projects.service';
import {
  GlobalEliteApplication,
  GlobalEliteApplicationDocument,
} from './schemas/global-elite-application.schema';
import { generateGlobalEliteApplicationReference } from './util/global-elite-reference.util';

/** Projects whose lifecycle permits members to submit new applications. */
const APPLICATION_OPEN_PROJECT_STATUSES: GlobalEliteProjectStatus[] = [
  GlobalEliteProjectStatus.OpenForApplications,
];

/**
 * Global Elite investor applications (Phase 9). The amount range is an
 * application validation boundary only: approval records an administrative
 * decision and never creates a contribution, ownership unit, wallet entry or
 * distribution.
 */
@Injectable()
export class GlobalEliteApplicationsService {
  constructor(
    @InjectModel(GlobalEliteApplication.name)
    private readonly applicationModel: Model<GlobalEliteApplicationDocument>,
    private readonly projects: GlobalEliteProjectsService,
    private readonly audit: AuditService,
  ) {}

  async createDraft(
    member: AuthenticatedMember,
    dto: CreateGlobalEliteApplicationDto,
  ): Promise<GlobalEliteApplicationDto> {
    const project = await this.requireApplicationProject(dto.projectReference);
    const amountMinor = this.validateAmount(dto.amountMajor, dto.currency);
    const now = new Date();
    const doc = await this.applicationModel.create({
      reference: generateGlobalEliteApplicationReference(),
      memberId: member.memberId,
      projectReference: project.reference,
      requestedAmountMinor: amountMinor,
      currency: GLOBAL_ELITE_CURRENCY,
      status: GlobalEliteApplicationStatus.Draft,
      memberNotes: dto.memberNotes?.trim() || null,
      statusHistory: [
        { from: null, to: GlobalEliteApplicationStatus.Draft, at: now, by: member.memberId, reason: null },
      ],
    });
    this.audit.record({
      action: 'global_elite.application.created',
      outcome: 'success',
      actorMemberId: member.memberId,
      actorRole: member.role,
      targetMemberId: member.memberId,
      metadata: {
        applicationReference: doc.reference,
        projectReference: doc.projectReference,
        status: doc.status,
      },
    });
    return toGlobalEliteApplicationDto(doc, false);
  }

  async submitOwn(member: AuthenticatedMember, reference: string): Promise<GlobalEliteApplicationDto> {
    const application = await this.requireOwn(member, reference);
    const project = await this.requireApplicationProject(application.projectReference);
    if (project.status !== GlobalEliteProjectStatus.OpenForApplications) {
      throw new AppException(
        'GLOBAL_ELITE_PROJECT_NOT_ACCEPTING_APPLICATIONS',
        'This project is not currently open for applications',
        HttpStatus.CONFLICT,
      );
    }
    return this.transitionOwn(member, application, GlobalEliteApplicationStatus.Submitted);
  }

  async updateOwn(
    member: AuthenticatedMember,
    reference: string,
    dto: UpdateGlobalEliteApplicationDto,
  ): Promise<GlobalEliteApplicationDto> {
    const application = await this.requireOwn(member, reference);
    if (application.status !== GlobalEliteApplicationStatus.Draft) {
      throw new AppException(
        'GLOBAL_ELITE_APPLICATION_NOT_EDITABLE',
        'Only DRAFT applications can be edited',
        HttpStatus.CONFLICT,
      );
    }
    const updates: Record<string, unknown> = {};
    if (dto.amountMajor !== undefined) {
      updates.requestedAmountMinor = this.validateAmount(dto.amountMajor, application.currency);
    }
    if (dto.memberNotes !== undefined) updates.memberNotes = dto.memberNotes.trim() || null;
    if (Object.keys(updates).length === 0) {
      throw new AppException(
        'GLOBAL_ELITE_APPLICATION_UPDATE_EMPTY',
        'No permitted application fields were supplied',
        HttpStatus.BAD_REQUEST,
      );
    }
    const updated = await this.applicationModel
      .findOneAndUpdate(
        { _id: application._id, memberId: member.memberId, status: GlobalEliteApplicationStatus.Draft },
        { $set: updates },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new AppException(
        'GLOBAL_ELITE_APPLICATION_CONFLICT',
        'Application changed concurrently',
        HttpStatus.CONFLICT,
      );
    }
    this.audit.record({
      action: 'global_elite.application.updated',
      outcome: 'success',
      actorMemberId: member.memberId,
      actorRole: member.role,
      targetMemberId: member.memberId,
      metadata: { applicationReference: updated.reference, fields: Object.keys(updates).join(',') },
    });
    return toGlobalEliteApplicationDto(updated, false);
  }

  async withdrawOwn(member: AuthenticatedMember, reference: string): Promise<GlobalEliteApplicationDto> {
    const application = await this.requireOwn(member, reference);
    return this.transitionOwn(member, application, GlobalEliteApplicationStatus.Withdrawn);
  }

  async listOwn(
    member: AuthenticatedMember,
    query: ListGlobalEliteApplicationsQueryDto,
  ): Promise<GlobalEliteApplicationListResponseDto> {
    const filter: Record<string, unknown> = { memberId: member.memberId };
    if (query.status) filter.status = query.status;
    if (query.project?.trim()) filter.projectReference = query.project.trim().toUpperCase();
    return this.query(filter, query.page ?? 1, query.limit ?? 20, false);
  }

  async getOwn(member: AuthenticatedMember, reference: string): Promise<GlobalEliteApplicationDto> {
    return toGlobalEliteApplicationDto(await this.requireOwn(member, reference), false);
  }

  async adminList(
    query: ListGlobalEliteApplicationsQueryDto,
  ): Promise<GlobalEliteApplicationListResponseDto> {
    const filter: Record<string, unknown> = {};
    if (query.status) filter.status = query.status;
    if (query.project?.trim()) filter.projectReference = query.project.trim().toUpperCase();
    if (query.member?.trim()) filter.memberId = query.member.trim();
    return this.query(filter, query.page ?? 1, query.limit ?? 20, true);
  }

  async adminGet(reference: string): Promise<GlobalEliteApplicationDto> {
    return toGlobalEliteApplicationDto(await this.requireApplication(reference), true);
  }

  async adminUpdateReview(
    actor: AuthenticatedMember,
    reference: string,
    dto: AdminUpdateGlobalEliteApplicationDto,
  ): Promise<GlobalEliteApplicationDto> {
    const application = await this.requireApplication(reference);
    if (dto.reviewNotes === undefined) {
      throw new AppException(
        'GLOBAL_ELITE_APPLICATION_UPDATE_EMPTY',
        'No permitted application fields were supplied',
        HttpStatus.BAD_REQUEST,
      );
    }
    const updated = await this.applicationModel
      .findByIdAndUpdate(
        application._id,
        { $set: { reviewNotes: dto.reviewNotes.trim() || null } },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new AppException(
        'GLOBAL_ELITE_APPLICATION_NOT_FOUND',
        'Global Elite application not found',
        HttpStatus.NOT_FOUND,
      );
    }
    this.audit.record({
      action: 'global_elite.application.review_notes.updated',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      targetMemberId: updated.memberId,
      metadata: { applicationReference: updated.reference },
    });
    return toGlobalEliteApplicationDto(updated, true);
  }

  async startReview(
    actor: AuthenticatedMember,
    reference: string,
  ): Promise<GlobalEliteApplicationDto> {
    const application = await this.requireApplication(reference);
    return this.adminTransition(actor, application, GlobalEliteApplicationStatus.UnderReview);
  }

  async review(
    actor: AuthenticatedMember,
    reference: string,
    dto: ReviewGlobalEliteApplicationDto,
  ): Promise<GlobalEliteApplicationDto> {
    const target =
      dto.decision === GlobalEliteApplicationStatus.Approved
        ? GlobalEliteApplicationStatus.Approved
        : dto.decision === GlobalEliteApplicationStatus.Rejected
          ? GlobalEliteApplicationStatus.Rejected
          : null;
    if (!target) {
      throw new AppException(
        'GLOBAL_ELITE_APPLICATION_DECISION_INVALID',
        'decision must be APPROVED or REJECTED',
        HttpStatus.BAD_REQUEST,
      );
    }
    const rejectionReason = dto.rejectionReason?.trim() || null;
    if (target === GlobalEliteApplicationStatus.Rejected && !rejectionReason) {
      throw new AppException(
        'GLOBAL_ELITE_REJECTION_REASON_REQUIRED',
        'A rejection reason is required',
        HttpStatus.BAD_REQUEST,
      );
    }
    const application = await this.requireApplication(reference);
    return this.adminTransition(actor, application, target, {
      reviewNotes: dto.reviewNotes?.trim() || (application.reviewNotes ?? null),
      rejectionReason: target === GlobalEliteApplicationStatus.Rejected ? rejectionReason : null,
    });
  }

  private async transitionOwn(
    member: AuthenticatedMember,
    application: GlobalEliteApplicationDocument,
    target: GlobalEliteApplicationStatus,
  ): Promise<GlobalEliteApplicationDto> {
    if (application.status === target) {
      return toGlobalEliteApplicationDto(application, false);
    }
    if (!canTransitionGlobalEliteApplicationStatus(application.status, target)) {
      throw new AppException(
        'GLOBAL_ELITE_APPLICATION_STATUS_TRANSITION_INVALID',
        `Application cannot transition from ${application.status} to ${target}`,
        HttpStatus.CONFLICT,
      );
    }
    const now = new Date();
    const set: Record<string, unknown> = { status: target };
    if (target === GlobalEliteApplicationStatus.Submitted) set.submittedAt = now;
    if (target === GlobalEliteApplicationStatus.Withdrawn) set.withdrawnAt = now;
    const updated = await this.applicationModel
      .findOneAndUpdate(
        { _id: application._id, memberId: member.memberId, status: application.status },
        {
          $set: set,
          $push: {
            statusHistory: {
              from: application.status,
              to: target,
              at: now,
              by: member.memberId,
              reason: null,
            },
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new AppException(
        'GLOBAL_ELITE_APPLICATION_CONFLICT',
        'Application changed concurrently',
        HttpStatus.CONFLICT,
      );
    }
    this.audit.record({
      action: 'global_elite.application.status.changed',
      outcome: 'success',
      actorMemberId: member.memberId,
      actorRole: member.role,
      targetMemberId: member.memberId,
      metadata: { applicationReference: updated.reference, from: application.status, to: target },
    });
	await this.audit.recordFinancial({
	module: 'global_elite',
	entityType: 'GLOBAL_ELITE_APPLICATION',
	entityReference: updated.reference,
	eventType: 'global_elite.application.status.changed',
	outcome: 'success',
	actorMemberId: member.memberId,
	actorRole: member.role,
	previousState: { status: application.status },
	newState: { status: target },
	relatedReferences: [updated.memberId, updated.projectReference],
	metadata: { requestedAmountMinor: updated.requestedAmountMinor, currency: updated.currency },
	});
    return toGlobalEliteApplicationDto(updated, false);
  }

  private async adminTransition(
    actor: AuthenticatedMember,
    application: GlobalEliteApplicationDocument,
    target: GlobalEliteApplicationStatus,
    extra: { reviewNotes?: string | null; rejectionReason?: string | null } = {},
  ): Promise<GlobalEliteApplicationDto> {
    if (application.status === target) {
      return toGlobalEliteApplicationDto(application, true);
    }
    if (!canTransitionGlobalEliteApplicationStatus(application.status, target)) {
      throw new AppException(
        'GLOBAL_ELITE_APPLICATION_STATUS_TRANSITION_INVALID',
        `Application cannot transition from ${application.status} to ${target}`,
        HttpStatus.CONFLICT,
      );
    }
    const now = new Date();
    const set: Record<string, unknown> = { status: target };
    if (target === GlobalEliteApplicationStatus.UnderReview) {
      set.reviewedBy = actor.memberId;
      set.reviewedAt = now;
    }
    if (target === GlobalEliteApplicationStatus.Approved) {
      set.approvedAt = now;
      set.reviewedBy = actor.memberId;
      set.reviewedAt = now;
      set.rejectionReason = null;
    }
    if (target === GlobalEliteApplicationStatus.Rejected) {
      set.rejectedAt = now;
      set.reviewedBy = actor.memberId;
      set.reviewedAt = now;
    }
    if (extra.reviewNotes !== undefined) set.reviewNotes = extra.reviewNotes;
    if (extra.rejectionReason !== undefined) set.rejectionReason = extra.rejectionReason;
    const updated = await this.applicationModel
      .findOneAndUpdate(
        { _id: application._id, status: application.status },
        {
          $set: set,
          $push: {
            statusHistory: {
              from: application.status,
              to: target,
              at: now,
              by: actor.memberId,
              reason: extra.rejectionReason ?? null,
            },
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new AppException(
        'GLOBAL_ELITE_APPLICATION_CONFLICT',
        'Application changed concurrently',
        HttpStatus.CONFLICT,
      );
    }
    this.audit.record({
      action: 'global_elite.application.status.changed',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      targetMemberId: updated.memberId,
      metadata: {
        applicationReference: updated.reference,
        from: application.status,
        to: target,
        rejectionReason: extra.rejectionReason ?? null,
      },
    });
	await this.audit.recordFinancial({
	module: 'global_elite',
	entityType: 'GLOBAL_ELITE_APPLICATION',
	entityReference: updated.reference,
	eventType: 'global_elite.application.status.changed',
	outcome: 'success',
	actorMemberId: actor.memberId,
	actorRole: actor.role,
	previousState: { status: application.status },
	newState: { status: target },
	reason: extra.rejectionReason ?? extra.reviewNotes ?? null,
	relatedReferences: [updated.memberId, updated.projectReference],
	metadata: { requestedAmountMinor: updated.requestedAmountMinor, currency: updated.currency },
	});
    return toGlobalEliteApplicationDto(updated, true);
  }

  private validateAmount(amountMajor: number, currency: string): number {
    if (currency.trim().toUpperCase() !== GLOBAL_ELITE_CURRENCY) {
      throw new AppException(
        'GLOBAL_ELITE_CURRENCY_UNSUPPORTED',
        `Only ${GLOBAL_ELITE_CURRENCY} applications are currently accepted`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!Number.isInteger(amountMajor)) {
      throw new AppException(
        'GLOBAL_ELITE_AMOUNT_INVALID',
        'Requested amount must be a whole dollar amount',
        HttpStatus.BAD_REQUEST,
      );
    }
    const amountMinor = amountMajor * 100;
    if (
      !Number.isSafeInteger(amountMinor) ||
      amountMinor < GLOBAL_ELITE_MIN_INVESTMENT_MINOR ||
      amountMinor > GLOBAL_ELITE_MAX_INVESTMENT_MINOR
    ) {
      throw new AppException(
        'GLOBAL_ELITE_AMOUNT_OUT_OF_RANGE',
        `Requested amount must be between $${GLOBAL_ELITE_MIN_INVESTMENT_MINOR / 100} and $${GLOBAL_ELITE_MAX_INVESTMENT_MINOR / 100} USD`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return amountMinor;
  }

  /** Members may only apply to published projects that are open for applications. */
  private async requireApplicationProject(reference: string) {
    const project = await this.projects.findByReference(reference);
    if (!project || !project.published) {
      throw new AppException(
        'GLOBAL_ELITE_PROJECT_NOT_FOUND',
        'Global Elite project not found',
        HttpStatus.NOT_FOUND,
      );
    }
    if (!APPLICATION_OPEN_PROJECT_STATUSES.includes(project.status)) {
      throw new AppException(
        'GLOBAL_ELITE_PROJECT_NOT_ACCEPTING_APPLICATIONS',
        'This project is not currently open for applications',
        HttpStatus.CONFLICT,
      );
    }
    return project;
  }

  private async requireOwn(
    member: AuthenticatedMember,
    reference: string,
  ): Promise<GlobalEliteApplicationDocument> {
    const doc = await this.applicationModel
      .findOne({ reference: reference.trim().toUpperCase() })
      .exec();
    if (!doc || doc.memberId !== member.memberId) {
      throw new AppException(
        'GLOBAL_ELITE_APPLICATION_NOT_FOUND',
        'Global Elite application not found',
        HttpStatus.NOT_FOUND,
      );
    }
    return doc;
  }

  async requireApplication(reference: string): Promise<GlobalEliteApplicationDocument> {
    const doc = await this.applicationModel
      .findOne({ reference: reference.trim().toUpperCase() })
      .exec();
    if (!doc) {
      throw new AppException(
        'GLOBAL_ELITE_APPLICATION_NOT_FOUND',
        'Global Elite application not found',
        HttpStatus.NOT_FOUND,
      );
    }
    return doc;
  }

  private async query(
    filter: Record<string, unknown>,
    page: number,
    limit: number,
    includeReview: boolean,
  ): Promise<GlobalEliteApplicationListResponseDto> {
    const [docs, total] = await Promise.all([
      this.applicationModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.applicationModel.countDocuments(filter).exec(),
    ]);
    return paged(
      docs.map((doc) => toGlobalEliteApplicationDto(doc, includeReview)),
      total,
      page,
      limit,
    );
  }
}