import {
  INVESTMENT_REFERENCE_PATTERN,
  generateInvestmentReference,
  isValidInvestmentReference,
} from './investment-reference.util';

describe('investment reference utility', () => {
  it('generates references with the IV prefix and a fixed 24-character suffix', () => {
    const reference = generateInvestmentReference();
    expect(INVESTMENT_REFERENCE_PATTERN.test(reference)).toBe(true);
    expect(reference.startsWith('IV')).toBe(true);
    expect(reference).toHaveLength(26);
  });

  it('generates distinct references across calls', () => {
    const generated = new Set(Array.from({ length: 200 }, () => generateInvestmentReference()));
    expect(generated.size).toBe(200);
  });

  it('validates references case-insensitively and rejects bad shapes', () => {
    const reference = generateInvestmentReference();
    expect(isValidInvestmentReference(reference.toLowerCase())).toBe(true);
    expect(isValidInvestmentReference('RP7F3KQ2M9AB4TZ8XW6VC5NDH')).toBe(false);
    expect(isValidInvestmentReference('IV0O1I')).toBe(false);
    expect(isValidInvestmentReference('')).toBe(false);
  });
});