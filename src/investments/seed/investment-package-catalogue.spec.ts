import { InvestmentPackageStatus } from '../enums/investment-package-status.enum';
import { DEFAULT_INVESTMENT_PACKAGES, INVESTMENT_PACKAGE_CURRENCY } from './investment-package-catalogue';

describe('investment package catalogue', () => {
  it('defines exactly the twelve predefined USD packages in integer minor units', () => {
    expect(DEFAULT_INVESTMENT_PACKAGES).toHaveLength(12);
    expect(DEFAULT_INVESTMENT_PACKAGES.map((item) => item.amountMinor)).toEqual([
      25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000,
      25_000_000, 50_000_000, 100_000_000,
    ]);
    for (const item of DEFAULT_INVESTMENT_PACKAGES) {
      expect(Number.isInteger(item.amountMinor)).toBe(true);
      expect(item.currency).toBe(INVESTMENT_PACKAGE_CURRENCY);
      expect(item.currency).toBe('USD');
      expect(item.version).toBe(1);
      expect(item.status).toBe(InvestmentPackageStatus.Active);
    }
  });

  it('never treats the USD 30 registration fee as an investment package', () => {
    expect(DEFAULT_INVESTMENT_PACKAGES.some((item) => item.amountMinor === 3000)).toBe(false);
  });

  it('assigns stable unique identifiers and distinct display order', () => {
    const ids = DEFAULT_INVESTMENT_PACKAGES.map((item) => item.packageId);
    expect(new Set(ids).size).toBe(12);
    expect(ids[0]).toBe('PKG-USD-250');
    expect(ids[11]).toBe('PKG-USD-1000000');
    const orders = DEFAULT_INVESTMENT_PACKAGES.map((item) => item.displayOrder);
    expect(new Set(orders).size).toBe(12);
  });
});