import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import type {
  CreateGlobalEliteDocumentDto,
  ListGlobalEliteDocumentsQueryDto,
  UpdateGlobalEliteDocumentDto,
  WithdrawGlobalEliteDocumentDto,
} from './dto/global-elite.dto';
import type {
  GlobalEliteDocumentDto,
  GlobalEliteDocumentListResponseDto,
} from './dto/global-elite-response.dto';
import {
  GlobalEliteApplicationStatus,
  GlobalEliteDocumentAccess,
  GlobalEliteDocumentPublicationStatus,
} from './enums/global-elite.enum';
import { paged, toGlobalEliteDocumentDto } from './global-elite.mapper';
import { GlobalEliteProjectsService } from './global-elite-projects.service';
import {
  GlobalEliteApplication,
  GlobalEliteApplicationDocument,
} from './schemas/global-elite-application.schema';
import {
  GlobalEliteDocument,
  GlobalEliteDocumentDocument,
} from './schemas/global-elite-document.schema';
import { generateGlobalEliteDocumentReference } from './util/global-elite-reference.util';

/**
 * Global Elite structured document metadata (Phase 9). Only metadata and a
 * storage reference are stored; the binary content lives in the external
 * storage layer. ADMIN_ONLY documents are never visible to members, and
 * nothing unpublished is ever returned to members.
 */
@Injectable()
export class GlobalEliteDocumentsService {
  constructor(
    @InjectModel(GlobalEliteDocument.name)
    private readonly documentModel: Model<GlobalEliteDocumentDocument>,
    @InjectModel(GlobalEliteApplication.name)
    private readonly applicationModel: Model<GlobalEliteApplicationDocument>,
    private readonly projects: GlobalEliteProjectsService,
    private readonly audit: AuditService,
  ) {}

  async create(
    actor: AuthenticatedMember,
    dto: CreateGlobalEliteDocumentDto,
  ): Promise<GlobalEliteDocumentDto> {
    const project = await this.projects.requireProject(dto.projectReference);
    const supersedes = await this.requireSupersedes(dto.supersedesReference, project.reference);
    const version = await this.nextVersion(project.reference, dto.documentType);
    const now = new Date();
    const doc = await this.documentModel.create({
      reference: generateGlobalEliteDocumentReference(),
      projectReference: project.reference,
      documentType: dto.documentType,
      title: dto.title.trim(),
      description: dto.description?.trim() || null,
      version,
      storageReference: dto.storageReference.trim(),
      fileName: dto.fileName?.trim() || null,
      mimeType: dto.mimeType?.trim() || null,
      sizeBytes: dto.sizeBytes ?? null,
      publicationStatus: GlobalEliteDocumentPublicationStatus.Draft,
      accessClassification: dto.accessClassification,
      uploadedBy: actor.memberId,
      uploadedAt: now,
      supersedesReference: supersedes?.reference ?? null,
    });
    await this.projects.attachDocumentReference(project.reference, doc.reference);
    this.audit.record({
      action: 'global_elite.document.uploaded',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: {
        documentReference: doc.reference,
        projectReference: doc.projectReference,
        documentType: doc.documentType,
        version,
        accessClassification: doc.accessClassification,
      },
    });
    return toGlobalEliteDocumentDto(doc, true);
  }

  async adminList(query: ListGlobalEliteDocumentsQueryDto): Promise<GlobalEliteDocumentListResponseDto> {
    const filter: Record<string, unknown> = {};
    if (query.project?.trim()) filter.projectReference = query.project.trim().toUpperCase();
    if (query.documentType) filter.documentType = query.documentType;
    if (query.publicationStatus) filter.publicationStatus = query.publicationStatus;
    if (query.accessClassification) filter.accessClassification = query.accessClassification;
    return this.query(filter, query.page ?? 1, query.limit ?? 20, true);
  }

  async adminGet(reference: string): Promise<GlobalEliteDocumentDto> {
    return toGlobalEliteDocumentDto(await this.requireDocument(reference), true);
  }

