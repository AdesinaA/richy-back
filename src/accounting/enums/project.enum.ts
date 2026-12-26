/** Phase 8 — investment project and allocation enums. */
export enum ProjectCategory {
  RealEstate = 'REAL_ESTATE',
  Land = 'LAND',
  PropertyDevelopment = 'PROPERTY_DEVELOPMENT',
  RentalProperty = 'RENTAL_PROPERTY',
  MixedUse = 'MIXED_USE',
  Other = 'OTHER',
}

export enum ProjectStatus {
  Draft = 'DRAFT',
  Active = 'ACTIVE',
  Paused = 'PAUSED',
  Completed = 'COMPLETED',
  Closed = 'CLOSED',
  Cancelled = 'CANCELLED',
}

export const PROJECT_STATUS_TRANSITIONS: Record<ProjectStatus, ProjectStatus[]> = {
  [ProjectStatus.Draft]: [ProjectStatus.Active, ProjectStatus.Cancelled],
  [ProjectStatus.Active]: [
    ProjectStatus.Paused,
    ProjectStatus.Completed,
    ProjectStatus.Closed,
    ProjectStatus.Cancelled,
  ],
  [ProjectStatus.Paused]: [ProjectStatus.Active, ProjectStatus.Closed, ProjectStatus.Cancelled],
  [ProjectStatus.Completed]: [ProjectStatus.Closed],
  [ProjectStatus.Closed]: [],
  [ProjectStatus.Cancelled]: [],
};

export function canTransitionProjectStatus(from: ProjectStatus, to: ProjectStatus): boolean {
  return PROJECT_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

export enum AllocationStatus {
  Active = 'ACTIVE',
  Void = 'VOID',
}