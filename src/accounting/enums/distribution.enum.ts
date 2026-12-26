export enum DistributionPolicyStatus {
  Draft = 'DRAFT',
  Approved = 'APPROVED',
  Active = 'ACTIVE',
  Inactive = 'INACTIVE',
}

export const POLICY_STATUS_TRANSITIONS: Record<DistributionPolicyStatus, DistributionPolicyStatus[]> = {
  [DistributionPolicyStatus.Draft]: [DistributionPolicyStatus.Approved],
  [DistributionPolicyStatus.Approved]: [
    DistributionPolicyStatus.Active,
    DistributionPolicyStatus.Inactive,
  ],
  [DistributionPolicyStatus.Active]: [DistributionPolicyStatus.Inactive],
  [DistributionPolicyStatus.Inactive]: [],
};

export function canTransitionPolicyStatus(
  from: DistributionPolicyStatus,
  to: DistributionPolicyStatus,
): boolean {
  return POLICY_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

export enum DistributionAllocationMethod {
  ProRataOriginalAmount = 'PRO_RATA_ORIGINAL_AMOUNT',
  TimeWeightedCapital = 'TIME_WEIGHTED_CAPITAL',
  AverageEligibleCapital = 'AVERAGE_ELIGIBLE_CAPITAL',
  ProjectParticipationUnits = 'PROJECT_PARTICIPATION_UNITS',
}

/** Methods whose arithmetic is implemented in this phase. */
export const SUPPORTED_ALLOCATION_METHODS: DistributionAllocationMethod[] = [
  DistributionAllocationMethod.ProRataOriginalAmount,
];

export enum WalletCreditTiming {
  OnApproval = 'ON_APPROVAL',
  ManualAdminCredit = 'MANUAL_ADMIN_CREDIT',
}

export enum DistributionBatchStatus {
  Draft = 'DRAFT',
  Calculated = 'CALCULATED',
  UnderReview = 'UNDER_REVIEW',
  Approved = 'APPROVED',
  Cancelled = 'CANCELLED',
}

export const BATCH_STATUS_TRANSITIONS: Record<DistributionBatchStatus, DistributionBatchStatus[]> = {
  [DistributionBatchStatus.Draft]: [
    DistributionBatchStatus.Calculated,
    DistributionBatchStatus.Cancelled,
  ],
  [DistributionBatchStatus.Calculated]: [
    DistributionBatchStatus.UnderReview,
    DistributionBatchStatus.Cancelled,
  ],
  [DistributionBatchStatus.UnderReview]: [
    DistributionBatchStatus.Approved,
    DistributionBatchStatus.Cancelled,
  ],
  [DistributionBatchStatus.Approved]: [],
  [DistributionBatchStatus.Cancelled]: [],
};

export function canTransitionBatchStatus(
  from: DistributionBatchStatus,
  to: DistributionBatchStatus,
): boolean {
  return BATCH_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

export enum EntitlementStatus {
  Approved = 'APPROVED',
  Credited = 'CREDITED',
  Settled = 'SETTLED',
}