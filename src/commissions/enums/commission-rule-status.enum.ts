/** Lifecycle statuses of a versioned commission-rule definition (Phase 6). */
export enum CommissionRuleStatus {
  Draft = 'DRAFT',
  Active = 'ACTIVE',
  Superseded = 'SUPERSEDED',
  Inactive = 'INACTIVE',
}

export const COMMISSION_RULE_STATUSES: CommissionRuleStatus[] = [
  CommissionRuleStatus.Draft,
  CommissionRuleStatus.Active,
  CommissionRuleStatus.Superseded,
  CommissionRuleStatus.Inactive,
];

/**
 * Explicit transitions for a rule version. An ACTIVE version that has already
 * been used to generate commissions can never be edited or re-activated; a new
 * version must be created instead.
 */
export const COMMISSION_RULE_TRANSITIONS: Record<CommissionRuleStatus, CommissionRuleStatus[]> = {
  [CommissionRuleStatus.Draft]: [CommissionRuleStatus.Active, CommissionRuleStatus.Inactive],
  [CommissionRuleStatus.Active]: [CommissionRuleStatus.Superseded, CommissionRuleStatus.Inactive],
  [CommissionRuleStatus.Superseded]: [],
  [CommissionRuleStatus.Inactive]: [],
};

export function canTransitionRule(from: CommissionRuleStatus, to: CommissionRuleStatus): boolean {
  return COMMISSION_RULE_TRANSITIONS[from]?.includes(to) ?? false;
}