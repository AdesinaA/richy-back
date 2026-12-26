import { randomInt } from 'node:crypto';

/** Unambiguous alphabet: no 0/O/1/I. Same convention as the accounting references. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomSuffix(length: number): string {
  let suffix = '';
  for (let i = 0; i < length; i += 1) {
    suffix += ALPHABET[randomInt(ALPHABET.length)];
  }
  return suffix;
}

function reference(prefix: string): string {
  return `${prefix}${randomSuffix(24)}`;
}

/** Global Elite references use `GE`-prefixed codes, never the Phase 8 `PJ`/`IA` codes. */
export const generateGlobalEliteProjectReference = (): string => reference('GEP');
export const generateGlobalEliteApplicationReference = (): string => reference('GEA');
export const generateGlobalEliteDocumentReference = (): string => reference('GED');
export const generateGlobalEliteProgressReportReference = (): string => reference('GER');

const SUFFIX = '[A-HJ-NP-Z2-9]{24}';
export const GLOBAL_ELITE_PROJECT_REFERENCE_PATTERN = new RegExp(`^GEP${SUFFIX}$`);
export const GLOBAL_ELITE_APPLICATION_REFERENCE_PATTERN = new RegExp(`^GEA${SUFFIX}$`);
export const GLOBAL_ELITE_DOCUMENT_REFERENCE_PATTERN = new RegExp(`^GED${SUFFIX}$`);
export const GLOBAL_ELITE_PROGRESS_REPORT_REFERENCE_PATTERN = new RegExp(`^GER${SUFFIX}$`);