import { randomInt } from 'node:crypto';

/** Unambiguous alphabet: no 0/O/1/I so codes survive being read aloud or copied. */
const REFERRAL_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const REFERRAL_CODE_PREFIX = 'RF';
const REFERRAL_CODE_LENGTH = 10;

/** Referral codes are `RF` followed by 10 characters from the unambiguous alphabet. */
export const REFERRAL_CODE_PATTERN = /^RF[A-HJ-NP-Z2-9]{10}$/;

/** Public member ids (`RK…`) and referral codes (`RF…`) share the same shape. */
export const REFERRAL_LOOKUP_PATTERN = /^[A-Z0-9]{8,16}$/;

/**
 * Generates a non-sequential, cryptographically random referral code such as
 * `RF7F3KQ2M9AB`. Uniqueness is enforced by the `referralCode` unique index;
 * callers retry on a duplicate key collision.
 */
export function generateReferralCode(): string {
  let suffix = '';
  for (let i = 0; i < REFERRAL_CODE_LENGTH; i += 1) {
    suffix += REFERRAL_CODE_ALPHABET[randomInt(REFERRAL_CODE_ALPHABET.length)];
  }
  return `${REFERRAL_CODE_PREFIX}${suffix}`;
}

/** Referral codes are compared case-insensitively. */
export function normalizeReferralCode(value: string): string {
  return value.trim().toUpperCase();
}

export function isValidReferralLookup(value: string): boolean {
  return REFERRAL_LOOKUP_PATTERN.test(normalizeReferralCode(value));
}