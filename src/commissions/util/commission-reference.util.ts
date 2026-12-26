import { randomInt } from 'node:crypto';

/** Unambiguous alphabet: no 0/O/1/I so references survive being read aloud. */
const COMMISSION_REFERENCE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const COMMISSION_REFERENCE_PREFIX = 'CM';
const COMMISSION_REFERENCE_LENGTH = 24;

/** Public commission references are `CM` followed by 24 random characters. */
export const COMMISSION_REFERENCE_PATTERN = /^CM[A-HJ-NP-Z2-9]{24}$/;

/**
 * Generates a cryptographically unpredictable commission reference such as
 * `CM7F3KQ2M9AB4TZ8XW6VC5NDH`. Uniqueness is enforced by the
 * `uniq_public_commission_reference` index; callers retry on collision.
 */
export function generateCommissionReference(): string {
  let suffix = '';
  for (let i = 0; i < COMMISSION_REFERENCE_LENGTH; i += 1) {
    suffix += COMMISSION_REFERENCE_ALPHABET[randomInt(COMMISSION_REFERENCE_ALPHABET.length)];
  }
  return `${COMMISSION_REFERENCE_PREFIX}${suffix}`;
}

export function isValidCommissionReference(value: string): boolean {
  return COMMISSION_REFERENCE_PATTERN.test(value.trim().toUpperCase());
}