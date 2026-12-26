import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import type {
  ChangeGlobalEliteProjectStatusDto,
  CreateGlobalEliteProjectDto,
  ListGlobalEliteProjectsQueryDto,
  ListPublishedGlobalEliteProjectsQueryDto,
  PublishGlobalEliteProjectDto,
  UpdateGlobalEliteProjectDto,
} from './dto/global-elite.dto';
import type {
  GlobalEliteProjectAdminDto,
  GlobalEliteProjectListResponseDto,
  GlobalEliteProjectPublicDto,
  GlobalElitePublicProjectListResponseDto,
} from './dto/global-elite-response.dto';
import {
  canTransitionGlobalEliteProjectStatus,
  GlobalEliteProjectStatus,
} from './enums/global-elite.enum';
import {
  paged,
  toGlobalEliteProjectAdminDto,
  toGlobalEliteProjectPublicDto,
} from './global-elite.mapper';
import {
  GlobalEliteProject,
  GlobalEliteProjectDocument,
} from './schemas/global-elite-project.schema';
import { generateGlobalEliteProjectReference } from './util/global-elite-reference.util';

/**
 * Global Elite construction project administration and published discovery
 * (Phase 9). Projects are never deleted. Publication is an explicit
 * administrative flag independent of the lifecycle status.
 */
@Injectable()
export class GlobalEliteProjectsService {
  constructor(
    @InjectModel(GlobalEliteProject.name)
    private readonly projectModel: Model<GlobalEliteProjectDocument>,
    private readonly audit: AuditService,
  ) {}

  async create(
    actor: AuthenticatedMember,
    dto: CreateGlobalEliteProjectDto,
  ): Promise<GlobalEliteProjectAdminDto> {
    const now = new Date();
    const project = await this.projectModel.create({
      reference: generateGlobalEliteProjectReference(),
      name: dto.name.trim(),
      description: dto.description?.trim() || null,
      investmentOverview: dto.investmentOverview?.trim() || null,
      constructionCategory: dto.constructionCategory,
      location: dto.location?.trim() || null,
      status: GlobalEliteProjectStatus.Draft,
      published: false,
      internalNotes: dto.internalNotes?.trim() || null,
      imageReferences: dto.imageReferences ?? [],
      documentReferences: [],
      createdBy: actor.memberId,
      statusHistory: [
        { from: null, to: GlobalEliteProjectStatus.Draft, at: now, by: actor.memberId, reason: null },
      ],
    });
    this.audit.record({
      action: 'global_elite.project.created',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: {
        projectReference: project.reference,
        constructionCategory: project.constructionCategory,
      },
    });
    return toGlobalEliteProjectAdminDto(project);
  }

  async adminList(query: ListGlobalEliteProjectsQueryDto): Promise<GlobalEliteProjectListResponseDto> {
    const filter: Record<string, unknown> = {};
    if (query.status) filter.status = query.status;
    if (query.constructionCategory) filter.constructionCategory = query.constructionCategory;
    if (query.published !== undefined) filter.published = query.published;
    return this.query(filter, query.page ?? 1, query.limit ?? 20, true);
  }

  async listPublished(
    query: ListPublishedGlobalEliteProjectsQueryDto,
  ): Promise<GlobalElitePublicProjectListResponseDto> {
    const filter: Record<string, unknown> = { published: true };
    if (query.constructionCategory) filter.constructionCategory = query.constructionCategory;
    return this.query(filter, query.page ?? 1, query.limit ?? 20, false);
  }

  async adminGet(reference: string): Promise<GlobalEliteProjectAdminDto> {
    return toGlobalEliteProjectAdminDto(await this.requireProject(reference));
  }

  async publishedGet(reference: string): Promise<GlobalEliteProjectPublicDto> {
    return toGlobalEliteProjectPublicDto(await this.requirePublishedProject(reference));
  }

  async update(
    actor: AuthenticatedMember,
    reference: string,
    dto: UpdateGlobalEliteProjectDto,
  ): Promise<GlobalEliteProjectAdminDto> {
    const project = await this.requireProject(reference);
    const updates: Record<string, unknown> = {};
    if (dto.name !== undefined) updates.name = dto.name.trim();
    if (dto.description !== undefined) updates.description = dto.description.trim() || null;
    if (dto.investmentOverview !== undefined) {
      updates.investmentOverview = dto.investmentOverview.trim() || null;
    }
    if (dto.constructionCategory !== undefined) updates.constructionCategory = dto.constructionCategory;
    if (dto.location !== undefined) updates.location = dto.location.trim() || null;
    if (dto.internalNotes !== undefined) updates.internalNotes = dto.internalNotes.trim() || null;
    if (dto.imageReferences !== undefined) updates.imageReferences = dto.imageReferences;
    if (Object.keys(updates).length === 0) {
      throw new AppException(
        'GLOBAL_ELITE_PROJECT_UPDATE_EMPTY',
        'No permitted project fields were supplied',
        HttpStatus.BAD_REQUEST,
      );
    }
    const updated = await this.projectModel
      .findByIdAndUpdate(project._id, { $set: updates }, { new: true })
      .exec();
    if (!updated) {
      throw new AppException('GLOBAL_ELITE_PROJECT_NOT_FOUND', 'Project not found', HttpStatus.NOT_FOUND);
    }
    this.audit.record({
      action: 'global_elite.project.updated',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: { projectReference: updated.reference, fields: Object.keys(updates).join(',') },
    });
    return toGlobalEliteProjectAdminDto(updated);
  }

