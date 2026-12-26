import { InvestmentPackageStatus } from '../enums/investment-package-status.enum';

/** Currency of the initial catalogue. All amounts are integer minor units. */
export const INVESTMENT_PACKAGE_CURRENCY = 'USD';

export interface InvestmentPackageDefinition {
  /** Stable, deterministic identifier (`PKG-USD-250`). */
  packageId: string;
  name: string;
  description: string;
  /** Amount in integer minor units (USD 250.00 = 25000). */
  amountMinor: number;
  currency: string;
  version: number;
  displayOrder: number;
  status: InvestmentPackageStatus;
}

/**
 * The twelve predefined USD investment packages of Phase 5. The USD 30
 * membership registration fee is NOT an investment package and is deliberately
 * absent: it is a separate payment type (`MEMBERSHIP_REGISTRATION`).
 */
export const DEFAULT_INVESTMENT_PACKAGES: InvestmentPackageDefinition[] = [
  250, 500, 1_000, 2_500, 5_000, 10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000,
].map((dollars, index) => ({
  packageId: `PKG-USD-${dollars}`,
  name: `${INVESTMENT_PACKAGE_CURRENCY} ${dollars.toLocaleString('en-US')} Investment Package`,
  description: `${INVESTMENT_PACKAGE_CURRENCY} ${dollars.toLocaleString('en-US')} investment package`,
  amountMinor: dollars * 100,
  currency: INVESTMENT_PACKAGE_CURRENCY,
  version: 1,
  displayOrder: index + 1,
  status: InvestmentPackageStatus.Active,
}));