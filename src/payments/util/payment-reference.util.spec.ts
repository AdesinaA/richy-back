import {
  generatePaymentReference,
  isValidPaymentReference,
  PAYMENT_REFERENCE_PATTERN,
} from './payment-reference.util';

describe('payment reference utility', () => {
  it('generates unpredictable references matching the public pattern', () => {
    const references = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const reference = generatePaymentReference();
      expect(reference).toMatch(PAYMENT_REFERENCE_PATTERN);
      references.add(reference);
    }
    expect(references.size).toBe(200);
  });

  it('validates references case-insensitively and rejects malformed values', () => {
    const reference = generatePaymentReference();
    expect(isValidPaymentReference(reference)).toBe(true);
    expect(isValidPaymentReference(reference.toLowerCase())).toBe(true);
    expect(isValidPaymentReference('RP123')).toBe(false);
    expect(isValidPaymentReference('XXAAAAAAAAAAAAAAAAAAAAAAAA')).toBe(false);
  });
});