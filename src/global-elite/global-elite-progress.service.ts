import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import type {
  GlobalEliteMilestoneDto,
  CreateGlobalEliteProgressReportDto,
  ListGlobalEliteProgressReportsQueryDto,
  UpdateGlobalEliteProgressReportDto,
  WithdrawGlobalEliteProgressReportDto,
} from './dto/global-elite.dto';
import type {
  GlobalEliteProgressReportDto,
  GlobalEliteProgressReportListResponseDto,
} from './dto/global-elite-response.dto';
import { GlobalEliteProgressReportStatus } from './enums/global-elite.enum';
import { paged, toGlobalEliteProgressReportDto } from './global-elite.mapper';
import { GlobalEliteProjectsService } from './global-elite-projects.service';
import {
  GlobalEliteMilestone,
  GlobalEliteProgressReport,
  GlobalEliteProgressReportDocument,
} from './schemas/global-elite-progress-report.schema';
import { generateGlobalEliteProgressReportReference } from './util/global-elite-reference.util';

/**
 * Global Elite construction progress reporting (Phase 9). DRAFT reports may be
 * edited freely. Once PUBLISHED a report is immutable: corrections are made by
 * publishing a new version that points at the report it supersedes, so the
 * published history is always preserved.
 */
@Injectable()
export class GlobalEliteProgressService {
  constructor(
    @InjectModel(GlobalEliteProgressReport.name)
    private readonly reportModel: Model<GlobalEliteProgressReportDocument>,
    private readonly projects: GlobalEliteProjectsService,
    private readonly audit: AuditService,
  ) {}

  async create(
    actor: AuthenticatedMember,
    dto: CreateGlobalEliteProgressReportDto,
  ): Promise<GlobalEliteProgressReportDto> {
    const project = await this.projects.requireProject(dto.projectReference);
    const reportingDate = new Date(dto.reportingDate);
    if (Number.isNaN(reportingDate.getTime())) {
      throw new AppException(
        'GLOBAL_ELITE_REPORT_DATE_INVALID',
        'reportingDate must be a valid date',
        HttpStatus.BAD_REQUEST,
      );
    }
    const version = await this.nextVersion(project.reference);
    const doc = await this.reportModel.create({
      reference: generateGlobalEliteProgressReportReference(),
      projectReference: project.reference,
      version,
      title: dto.title.trim(),
      reportingDate,
      reportingPeriod: dto.reportingPeriod?.trim() || null,
      progressDescription: dto.progressDescription.trim(),
      projectStatusAtReport: dto.projectStatusAtReport,
      milestones: this.normalizeMilestones(dto.milestones),
      documentReferences: dto.documentReferences ?? [],
      imageReferences: dto.imageReferences ?? [],
      status: GlobalEliteProgressReportStatus.Draft,
      createdBy: actor.memberId,
      updatedBy: null,
    });
    this.audit.record({
      action: 'global_elite.progress_report.created',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: {
        reportReference: doc.reference,
        projectReference: doc.projectReference,
        version,
      },
    });
    return toGlobalEliteProgressReportDto(doc, true);
  }

  async adminList(
    query: ListGlobalEliteProgressReportsQueryDto,
  ): Promise<GlobalEliteProgressReportListResponseDto> {
    const filter: Record<string, unknown> = {};
    if (query.project?.trim()) filter.projectReference = query.project.trim().toUpperCase();
    if (query.status) filter.status = query.status;
    return this.query(filter, query.page ?? 1, query.limit ?? 20, true);
  }

  async adminGet(reference: string): Promise<GlobalEliteProgressReportDto> {
    return toGlobalEliteProgressReportDto(await this.requireReport(reference), true);
  }

  async update(
    actor: AuthenticatedMember,
    reference: string,
    dto: UpdateGlobalEliteProgressReportDto,
  ): Promise<GlobalEliteProgressReportDto> {
    const report = await this.requireEditable(reference);
    const updates: Record<string, unknown> = {};
    if (dto.title !== undefined) updates.title = dto.title.trim();
    if (dto.reportingDate !== undefined) {
      const reportingDate = new Date(dto.reportingDate);
      if (Number.isNaN(reportingDate.getTime())) {
        throw new AppException(
          'GLOBAL_ELITE_REPORT_DATE_INVALID',
          'reportingDate must be a valid date',
          HttpStatus.BAD_REQUEST,
        );
      }
      updates.reportingDate = reportingDate;
    }
    if (dto.reportingPeriod !== undefined) updates.reportingPeriod = dto.reportingPeriod.trim() || null;
    if (dto.progressDescription !== undefined) {
      updates.progressDescription = dto.progressDescription.trim();
    }
    if (dto.projectStatusAtReport !== undefined) {
      updates.projectStatusAtReport = dto.projectStatusAtReport;
    }
    if (dto.milestones !== undefined) updates.milestones = this.normalizeMilestones(dto.milestones);
    if (dto.documentReferences !== undefined) updates.documentReferences = dto.documentReferences;
    if (dto.imageReferences !== undefined) updates.imageReferences = dto.imageReferences;
    if (Object.keys(updates).length === 0) {
      throw new AppException(
        'GLOBAL_ELITE_REPORT_UPDATE_EMPTY',
        'No permitted report fields were supplied',
        HttpStatus.BAD_REQUEST,
      );
    }
    updates.updatedBy = actor.memberId;
    const updated = await this.reportModel
      .findOneAndUpdate(
        { _id: report._id, status: GlobalEliteProgressReportStatus.Draft },
        { $set: updates },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new AppException(
        'GLOBAL_ELITE_REPORT_CONFLICT',
        'Report changed concurrently or is no longer a draft',
        HttpStatus.CONFLICT,
      );
    }
    this.audit.record({
      action: 'global_elite.progress_report.updated',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: { reportReference: updated.reference, fields: Object.keys(updates).join(',') },
    });
    return toGlobalEliteProgressReportDto(updated, true);
  }

