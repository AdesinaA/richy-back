export enum AccountStatus {
  PendingVerification = 'PENDING_VERIFICATION',
  Active = 'ACTIVE',
  Suspended = 'SUSPENDED',
  Deactivated = 'DEACTIVATED',
}

export const ACCOUNT_STATUSES: AccountStatus[] = [
  AccountStatus.PendingVerification,
  AccountStatus.Active,
  AccountStatus.Suspended,
  AccountStatus.Deactivated,
];

/** Statuses that may not authenticate or refresh a session. */
export const BLOCKED_ACCOUNT_STATUSES: AccountStatus[] = [
  AccountStatus.Suspended,
  AccountStatus.Deactivated,
];