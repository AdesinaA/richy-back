import { randomInt } from 'node:crypto';

/** Unambiguous alphabet: no 0/O/1/I so references survive being read aloud. */
const PAYMENT_REFERENCE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PAYMENT_REFERENCE_PREFIX = 'RP';
const PAYMENT_REFERENCE_LENGTH = 24;

/** Public payment references are `RP` followed by 24 random characters. */
export const PAYMENT_REFERENCE_PATTERN = /^RP[A-HJ-NP-Z2-9]{24}$/;

/**
 * Generates a cryptographically unpredictable payment reference such as
 * `RP7F3KQ2M9AB4TZ8XW6VC5NDH`. Uniqueness is enforced by the
 * `uniq_public_payment_reference` index; callers retry on collision.
 */
export function generatePaymentReference(): string {
  let suffix = '';
  for (let i = 0; i < PAYMENT_REFERENCE_LENGTH; i += 1) {
    suffix += PAYMENT_REFERENCE_ALPHABET[randomInt(PAYMENT_REFERENCE_ALPHABET.length)];
  }
  return `${PAYMENT_REFERENCE_PREFIX}${suffix}`;
}

export function isValidPaymentReference(value: string): boolean {
  return PAYMENT_REFERENCE_PATTERN.test(value.trim().toUpperCase());
}