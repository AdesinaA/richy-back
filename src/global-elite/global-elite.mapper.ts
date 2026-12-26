import type {
  GlobalEliteApplicationDto,
  GlobalEliteDocumentDto,
  GlobalEliteProgressReportDto,
  GlobalEliteProjectAdminDto,
  GlobalEliteProjectPublicDto,
} from './dto/global-elite-response.dto';
import type { GlobalEliteApplicationDocument } from './schemas/global-elite-application.schema';
import type { GlobalEliteDocumentDocument } from './schemas/global-elite-document.schema';
import type { GlobalEliteProgressReportDocument } from './schemas/global-elite-progress-report.schema';
import type { GlobalEliteProjectDocument } from './schemas/global-elite-project.schema';

const iso = (value?: Date | null): string | null => (value ? value.toISOString() : null);

export function paged<T>(items: T[], total: number, page: number, limit: number) {
  return { items, total, page, limit, pages: total === 0 ? 0 : Math.ceil(total / limit) };
}

/** Whitelist serializers: internal ObjectIds and admin-only notes never leak to members. */
export function toGlobalEliteProjectAdminDto(doc: GlobalEliteProjectDocument): GlobalEliteProjectAdminDto {
  return {
    reference: doc.reference,
    name: doc.name,
    description: doc.description ?? null,
    investmentOverview: doc.investmentOverview ?? null,
    constructionCategory: doc.constructionCategory,
    location: doc.location ?? null,
    status: doc.status,
    published: doc.published,
    publishedAt: iso(doc.publishedAt),
    internalNotes: doc.internalNotes ?? null,
    imageReferences: [...(doc.imageReferences ?? [])],
    documentReferences: [...(doc.documentReferences ?? [])],
    createdBy: doc.createdBy,
    statusHistory: (doc.statusHistory ?? []).map((entry) => ({
      from: entry.from,
      to: entry.to,
      at: entry.at.toISOString(),
      by: entry.by,
      reason: entry.reason,
    })),
    createdAt: iso(doc.createdAt),
    updatedAt: iso(doc.updatedAt),
  };
}

export function toGlobalEliteProjectPublicDto(doc: GlobalEliteProjectDocument): GlobalEliteProjectPublicDto {
  return {
    reference: doc.reference,
    name: doc.name,
    description: doc.description ?? null,
    investmentOverview: doc.investmentOverview ?? null,
    constructionCategory: doc.constructionCategory,
    location: doc.location ?? null,
    status: doc.status,
    published: doc.published,
    publishedAt: iso(doc.publishedAt),
    imageReferences: [...(doc.imageReferences ?? [])],
    createdAt: iso(doc.createdAt),
    updatedAt: iso(doc.updatedAt),
  };
}

export function toGlobalEliteApplicationDto(
  doc: GlobalEliteApplicationDocument,
  includeReview: boolean,
): GlobalEliteApplicationDto {
  const base: GlobalEliteApplicationDto = {
    reference: doc.reference,
    memberId: doc.memberId,
    projectReference: doc.projectReference,
    requestedAmountMinor: doc.requestedAmountMinor,
    currency: doc.currency,
    status: doc.status,
    memberNotes: doc.memberNotes ?? null,
    rejectionReason: doc.rejectionReason ?? null,
    submittedAt: iso(doc.submittedAt),
    approvedAt: iso(doc.approvedAt),
    rejectedAt: iso(doc.rejectedAt),
    withdrawnAt: iso(doc.withdrawnAt),
    createdAt: iso(doc.createdAt),
    updatedAt: iso(doc.updatedAt),
  };
  if (!includeReview) {
    return base;
  }
  return {
    ...base,
    reviewNotes: doc.reviewNotes ?? null,
    reviewedBy: doc.reviewedBy ?? null,
    reviewedAt: iso(doc.reviewedAt),
    statusHistory: (doc.statusHistory ?? []).map((entry) => ({
      from: entry.from,
      to: entry.to,
      at: entry.at.toISOString(),
      by: entry.by,
      reason: entry.reason,
    })),
  };
}

export function toGlobalEliteDocumentDto(
  doc: GlobalEliteDocumentDocument,
  includeAudit: boolean,
): GlobalEliteDocumentDto {
  const base: GlobalEliteDocumentDto = {
    reference: doc.reference,
    projectReference: doc.projectReference,
    documentType: doc.documentType,
    title: doc.title,
    description: doc.description ?? null,
    version: doc.version,
    storageReference: doc.storageReference,
    fileName: doc.fileName ?? null,
    mimeType: doc.mimeType ?? null,
    sizeBytes: doc.sizeBytes ?? null,
    publicationStatus: doc.publicationStatus,
    accessClassification: doc.accessClassification,
    supersedesReference: doc.supersedesReference ?? null,
    withdrawalReason: doc.withdrawalReason ?? null,
    publishedAt: iso(doc.publishedAt),
    uploadedAt: iso(doc.uploadedAt),
    createdAt: iso(doc.createdAt),
  };
  if (!includeAudit) {
    return base;
  }
  return {
    ...base,
    uploadedBy: doc.uploadedBy,
    publishedBy: doc.publishedBy ?? null,
  };
}

export function toGlobalEliteProgressReportDto(
  doc: GlobalEliteProgressReportDocument,
  includeAudit: boolean,
): GlobalEliteProgressReportDto {
  const base: GlobalEliteProgressReportDto = {
    reference: doc.reference,
    projectReference: doc.projectReference,
    version: doc.version,
    title: doc.title,
    reportingDate: doc.reportingDate.toISOString(),
    reportingPeriod: doc.reportingPeriod ?? null,
    progressDescription: doc.progressDescription,
    projectStatusAtReport: doc.projectStatusAtReport,
    milestones: (doc.milestones ?? []).map((milestone) => ({
      name: milestone.name,
      completed: milestone.completed,
      completedAt: milestone.completedAt ? milestone.completedAt.toISOString() : null,
      notes: milestone.notes ?? null,
    })),
    documentReferences: [...(doc.documentReferences ?? [])],
    imageReferences: [...(doc.imageReferences ?? [])],
    status: doc.status,
    publishedAt: iso(doc.publishedAt),
    withdrawnAt: iso(doc.withdrawnAt),
    withdrawalReason: doc.withdrawalReason ?? null,
    supersedesReference: doc.supersedesReference ?? null,
    createdAt: iso(doc.createdAt),
    updatedAt: iso(doc.updatedAt),
  };
  if (!includeAudit) {
    return base;
  }
  return { ...base, createdBy: doc.createdBy };
}