  async publish(
    actor: AuthenticatedMember,
    reference: string,
    supersedesReference?: string,
  ): Promise<GlobalEliteProgressReportDto> {
    const report = await this.requireReport(reference);
    if (report.status === GlobalEliteProgressReportStatus.Published) {
      return toGlobalEliteProgressReportDto(report, true);
    }
    if (report.status !== GlobalEliteProgressReportStatus.Draft) {
      throw new AppException(
        'GLOBAL_ELITE_REPORT_PUBLICATION_INVALID',
        `A ${report.status} report cannot be published`,
        HttpStatus.CONFLICT,
      );
    }
    if (supersedesReference?.trim()) {
      const previous = await this.requireReport(supersedesReference);
      if (
        previous.projectReference !== report.projectReference ||
        previous.reference === report.reference
      ) {
        throw new AppException(
          'GLOBAL_ELITE_REPORT_SUPERSEDES_INVALID',
          'supersedesReference must reference an earlier report of the same project',
          HttpStatus.BAD_REQUEST,
        );
      }
    }
    const now = new Date();
    const updated = await this.reportModel
      .findOneAndUpdate(
        { _id: report._id, status: GlobalEliteProgressReportStatus.Draft },
        {
          $set: {
            status: GlobalEliteProgressReportStatus.Published,
            publishedAt: now,
            publishedBy: actor.memberId,
            supersedesReference: supersedesReference?.trim().toUpperCase() ?? report.supersedesReference ?? null,
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new AppException(
        'GLOBAL_ELITE_REPORT_CONFLICT',
        'Report changed concurrently',
        HttpStatus.CONFLICT,
      );
    }
    if (updated.supersedesReference) {
      await this.reportModel
        .updateOne(
          { reference: updated.supersedesReference, status: GlobalEliteProgressReportStatus.Published },
          { $set: { status: GlobalEliteProgressReportStatus.Superseded } },
        )
        .exec();
    }
    this.audit.record({
      action: 'global_elite.progress_report.published',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: {
        reportReference: updated.reference,
        projectReference: updated.projectReference,
        version: updated.version,
        supersedesReference: updated.supersedesReference ?? null,
      },
    });
    return toGlobalEliteProgressReportDto(updated, true);
  }

  async withdraw(
    actor: AuthenticatedMember,
    reference: string,
    dto: WithdrawGlobalEliteProgressReportDto,
  ): Promise<GlobalEliteProgressReportDto> {
    const report = await this.requireReport(reference);
    if (report.status === GlobalEliteProgressReportStatus.Withdrawn) {
      return toGlobalEliteProgressReportDto(report, true);
    }
    const updated = await this.reportModel
      .findOneAndUpdate(
        { _id: report._id, status: report.status },
        {
          $set: {
            status: GlobalEliteProgressReportStatus.Withdrawn,
            withdrawnAt: new Date(),
            withdrawalReason: dto.reason.trim(),
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new AppException(
        'GLOBAL_ELITE_REPORT_CONFLICT',
        'Report changed concurrently',
        HttpStatus.CONFLICT,
      );
    }
    this.audit.record({
      action: 'global_elite.progress_report.withdrawn',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: { reportReference: updated.reference, reason: dto.reason.trim() },
    });
    return toGlobalEliteProgressReportDto(updated, true);
  }

  /**
   * Create a new draft version of a published report. The published report is
   * never modified: the new version records `supersedesReference` and on
   * publication the earlier report is marked SUPERSEDED.
   */
  async createCorrection(
    actor: AuthenticatedMember,
    reference: string,
    dto: UpdateGlobalEliteProgressReportDto,
  ): Promise<GlobalEliteProgressReportDto> {
    const previous = await this.requireReport(reference);
    if (previous.status !== GlobalEliteProgressReportStatus.Published) {
      throw new AppException(
        'GLOBAL_ELITE_REPORT_NOT_PUBLISHED',
        'Only a published report can be corrected through a new version',
        HttpStatus.CONFLICT,
      );
    }
    const created = await this.create(actor, {
      projectReference: previous.projectReference,
      title: dto.title?.trim() || previous.title,
      reportingDate: dto.reportingDate ?? previous.reportingDate.toISOString(),
      reportingPeriod: dto.reportingPeriod ?? previous.reportingPeriod ?? undefined,
      progressDescription: dto.progressDescription?.trim() || previous.progressDescription,
      projectStatusAtReport: dto.projectStatusAtReport ?? previous.projectStatusAtReport,
      milestones: dto.milestones ?? previous.milestones.map((m) => ({
        name: m.name,
        completed: m.completed,
        completedAt: m.completedAt ? m.completedAt.toISOString() : undefined,
        notes: m.notes ?? undefined,
      })),
      documentReferences: dto.documentReferences ?? previous.documentReferences,
      imageReferences: dto.imageReferences ?? previous.imageReferences,
    });
    await this.reportModel
      .updateOne({ reference: created.reference }, { $set: { supersedesReference: previous.reference } })
      .exec();
    this.audit.record({
      action: 'global_elite.progress_report.correction_created',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: {
        reportReference: created.reference,
        supersedesReference: previous.reference,
        projectReference: previous.projectReference,
      },
    });
    const refreshed = await this.requireReport(created.reference);
    return toGlobalEliteProgressReportDto(refreshed, true);
  }

  async memberList(
    projectReference: string,
    page = 1,
    limit = 20,
  ): Promise<GlobalEliteProgressReportListResponseDto> {
    const project = await this.projects.requirePublishedProject(projectReference);
    return this.query(
      { projectReference: project.reference, status: GlobalEliteProgressReportStatus.Published },
      page,
      limit,
      false,
    );
  }

  async memberGet(projectReference: string, reference: string): Promise<GlobalEliteProgressReportDto> {
    const project = await this.projects.requirePublishedProject(projectReference);
    const doc = await this.reportModel
      .findOne({
        reference: reference.trim().toUpperCase(),
        projectReference: project.reference,
        status: GlobalEliteProgressReportStatus.Published,
      })
      .exec();
    if (!doc) {
      throw new AppException(
        'GLOBAL_ELITE_REPORT_NOT_FOUND',
        'Progress report not found',
        HttpStatus.NOT_FOUND,
      );
    }
    return toGlobalEliteProgressReportDto(doc, false);
  }

  private normalizeMilestones(milestones?: GlobalEliteMilestoneDto[]): GlobalEliteMilestone[] {
    return (milestones ?? []).map((milestone) => {
      const completedAt = milestone.completedAt ? new Date(milestone.completedAt) : null;
      if (completedAt && Number.isNaN(completedAt.getTime())) {
        throw new AppException(
          'GLOBAL_ELITE_MILESTONE_DATE_INVALID',
          'Milestone completedAt must be a valid date',
          HttpStatus.BAD_REQUEST,
        );
      }
      return {
        name: milestone.name.trim(),
        completed: milestone.completed ?? false,
        completedAt,
        notes: milestone.notes?.trim() || null,
      };
    });
  }

  private async nextVersion(projectReference: string): Promise<number> {
    const latest = await this.reportModel
      .findOne({ projectReference })
      .sort({ version: -1 })
      .exec();
    return (latest?.version ?? 0) + 1;
  }

  private async requireEditable(reference: string): Promise<GlobalEliteProgressReportDocument> {
    const report = await this.requireReport(reference);
    if (report.status !== GlobalEliteProgressReportStatus.Draft) {
      throw new AppException(
        'GLOBAL_ELITE_REPORT_IMMUTABLE',
        `A ${report.status} report cannot be edited; create a new version instead`,
        HttpStatus.CONFLICT,
      );
    }
    return report;
  }

  private async requireReport(reference: string): Promise<GlobalEliteProgressReportDocument> {
    const doc = await this.reportModel
      .findOne({ reference: reference.trim().toUpperCase() })
      .exec();
    if (!doc) {
      throw new AppException(
        'GLOBAL_ELITE_REPORT_NOT_FOUND',
        'Progress report not found',
        HttpStatus.NOT_FOUND,
      );
    }
    return doc;
  }

  private async query(
    filter: Record<string, unknown>,
    page: number,
    limit: number,
    includeAudit: boolean,
  ): Promise<GlobalEliteProgressReportListResponseDto> {
    const [docs, total] = await Promise.all([
      this.reportModel
        .find(filter)
        .sort({ reportingDate: -1, version: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.reportModel.countDocuments(filter).exec(),
    ]);
    return paged(
      docs.map((doc) => toGlobalEliteProgressReportDto(doc, includeAudit)),
      total,
      page,
      limit,
    );
  }
}