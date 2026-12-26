import { randomInt } from 'node:crypto';

/** Unambiguous alphabet: no 0/O/1/I so references survive being read aloud. */
const INVESTMENT_REFERENCE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const INVESTMENT_REFERENCE_PREFIX = 'IV';
const INVESTMENT_REFERENCE_LENGTH = 24;

/** Public investment references are `IV` followed by 24 random characters. */
export const INVESTMENT_REFERENCE_PATTERN = /^IV[A-HJ-NP-Z2-9]{24}$/;

/**
 * Generates a cryptographically unpredictable investment reference such as
 * `IV7F3KQ2M9AB4TZ8XW6VC5NDH`. Uniqueness is enforced by the
 * `uniq_public_investment_reference` index; callers retry on collision.
 */
export function generateInvestmentReference(): string {
  let suffix = '';
  for (let i = 0; i < INVESTMENT_REFERENCE_LENGTH; i += 1) {
    suffix += INVESTMENT_REFERENCE_ALPHABET[randomInt(INVESTMENT_REFERENCE_ALPHABET.length)];
  }
  return `${INVESTMENT_REFERENCE_PREFIX}${suffix}`;
}

export function isValidInvestmentReference(value: string): boolean {
  return INVESTMENT_REFERENCE_PATTERN.test(value.trim().toUpperCase());
}