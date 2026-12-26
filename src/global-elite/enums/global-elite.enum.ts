/**
 * Phase 9 — Richkris Global Elite enums.
 *
 * Global Elite is a construction-focused offering that is fully independent
 * from the Property/Land Network. These enums are intentionally self-contained
 * so that no Phase 5–8 accounting, commission or package rule can be applied
 * to Global Elite records by accident.
 */

export enum GlobalEliteProjectStatus {
  Draft = 'DRAFT',
  UnderReview = 'UNDER_REVIEW',
  Approved = 'APPROVED',
  OpenForApplications = 'OPEN_FOR_APPLICATIONS',
  InProgress = 'IN_PROGRESS',
  Completed = 'COMPLETED',
  OnHold = 'ON_HOLD',
  Cancelled = 'CANCELLED',
}

/**
 * Explicit project lifecycle. Approving a project never opens it for
 * applications automatically: `APPROVED -> OPEN_FOR_APPLICATIONS` is a
 * separate administrative action.
 */
export const GLOBAL_ELITE_PROJECT_TRANSITIONS: Record<
  GlobalEliteProjectStatus,
  GlobalEliteProjectStatus[]
> = {
  [GlobalEliteProjectStatus.Draft]: [
    GlobalEliteProjectStatus.UnderReview,
    GlobalEliteProjectStatus.Cancelled,
  ],
  [GlobalEliteProjectStatus.UnderReview]: [
    GlobalEliteProjectStatus.Approved,
    GlobalEliteProjectStatus.Draft,
    GlobalEliteProjectStatus.Cancelled,
  ],
  [GlobalEliteProjectStatus.Approved]: [
    GlobalEliteProjectStatus.OpenForApplications,
    GlobalEliteProjectStatus.OnHold,
    GlobalEliteProjectStatus.Cancelled,
  ],
  [GlobalEliteProjectStatus.OpenForApplications]: [
    GlobalEliteProjectStatus.InProgress,
    GlobalEliteProjectStatus.OnHold,
    GlobalEliteProjectStatus.Cancelled,
  ],
  [GlobalEliteProjectStatus.InProgress]: [
    GlobalEliteProjectStatus.Completed,
    GlobalEliteProjectStatus.OnHold,
    GlobalEliteProjectStatus.Cancelled,
  ],
  [GlobalEliteProjectStatus.OnHold]: [
    GlobalEliteProjectStatus.OpenForApplications,
    GlobalEliteProjectStatus.InProgress,
    GlobalEliteProjectStatus.Cancelled,
  ],
  [GlobalEliteProjectStatus.Completed]: [],
  [GlobalEliteProjectStatus.Cancelled]: [],
};

export function canTransitionGlobalEliteProjectStatus(
  from: GlobalEliteProjectStatus,
  to: GlobalEliteProjectStatus,
): boolean {
  return GLOBAL_ELITE_PROJECT_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Global Elite construction categories (independent of Phase 8 ProjectCategory). */
export enum GlobalEliteConstructionCategory {
  Residential = 'RESIDENTIAL',
  Commercial = 'COMMERCIAL',
  Industrial = 'INDUSTRIAL',
  Infrastructure = 'INFRASTRUCTURE',
  MixedUse = 'MIXED_USE',
  Renovation = 'RENOVATION',
  Other = 'OTHER',
}

export enum GlobalEliteApplicationStatus {
  Draft = 'DRAFT',
  Submitted = 'SUBMITTED',
  UnderReview = 'UNDER_REVIEW',
  Approved = 'APPROVED',
  Rejected = 'REJECTED',
  Withdrawn = 'WITHDRAWN',
}

/** Explicit application lifecycle. */
export const GLOBAL_ELITE_APPLICATION_TRANSITIONS: Record<
  GlobalEliteApplicationStatus,
  GlobalEliteApplicationStatus[]
> = {
  [GlobalEliteApplicationStatus.Draft]: [
    GlobalEliteApplicationStatus.Submitted,
    GlobalEliteApplicationStatus.Withdrawn,
  ],
  [GlobalEliteApplicationStatus.Submitted]: [
    GlobalEliteApplicationStatus.UnderReview,
    GlobalEliteApplicationStatus.Withdrawn,
  ],
  [GlobalEliteApplicationStatus.UnderReview]: [
    GlobalEliteApplicationStatus.Approved,
    GlobalEliteApplicationStatus.Rejected,
    GlobalEliteApplicationStatus.Withdrawn,
  ],
  [GlobalEliteApplicationStatus.Approved]: [],
  [GlobalEliteApplicationStatus.Rejected]: [],
  [GlobalEliteApplicationStatus.Withdrawn]: [],
};

export function canTransitionGlobalEliteApplicationStatus(
  from: GlobalEliteApplicationStatus,
  to: GlobalEliteApplicationStatus,
): boolean {
  return GLOBAL_ELITE_APPLICATION_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Stated application validation range: $1,000 – $100,000,000 USD. */
export const GLOBAL_ELITE_MIN_INVESTMENT_MINOR = 100_000;
export const GLOBAL_ELITE_MAX_INVESTMENT_MINOR = 10_000_000_000;
export const GLOBAL_ELITE_CURRENCY = 'USD';

export enum GlobalEliteDocumentType {
  ProjectDescription = 'PROJECT_DESCRIPTION',
  ConstructionPlan = 'CONSTRUCTION_PLAN',
  ProjectBudget = 'PROJECT_BUDGET',
  ProgressReport = 'PROGRESS_REPORT',
  SupportingMaterial = 'SUPPORTING_MATERIAL',
  InvestorInformation = 'INVESTOR_INFORMATION',
}

export enum GlobalEliteDocumentPublicationStatus {
  Draft = 'DRAFT',
  Published = 'PUBLISHED',
  Withdrawn = 'WITHDRAWN',
  Superseded = 'SUPERSEDED',
}

/**
 * Document access classification. `PUBLIC` documents may be returned from the
 * published project endpoints; `INVESTOR_ONLY` and `ADMIN_ONLY` documents are
 * never returned by public endpoints and are only served by the authorization
 * checked document endpoints.
 */
export enum GlobalEliteDocumentAccess {
  Public = 'PUBLIC',
  InvestorOnly = 'INVESTOR_ONLY',
  AdminOnly = 'ADMIN_ONLY',
}

export enum GlobalEliteProgressReportStatus {
  Draft = 'DRAFT',
  Published = 'PUBLISHED',
  Withdrawn = 'WITHDRAWN',
  Superseded = 'SUPERSEDED',
}