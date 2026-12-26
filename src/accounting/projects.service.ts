import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import { paged, toProjectDto } from './accounting.mapper';
import type {
  ChangeProjectStatusDto,
  CreateProjectDto,
  ListProjectsQueryDto,
  UpdateProjectDto,
} from './dto/accounting.dto';
import type { ProjectDto, ProjectListResponseDto } from './dto/accounting-response.dto';
import {
  canTransitionProjectStatus,
  ProjectStatus,
} from './enums/project.enum';
import { InvestmentProject, InvestmentProjectDocument } from './schemas/investment-project.schema';
import { generateProjectReference } from './util/accounting-reference.util';

/**
 * Investment project management (Phase 8). Projects are never deleted and
 * currency is immutable: a project with financial activity can never have its
 * currency silently changed because no update path touches `currency`.
 */
@Injectable()
export class ProjectsService {
  constructor(
    @InjectModel(InvestmentProject.name)
    private readonly projectModel: Model<InvestmentProjectDocument>,
    private readonly audit: AuditService,
  ) {}

  async create(actor: AuthenticatedMember, dto: CreateProjectDto): Promise<ProjectDto> {
    const startDate = new Date(dto.startDate);
    const endDate = dto.endDate ? new Date(dto.endDate) : null;
    if (Number.isNaN(startDate.getTime()) || (endDate && Number.isNaN(endDate.getTime()))) {
      throw new AppException('INVALID_PROJECT_DATE', 'Project dates must be valid dates', HttpStatus.BAD_REQUEST);
    }
    if (endDate && endDate.getTime() < startDate.getTime()) {
      throw new AppException('INVALID_PROJECT_DATE', 'endDate must not be before startDate', HttpStatus.BAD_REQUEST);
    }
    const now = new Date();
    const project = await this.projectModel.create({
      reference: generateProjectReference(),
      name: dto.name.trim(),
      description: dto.description?.trim() ?? null,
      category: dto.category,
      location: dto.location?.trim() ?? null,
      status: ProjectStatus.Draft,
      currency: dto.currency.trim().toUpperCase(),
      startDate,
      endDate,
      createdBy: actor.memberId,
      statusHistory: [{ from: null, to: ProjectStatus.Draft, at: now, by: actor.memberId, reason: null }],
    });
    this.audit.record({
      action: 'project.created',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: {
        projectReference: project.reference,
        category: project.category,
        currency: project.currency,
      },
    });
    return toProjectDto(project, true);
  }

  async list(query: ListProjectsQueryDto): Promise<ProjectListResponseDto> {
    const filter: Record<string, unknown> = {};
    if (query.status) filter.status = query.status;
    if (query.category) filter.category = query.category;
    if (query.currency?.trim()) filter.currency = query.currency.trim().toUpperCase();
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const [items, total] = await Promise.all([
      this.projectModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).exec(),
      this.projectModel.countDocuments(filter).exec(),
    ]);
    return paged(items.map((item) => toProjectDto(item, true)), total, page, limit);
  }

  async get(reference: string): Promise<ProjectDto> {
    return toProjectDto(await this.requireProject(reference), true);
  }

  async updateMetadata(
    actor: AuthenticatedMember,
    reference: string,
    dto: UpdateProjectDto,
  ): Promise<ProjectDto> {
    const project = await this.requireProject(reference);
    const updates: Record<string, unknown> = {};
    if (dto.name !== undefined) updates.name = dto.name.trim();
    if (dto.description !== undefined) updates.description = dto.description.trim();
    if (dto.location !== undefined) updates.location = dto.location.trim();
    if (Object.keys(updates).length === 0) {
      throw new AppException('PROJECT_UPDATE_EMPTY', 'No permitted project fields were supplied', HttpStatus.BAD_REQUEST);
    }
    const updated = await this.projectModel
      .findByIdAndUpdate(project._id, { $set: updates }, { new: true })
      .exec();
    if (!updated) {
      throw new AppException('PROJECT_NOT_FOUND', 'Project not found', HttpStatus.NOT_FOUND);
    }
    this.audit.record({
      action: 'project.metadata.updated',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: { projectReference: updated.reference, fields: Object.keys(updates).join(',') },
    });
    return toProjectDto(updated, true);
  }

  async changeStatus(
    actor: AuthenticatedMember,
    reference: string,
    dto: ChangeProjectStatusDto,
  ): Promise<ProjectDto> {
    const project = await this.requireProject(reference);
    if (project.status === dto.status) {
      return toProjectDto(project, true);
    }
    if (!canTransitionProjectStatus(project.status, dto.status)) {
      throw new AppException(
        'PROJECT_STATUS_TRANSITION_INVALID',
        `Project cannot transition from ${project.status} to ${dto.status}`,
        HttpStatus.CONFLICT,
      );
    }
    const now = new Date();
    const updated = await this.projectModel
      .findOneAndUpdate(
        { _id: project._id, status: project.status },
        {
          $set: { status: dto.status },
          $push: {
            statusHistory: {
              from: project.status,
              to: dto.status,
              at: now,
              by: actor.memberId,
              reason: dto.reason?.trim() || null,
            },
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new AppException('PROJECT_STATUS_CONFLICT', 'Project status changed concurrently', HttpStatus.CONFLICT);
    }
    this.audit.record({
      action: 'project.status.changed',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: {
        projectReference: updated.reference,
        from: project.status,
        to: dto.status,
        reason: dto.reason?.trim() || null,
      },
    });
    return toProjectDto(updated, true);
  }

  async findByReference(identifier: string): Promise<InvestmentProjectDocument | null> {
    return this.projectModel.findOne({ reference: identifier.trim().toUpperCase() }).exec();
  }

  async requireProject(identifier: string): Promise<InvestmentProjectDocument> {
    const project = await this.findByReference(identifier);
    if (!project) {
      throw new AppException('PROJECT_NOT_FOUND', 'Project not found', HttpStatus.NOT_FOUND);
    }
    return project;
  }
}