  async changeStatus(
    actor: AuthenticatedMember,
    reference: string,
    dto: ChangeGlobalEliteProjectStatusDto,
  ): Promise<GlobalEliteProjectAdminDto> {
    const project = await this.requireProject(reference);
    if (project.status === dto.status) {
      return toGlobalEliteProjectAdminDto(project);
    }
    if (!canTransitionGlobalEliteProjectStatus(project.status, dto.status)) {
      throw new AppException(
        'GLOBAL_ELITE_PROJECT_STATUS_TRANSITION_INVALID',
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
      throw new AppException(
        'GLOBAL_ELITE_PROJECT_STATUS_CONFLICT',
        'Project status changed concurrently',
        HttpStatus.CONFLICT,
      );
    }
    this.audit.record({
      action: 'global_elite.project.status.changed',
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
	await this.audit.recordFinancial({
	module: 'global_elite',
	entityType: 'GLOBAL_ELITE_PROJECT',
	entityReference: updated.reference,
	eventType: 'global_elite.project.status.changed',
	outcome: 'success',
	actorMemberId: actor.memberId,
	actorRole: actor.role,
	previousState: { status: project.status },
	newState: { status: dto.status },
	reason: dto.reason?.trim() || null,
	});
    return toGlobalEliteProjectAdminDto(updated);
  }

  async setPublished(
    actor: AuthenticatedMember,
    reference: string,
    dto: PublishGlobalEliteProjectDto,
  ): Promise<GlobalEliteProjectAdminDto> {
    const project = await this.requireProject(reference);
    const now = new Date();
    const set: Record<string, unknown> = { published: dto.published };
    if (dto.published) {
      set.publishedAt = project.publishedAt ?? now;
      set.publishedBy = project.publishedAt ? project.publishedBy : actor.memberId;
    } else {
      set.publishedAt = null;
      set.publishedBy = null;
    }
    const updated = await this.projectModel
      .findByIdAndUpdate(project._id, { $set: set }, { new: true })
      .exec();
    if (!updated) {
      throw new AppException('GLOBAL_ELITE_PROJECT_NOT_FOUND', 'Project not found', HttpStatus.NOT_FOUND);
    }
    this.audit.record({
      action: dto.published ? 'global_elite.project.published' : 'global_elite.project.unpublished',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: { projectReference: updated.reference, published: dto.published },
    });
    return toGlobalEliteProjectAdminDto(updated);
  }

  /** Attaches a document reference to a project (idempotent per reference). */
  async attachDocumentReference(reference: string, documentReference: string): Promise<void> {
    await this.projectModel
      .updateOne({ reference }, { $addToSet: { documentReferences: documentReference } })
      .exec();
  }

  async findByReference(identifier: string): Promise<GlobalEliteProjectDocument | null> {
    return this.projectModel.findOne({ reference: identifier.trim().toUpperCase() }).exec();
  }

  async requireProject(identifier: string): Promise<GlobalEliteProjectDocument> {
    const project = await this.findByReference(identifier);
    if (!project) {
      throw new AppException(
        'GLOBAL_ELITE_PROJECT_NOT_FOUND',
        'Global Elite project not found',
        HttpStatus.NOT_FOUND,
      );
    }
    return project;
  }

  /** Unpublished projects and projects that can never be offered are not visible to members. */
  async requirePublishedProject(identifier: string): Promise<GlobalEliteProjectDocument> {
    const project = await this.findByReference(identifier);
    if (!project || !project.published || project.status === GlobalEliteProjectStatus.Cancelled) {
      throw new AppException(
        'GLOBAL_ELITE_PROJECT_NOT_FOUND',
        'Global Elite project not found',
        HttpStatus.NOT_FOUND,
      );
    }
    return project;
  }

  private async query<T>(
    filter: Record<string, unknown>,
    page: number,
    limit: number,
    admin: boolean,
  ): Promise<{
    items: T[];
    total: number;
    page: number;
    limit: number;
    pages: number;
  }> {
    const [docs, total] = await Promise.all([
      this.projectModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.projectModel.countDocuments(filter).exec(),
    ]);
    const items = admin
      ? docs.map((doc) => toGlobalEliteProjectAdminDto(doc))
      : docs.map((doc) => toGlobalEliteProjectPublicDto(doc));
    return paged(items as unknown as T[], total, page, limit);
  }
}