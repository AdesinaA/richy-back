import type {
  InvestmentAdminResponseDto,
  InvestmentEventDto,
  InvestmentPackageAdminResponseDto,
  InvestmentPackageResponseDto,
  InvestmentResponseDto,
} from './dto/investment-response.dto';
import type { InvestmentPackageDocument } from './schemas/investment-package.schema';
import type { InvestmentEventDocument } from './schemas/investment-event.schema';
import type { InvestmentDocument } from './schemas/investment.schema';

const iso = (value?: Date | null): string | null => (value ? value.toISOString() : null);

/** Member-facing package view: catalogue facts only. */
export function toInvestmentPackageResponse(doc: InvestmentPackageDocument): InvestmentPackageResponseDto {
  return {
    packageId: doc.packageId,
    name: doc.name,
    description: doc.description ?? null,
    amountMinor: doc.amountMinor,
    currency: doc.currency,
    status: doc.status,
    version: doc.version,
    displayOrder: doc.displayOrder,
  };
}

/** Administrative package view: adds lifecycle metadata. */
export function toInvestmentPackageAdminResponse(
  doc: InvestmentPackageDocument,
): InvestmentPackageAdminResponseDto {
  return {
    ...toInvestmentPackageResponse(doc),
    deactivatedAt: iso(doc.deactivatedAt),
    deactivatedBy: doc.deactivatedBy ?? null,
    createdAt: iso(doc.createdAt),
    updatedAt: iso(doc.updatedAt),
  };
}

/**
 * Explicit whitelist serializer. Internal ObjectIds, payment object ids and
 * provider metadata never leave the service layer.
 */
export function toInvestmentResponse(doc: InvestmentDocument): InvestmentResponseDto {
  return {
    reference: doc.reference,
    packageId: doc.packageId,
    packageVersion: doc.packageVersion,
    packageName: doc.packageName,
    amountMinor: doc.amountMinor,
    currency: doc.currency,
    status: doc.status,
    paymentReference: doc.paymentReference ?? null,
    initiatedAt: iso(doc.initiatedAt),
    activatedAt: iso(doc.activatedAt),
    failedAt: iso(doc.failedAt),
    cancelledAt: iso(doc.cancelledAt),
    failureReasonCode: doc.failureReasonCode ?? null,
    createdAt: iso(doc.createdAt),
    updatedAt: iso(doc.updatedAt),
  };
}

export function toInvestmentAdminResponse(doc: InvestmentDocument): InvestmentAdminResponseDto {
  return { ...toInvestmentResponse(doc), memberId: doc.memberPublicId };
}

export function toInvestmentEventDto(doc: InvestmentEventDocument): InvestmentEventDto {
  return {
    action: doc.action,
    actorMemberId: doc.actorMemberId ?? null,
    actorRole: doc.actorRole ?? null,
    previousStatus: doc.previousStatus ?? null,
    newStatus: doc.newStatus ?? null,
    at: (doc.at ?? doc.createdAt ?? new Date()).toISOString(),
    metadata: doc.metadata ?? null,
  };
}