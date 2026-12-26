import type {
  CommissionDetailResponseDto,
  CommissionDto,
  CommissionEventDto,
  CommissionRateDto,
  CommissionRuleDto,
  CommissionSkipDto,
  InvestmentApprovalDto,
  InvestmentCycleDto,
} from './dto/cycle-response.dto';
import type { CommissionEventDocument } from './schemas/commission-event.schema';
import type { CommissionRuleDocument } from './schemas/commission-rule.schema';
import type { CommissionDocument } from './schemas/commission.schema';
import type { InvestmentApprovalDocument } from './schemas/investment-approval.schema';
import type { InvestmentCycleDocument } from './schemas/investment-cycle.schema';

const iso = (value?: Date | null): string | null => (value ? value.toISOString() : null);

export function toCycleDto(doc: InvestmentCycleDocument): InvestmentCycleDto {
  return {
    cycleId: doc.cycleId,
    name: doc.name,
    description: doc.description ?? null,
    startsAt: doc.startsAt.toISOString(),
    endsAt: doc.endsAt.toISOString(),
    status: doc.status,
    createdBy: doc.createdBy,
    openedAt: iso(doc.openedAt),
    openedBy: doc.openedBy ?? null,
    closedAt: iso(doc.closedAt),
    closedBy: doc.closedBy ?? null,
    cancelledAt: iso(doc.cancelledAt),
    cancellationReason: doc.cancellationReason ?? null,
    createdAt: iso(doc.createdAt),
    updatedAt: iso(doc.updatedAt),
  };
}

export function toRuleRateDto(rate: { generation: number; rateBps: number }): CommissionRateDto {
  return {
    generation: rate.generation,
    rateBps: rate.rateBps,
    ratePercent: rate.rateBps / 100,
  };
}

export function toRuleDto(doc: CommissionRuleDocument): CommissionRuleDto {
  return {
    versionId: doc.versionId,
    versionNumber: doc.versionNumber,
    name: doc.name ?? null,
    currency: doc.currency,
    rates: [...(doc.rates ?? [])]
      .sort((a, b) => a.generation - b.generation)
      .map(toRuleRateDto),
    maxGeneration: doc.maxGeneration,
    maxAggregateBps: doc.maxAggregateBps,
    maxAggregatePercent: doc.maxAggregateBps / 100,
    effectiveFrom: doc.effectiveFrom.toISOString(),
    status: doc.status,
    createdBy: doc.createdBy,
    used: doc.used,
    activatedAt: iso(doc.activatedAt),
    deactivatedAt: iso(doc.deactivatedAt),
    createdAt: iso(doc.createdAt),
    updatedAt: iso(doc.updatedAt),
  };
}

/** Explicit whitelist serializer: internal ObjectIds never leave the service layer. */
export function toCommissionDto(doc: CommissionDocument): CommissionDto {
  return {
    reference: doc.reference,
    sourceInvestmentReference: doc.sourceInvestmentReference,
    investmentApprovalReference: doc.investmentApprovalReference,
    cycleId: doc.cycleId,
    beneficiaryMemberId: doc.beneficiaryMemberId,
    sourceInvestorMemberId: doc.sourceInvestorMemberId,
    generation: doc.generation,
    originalAmountMinor: doc.originalAmountMinor,
    commissionRateBps: doc.commissionRateBps,
    commissionAmountMinor: doc.commissionAmountMinor,
    currency: doc.currency,
    commissionRuleVersion: doc.commissionRuleVersion,
    status: doc.status,
    approvedAt: iso(doc.approvedAt),
    paidAt: iso(doc.paidAt),
    settlementReference: doc.settlementReference ?? null,
    reversedAt: iso(doc.reversedAt),
    reversalReason: doc.reversalReason ?? null,
    compensatingReference: doc.compensatingReference ?? null,
    createdAt: iso(doc.createdAt),
    updatedAt: iso(doc.updatedAt),
  };
}

export function toCommissionEventDto(doc: CommissionEventDocument): CommissionEventDto {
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

export function toCommissionDetailDto(
  doc: CommissionDocument,
  events: CommissionEventDocument[],
): CommissionDetailResponseDto {
  return { ...toCommissionDto(doc), events: events.map(toCommissionEventDto) };
}

export function toSkipDto(skip: {
  generation: number;
  reason: string;
  sponsorPublicId?: string | null;
  sponsorMemberId?: string | null;
}): CommissionSkipDto {
  return {
    generation: skip.generation,
    reason: skip.reason,
    sponsorMemberId: skip.sponsorMemberId ?? skip.sponsorPublicId ?? null,
  };
}

export function toApprovalDto(doc: InvestmentApprovalDocument): InvestmentApprovalDto {
  return {
    approvalReference: doc.approvalReference,
    investmentReference: doc.investmentReference,
    cycleId: doc.cycleId,
    status: doc.status,
    investorMemberId: doc.investorMemberId,
    amountMinor: doc.amountMinor,
    currency: doc.currency,
    commissionRuleVersion: doc.commissionRuleVersion,
    commissionGenerationReference: doc.commissionGenerationReference,
    approvedBy: doc.approvedBy,
    approvedAt: doc.approvedAt.toISOString(),
    generationsTraversed: doc.generationsTraversed,
    eligibleBeneficiaries: doc.eligibleBeneficiaries,
    aggregateCommissionMinor: doc.aggregateCommissionMinor,
    remainingCapMinor: doc.remainingCapMinor,
    skippedGenerations: (doc.skippedGenerations ?? []).map((skip) => ({
      generation: skip.generation,
      reason: skip.reason,
      sponsorMemberId: skip.sponsorPublicId ?? null,
    })),
  };
}