  async update(
    actor: AuthenticatedMember,
    reference: string,
    dto: UpdateGlobalEliteDocumentDto,
  ): Promise<GlobalEliteDocumentDto> {
    const doc = await this.requireDocument(reference);
    if (doc.publicationStatus === GlobalEliteDocumentPublicationStatus.Superseded) {
      throw new AppException(
        'GLOBAL_ELITE_DOCUMENT_IMMUTABLE',
        'Superseded documents cannot be modified',
        HttpStatus.CONFLICT,
      );
    }
    const updates: Record<string, unknown> = {};
    if (dto.title !== undefined) updates.title = dto.title.trim();
    if (dto.description !== undefined) updates.description = dto.description.trim() || null;
    if (dto.accessClassification !== undefined) updates.accessClassification = dto.accessClassification;
    if (Object.keys(updates).length === 0) {
      throw new AppException(
        'GLOBAL_ELITE_DOCUMENT_UPDATE_EMPTY',
        'No permitted document fields were supplied',
        HttpStatus.BAD_REQUEST,
      );
    }
    const updated = await this.documentModel
      .findByIdAndUpdate(doc._id, { $set: updates }, { new: true })
      .exec();
    if (!updated) {
      throw new AppException('GLOBAL_ELITE_DOCUMENT_NOT_FOUND', 'Document not found', HttpStatus.NOT_FOUND);
    }
    this.audit.record({
      action: 'global_elite.document.updated',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: { documentReference: updated.reference, fields: Object.keys(updates).join(',') },
    });
    return toGlobalEliteDocumentDto(updated, true);
  }

