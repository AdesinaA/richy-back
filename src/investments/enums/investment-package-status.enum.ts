/** Package availability. Deactivated packages stay queryable for history. */
export enum InvestmentPackageStatus {
  Active = 'ACTIVE',
  Inactive = 'INACTIVE',
}

export const INVESTMENT_PACKAGE_STATUSES: InvestmentPackageStatus[] = [
  InvestmentPackageStatus.Active,
  InvestmentPackageStatus.Inactive,
];