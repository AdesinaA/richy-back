import {
  generateReferralCode,
  isValidReferralLookup,
  normalizeReferralCode,
  REFERRAL_CODE_PATTERN,
} from './referral-code.util';

describe('referral-code.util', () => {
  it('generates non-sequential codes in the documented format', () => {
    const codes = Array.from({ length: 500 }, () => generateReferralCode());

    for (const code of codes) {
      expect(REFERRAL_CODE_PATTERN.test(code)).toBe(true);
      expect(code).toMatch(/^RF[A-HJ-NP-Z2-9]{10}$/);
    }
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('never contains ambiguous characters', () => {
    const codes = Array.from({ length: 200 }, () => generateReferralCode()).join('');
    expect(codes).not.toMatch(/[01IO]/);
  });

  it('does not derive from MongoDB ids or member ids', () => {
    const code = generateReferralCode();
    expect(code.startsWith('RK')).toBe(false);
    expect(/^[a-f0-9]{24}$/i.test(code)).toBe(false);
  });

  it('normalizes lookup values and rejects malformed ones', () => {
    expect(normalizeReferralCode('  rf7f3kq2m9ab ')).toBe('RF7F3KQ2M9AB');
    expect(isValidReferralLookup('rf7f3kq2m9ab')).toBe(true);
    expect(isValidReferralLookup('rk7f3kq2m9ab')).toBe(true);
    expect(isValidReferralLookup('short')).toBe(false);
    expect(isValidReferralLookup('not valid!')).toBe(false);
    expect(isValidReferralLookup('x'.repeat(33))).toBe(false);
  });
});