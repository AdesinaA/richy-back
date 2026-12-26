import { randomInt } from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PUBLIC_ID_LENGTH = 10;

/**
 * Generates a public member identifier such as `RK7F3KQ2M9AB`. Uses a
 * cryptographically secure source and an unambiguous alphabet; uniqueness is
 * enforced by the `memberId` unique index.
 */
export function generateMemberId(): string {
  let suffix = '';
  for (let i = 0; i < PUBLIC_ID_LENGTH; i += 1) {
    suffix += ALPHABET[randomInt(ALPHABET.length)];
  }
  return `RK${suffix}`;
}