  async publish(
    actor: AuthenticatedMember,
    reference: string,
  ): Promise<GlobalEliteDocumentDto> {
    const doc = await this.requireDocument(reference);
    if (doc.publicationStatus === GlobalEliteDocumentPublicationStatus.Published) {
      return toGlobalEliteDocumentDto(doc, true);
    }
    if (doc.publicationStatus !== GlobalEliteDocumentPublicationStatus.Draft) {
      throw new AppException(
        'GLOBAL_ELITE_DOCUMENT_PUBLICATION_INVALID',
        `A ${doc.publicationStatus} document cannot be published`,
        HttpStatus.CONFLICT,
      );
    }
    const now = new Date();
    const updated = await this.documentModel
      .findOneAndUpdate(
        { _id: doc._id, publicationStatus: GlobalEliteDocumentPublicationStatus.Draft },
        {
          $set: {
            publicationStatus: GlobalEliteDocumentPublicationStatus.Published,
            publishedAt: now,
            publishedBy: actor.memberId,
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new AppException(
        'GLOBAL_ELITE_DOCUMENT_CONFLICT',
        'Document changed concurrently',
        HttpStatus.CONFLICT,
      );
    }
    // Superseding the previously published version keeps the old record as
    // read-only history instead of overwriting it.
    if (updated.supersedesReference) {
      await this.documentModel
        .updateOne(
          {
            reference: updated.supersedesReference,
            publicationStatus: GlobalEliteDocumentPublicationStatus.Published,
          },
          { $set: { publicationStatus: GlobalEliteDocumentPublicationStatus.Superseded } },
        )
        .exec();
    }
    this.audit.record({
      action: 'global_elite.document.published',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: {
        documentReference: updated.reference,
        projectReference: updated.projectReference,
        accessClassification: updated.accessClassification,
      },
    });
    return toGlobalEliteDocumentDto(updated, true);
  }

  async withdraw(
    actor: AuthenticatedMember,
    reference: string,
    dto: WithdrawGlobalEliteDocumentDto,
  ): Promise<GlobalEliteDocumentDto> {
    const doc = await this.requireDocument(reference);
    if (doc.publicationStatus === GlobalEliteDocumentPublicationStatus.Withdrawn) {
      return toGlobalEliteDocumentDto(doc, true);
    }
    if (doc.publicationStatus === GlobalEliteDocumentPublicationStatus.Superseded) {
      throw new AppException(
        'GLOBAL_ELITE_DOCUMENT_IMMUTABLE',
        'Superseded documents cannot be withdrawn',
        HttpStatus.CONFLICT,
      );
    }
    const updated = await this.documentModel
      .findOneAndUpdate(
        { _id: doc._id, publicationStatus: doc.publicationStatus },
        {
          $set: {
            publicationStatus: GlobalEliteDocumentPublicationStatus.Withdrawn,
            withdrawalReason: dto.reason.trim(),
          },
        },
        { new: true },
      )
      .exec();
    if (!updated) {
      throw new AppException(
        'GLOBAL_ELITE_DOCUMENT_CONFLICT',
        'Document changed concurrently',
        HttpStatus.CONFLICT,
      );
    }
    this.audit.record({
      action: 'global_elite.document.withdrawn',
      outcome: 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: { documentReference: updated.reference, reason: dto.reason.trim() },
    });
    return toGlobalEliteDocumentDto(updated, true);
  }

  /**
   * Member document list. Only PUBLISHED documents of a published project are
   * reachable. ADMIN_ONLY documents are never returned; INVESTOR_ONLY documents
   * require an APPROVED application for that project.
   */
  async memberList(
    member: AuthenticatedMember,
    projectReference: string,
    page = 1,
    limit = 20,
  ): Promise<GlobalEliteDocumentListResponseDto> {
    const project = await this.projects.requirePublishedProject(projectReference);
    const eligible = await this.hasApprovedApplication(member, project.reference);
    const access: GlobalEliteDocumentAccess[] = eligible
      ? [GlobalEliteDocumentAccess.Public, GlobalEliteDocumentAccess.InvestorOnly]
      : [GlobalEliteDocumentAccess.Public];
    const filter = {
      projectReference: project.reference,
      publicationStatus: GlobalEliteDocumentPublicationStatus.Published,
      accessClassification: { $in: access },
    };
    return this.query(filter, page, limit, false);
  }

  async memberGet(
    member: AuthenticatedMember,
    projectReference: string,
    reference: string,
  ): Promise<GlobalEliteDocumentDto> {
    const project = await this.projects.requirePublishedProject(projectReference);
    const doc = await this.documentModel
      .findOne({
        reference: reference.trim().toUpperCase(),
        projectReference: project.reference,
        publicationStatus: GlobalEliteDocumentPublicationStatus.Published,
      })
      .exec();
    if (!doc || doc.accessClassification === GlobalEliteDocumentAccess.AdminOnly) {
      throw new AppException('GLOBAL_ELITE_DOCUMENT_NOT_FOUND', 'Document not found', HttpStatus.NOT_FOUND);
    }
    if (doc.accessClassification === GlobalEliteDocumentAccess.InvestorOnly) {
      const eligible = await this.hasApprovedApplication(member, project.reference);
      if (!eligible) {
        // Same 404 as a missing document: never reveal the existence of restricted material.
        throw new AppException('GLOBAL_ELITE_DOCUMENT_NOT_FOUND', 'Document not found', HttpStatus.NOT_FOUND);
      }
    }
    return toGlobalEliteDocumentDto(doc, false);
  }

  private async hasApprovedApplication(
    member: AuthenticatedMember,
    projectReference: string,
  ): Promise<boolean> {
    const count = await this.applicationModel
      .countDocuments({
        memberId: member.memberId,
        projectReference,
        status: GlobalEliteApplicationStatus.Approved,
      })
      .exec();
    return count > 0;
  }

  private async requireSupersedes(
    reference: string | undefined,
    projectReference: string,
  ): Promise<GlobalEliteDocumentDocument | null> {
    if (!reference?.trim()) return null;
    const existing = await this.findByReference(reference);
    if (!existing || existing.projectReference !== projectReference) {
      throw new AppException(
        'GLOBAL_ELITE_DOCUMENT_SUPERSEDES_INVALID',
        'supersedesReference must reference a document of the same project',
        HttpStatus.BAD_REQUEST,
      );
    }
    return existing;
  }

  private async nextVersion(
    projectReference: string,
    documentType: CreateGlobalEliteDocumentDto['documentType'],
  ): Promise<number> {
    const latest = await this.documentModel
      .findOne({ projectReference, documentType })
      .sort({ version: -1 })
      .exec();
    return (latest?.version ?? 0) + 1;
  }

  private async findByReference(reference: string): Promise<GlobalEliteDocumentDocument | null> {
    return this.documentModel.findOne({ reference: reference.trim().toUpperCase() }).exec();
  }

  private async requireDocument(reference: string): Promise<GlobalEliteDocumentDocument> {
    const doc = await this.findByReference(reference);
    if (!doc) {
      throw new AppException('GLOBAL_ELITE_DOCUMENT_NOT_FOUND', 'Document not found', HttpStatus.NOT_FOUND);
    }
    return doc;
  }

  private async query(
    filter: Record<string, unknown>,
    page: number,
    limit: number,
    includeAudit: boolean,
  ): Promise<GlobalEliteDocumentListResponseDto> {
    const [docs, total] = await Promise.all([
      this.documentModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .exec(),
      this.documentModel.countDocuments(filter).exec(),
    ]);
    return paged(
      docs.map((doc) => toGlobalEliteDocumentDto(doc, includeAudit)),
      total,
      page,
      limit,
    );
  }
}