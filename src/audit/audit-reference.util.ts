import { randomInt } from 'node:crypto';

/** Unambiguous alphabet: no 0/O/1/I. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomSuffix(length: number): string {
  let suffix = '';
  for (let i = 0; i < length; i += 1) {
    suffix += ALPHABET[randomInt(ALPHABET.length)];
  }
  return suffix;
}

/** Public audit event reference, e.g. `AU7F3KQ2M9AB4TZ8XW6VC5NDH`. */
export function generateAuditReference(): string {
  return `AU${randomSuffix(24)}`;
}

export const AUDIT_REFERENCE_PATTERN = /^AU[A-HJ-NP-Z2-9]{24}$/;