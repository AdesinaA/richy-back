/**
 * Redaction for the persistent financial audit trail (Phase 10.2).
 *
 * Audit records never store credentials, tokens, hashes or unnecessary personal
 * data. Any key matching a sensitive pattern is replaced with `[redacted]`
 * before persistence, at every nesting level, and long free-text values are
 * truncated. This is a last line of defence: callers must still only pass
 * identifiers and financial facts.
 */

export const REDACTED = '[redacted]';

/** Keys whose values are never persisted, matched case-insensitively. */
const SENSITIVE_KEY_PATTERN =
  /(pass(word|phrase|code)?|secret|token|authorization|cookie|api[-_]?key|private[-_]?key|credential|hash|salt|otp|pin|cvv|cvc|card[-_]?number|iban|account[-_]?number|ssn|tax[-_]?id|refresh)/i;

const MAX_STRING_LENGTH = 500;
const MAX_ARRAY_LENGTH = 50;
const MAX_DEPTH = 5;

function redactValue(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string') {
    return value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (depth >= MAX_DEPTH) {
    return REDACTED;
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ARRAY_LENGTH)
      .map((item) => redactValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        result[key] = REDACTED;
        continue;
      }
      result[key] = redactValue(item, depth + 1);
    }
    return result;
  }
  return null;
}

/**
 * Returns a redacted, JSON-safe copy of an audit payload. Sensitive keys are
 * replaced with `[redacted]`, strings are truncated and nesting is bounded.
 */
export function redactAuditValue(
  value: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (value === null || value === undefined) {
    return null;
  }
  const redacted = redactValue(value, 0);
  return (redacted as Record<string, unknown>) ?? null;
}

/** Redacts a free-text reason: it must never carry a secret, so long text is truncated. */
export function redactAuditText(value: string | null | undefined, maxLength = 500): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed.length > maxLength ? `${trimmed.slice(0, maxLength)}…` : trimmed;
}

/** True when the key would be redacted. Exposed for tests. */
export function isSensitiveAuditKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key);
}