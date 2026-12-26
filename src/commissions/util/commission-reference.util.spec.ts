import {
  COMMISSION_REFERENCE_PATTERN,
  generateCommissionReference,
  isValidCommissionReference,
} from './commission-reference.util';
import { commissionGenerationKey } from './commission-id.util';

describe('commission references', () => {
  it('generates public references matching the pattern', () => {
    const reference = generateCommissionReference();
    expect(COMMISSION_REFERENCE_PATTERN.test(reference)).toBe(true);
    expect(isValidCommissionReference(reference)).toBe(true);
  });

  it('generates unique references within a large sample', () => {
    const references = new Set(Array.from({ length: 500 }, () => generateCommissionReference()));
    expect(references.size).toBe(500);
  });

  it('derives a deterministic idempotency key from the investment and rule version', () => {
    const first = commissionGenerationKey('iv7f3kq2m9ab4tz8xw6vc5ndh', 'cr-1');
    const second = commissionGenerationKey('IV7F3KQ2M9AB4TZ8XW6VC5NDH', 'CR-1');
    expect(first).toBe('IV7F3KQ2M9AB4TZ8XW6VC5NDH:CR-1');
    expect(first).toBe(second);
  });
});