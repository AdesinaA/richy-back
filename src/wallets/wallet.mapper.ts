import type {
  PayoutDto,
  RewardsAccountDto,
  RewardsTransactionDto,
  WalletDto,
  WalletTransactionDto,
} from './dto/wallet-response.dto';
import type { PayoutRecordDocument } from './schemas/payout.schema';
import type { RewardsAccountDocument } from './schemas/rewards-account.schema';
import type { RewardsTransactionDocument } from './schemas/rewards-transaction.schema';
import type { WalletTransactionDocument } from './schemas/wallet-transaction.schema';
import type { WalletDocument } from './schemas/wallet.schema';

const iso = (value?: Date | null): string | null => (value ? value.toISOString() : null);

export interface MapperAuditOptions {
  /** Administrative views include actor fields; member views never do. */
  includeAudit: boolean;
}

/** Explicit whitelist serializer: internal ObjectIds never leave the service layer. */
export function toWalletDto(doc: WalletDocument): WalletDto {
  return {
    reference: doc.reference,
    memberId: doc.memberId,
    currency: doc.currency,
    availableMinor: doc.availableMinor,
    reservedMinor: doc.reservedMinor,
    totalCreditedMinor: doc.totalCreditedMinor,
    totalDebitedMinor: doc.totalDebitedMinor,
    createdAt: iso(doc.createdAt),
    updatedAt: iso(doc.updatedAt),
  };
}

export function toWalletTransactionDto(
  doc: WalletTransactionDocument,
  options: MapperAuditOptions,
): WalletTransactionDto {
  const base: WalletTransactionDto = {
    reference: doc.reference,
    walletReference: doc.walletReference,
    memberId: doc.memberId,
    type: doc.type,
    direction: doc.direction,
    amountMinor: doc.amountMinor,
    currency: doc.currency,
    previousAvailableMinor: doc.previousAvailableMinor,
    newAvailableMinor: doc.newAvailableMinor,
    previousReservedMinor: doc.previousReservedMinor,
    newReservedMinor: doc.newReservedMinor,
    sourceReference: doc.sourceReference,
    sourceType: doc.sourceType,
    description: doc.description,
    recordedAt: (doc.recordedAt ?? doc.createdAt ?? new Date()).toISOString(),
  };
  if (options.includeAudit) {
    return {
      ...base,
      reason: doc.reason ?? null,
      actorMemberId: doc.actorMemberId ?? null,
      actorRole: doc.actorRole ?? null,
    };
  }
  return base;
}

export function toPayoutDto(doc: PayoutRecordDocument, options: MapperAuditOptions): PayoutDto {
  const base: PayoutDto = {
    reference: doc.reference,
    settlementReference: doc.settlementReference,
    memberId: doc.memberId,
    walletReference: doc.walletReference,
    amountMinor: doc.amountMinor,
    currency: doc.currency,
    status: doc.status,
    settlementDate: doc.settlementDate.toISOString(),
    description: doc.description ?? null,
    commissionReferences: [...(doc.commissionReferences ?? [])],
  distributionEntitlementReferences: [...(doc.distributionEntitlementReferences ?? [])],
    createdAt: iso(doc.createdAt),
    updatedAt: iso(doc.updatedAt),
  };
  if (options.includeAudit) {
    return { ...base, recordedBy: doc.recordedBy };
  }
  return base;
}

export function toRewardsAccountDto(doc: RewardsAccountDocument): RewardsAccountDto {
  return {
    reference: doc.reference,
    memberId: doc.memberId,
    pointsBalance: doc.pointsBalance,
    totalCreditedPoints: doc.totalCreditedPoints,
    totalDebitedPoints: doc.totalDebitedPoints,
    createdAt: iso(doc.createdAt),
    updatedAt: iso(doc.updatedAt),
  };
}

export function toRewardsTransactionDto(
  doc: RewardsTransactionDocument,
  options: MapperAuditOptions,
): RewardsTransactionDto {
  const base: RewardsTransactionDto = {
    reference: doc.reference,
    accountReference: doc.accountReference,
    memberId: doc.memberId,
    type: doc.type,
    direction: doc.direction,
    points: doc.points,
    previousBalancePoints: doc.previousBalancePoints,
    newBalancePoints: doc.newBalancePoints,
    sourceReference: doc.sourceReference,
    sourceType: doc.sourceType,
    description: doc.description,
    referenceTransactionReference: doc.referenceTransactionReference ?? null,
    recordedAt: (doc.recordedAt ?? doc.createdAt ?? new Date()).toISOString(),
  };
  if (options.includeAudit) {
    return {
      ...base,
      reason: doc.reason ?? null,
      actorMemberId: doc.actorMemberId ?? null,
      actorRole: doc.actorRole ?? null,
    };
  }
  return base;
}

export function paged<T>(items: T[], total: number, page: number, limit: number) {
  return {
    items,
    total,
    page,
    limit,
    pages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}