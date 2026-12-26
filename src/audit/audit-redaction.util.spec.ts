import {
  REDACTED,
  isSensitiveAuditKey,
  redactAuditText,
  redactAuditValue,
} from './audit-redaction.util';

describe('audit redaction', () => {
  it('redacts credentials, tokens and hashes at every nesting level', () => {
    const result = redactAuditValue({
      username: 'member-1',
      password: 'hunter2',
      nested: {
        accessToken: 'abc.def.ghi',
        refreshToken: 'refresh',
        tokenHash: 'deadbeef',
        amountMinor: 5000,
        deep: { authorizationHeader: 'Bearer xyz', idempotencyKey: 'ADJ-1' },
      },
    });

    expect(result).toEqual({
      username: 'member-1',
      password: REDACTED,
      nested: {
        accessToken: REDACTED,
        refreshToken: REDACTED,
        tokenHash: REDACTED,
        amountMinor: 5000,
        deep: { authorizationHeader: REDACTED, idempotencyKey: 'ADJ-1' },
      },
    });
  });

  it('redacts sensitive keys inside arrays and preserves non-sensitive values', () => {
    const result = redactAuditValue({
      items: [{ apiKey: 'k', amountMinor: 10 }, { secret: 's' }],
      flags: [true, false, null],
    });
    expect(result).toEqual({
      items: [{ apiKey: REDACTED, amountMinor: 10 }, { secret: REDACTED }],
      flags: [true, false, null],
    });
  });

  it('returns null for nullish input and bounds long strings', () => {
    expect(redactAuditValue(null)).toBeNull();
    expect(redactAuditValue(undefined)).toBeNull();
    const long = 'a'.repeat(600);
    const result = redactAuditValue({ note: long }) as { note: string };
    expect(result.note.length).toBeLessThanOrEqual(501);
    expect(result.note.endsWith('…')).toBe(true);
  });

  it('bounds nesting depth so a cycle-free deep payload cannot blow up', () => {
    let value: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 8; i += 1) {
      value = { child: value };
    }
    const result = JSON.stringify(redactAuditValue(value));
    expect(result).toContain(REDACTED);
  });

  it('redacts free-text reasons by trimming and truncating', () => {
    expect(redactAuditText(null)).toBeNull();
    expect(redactAuditText('   ')).toBeNull();
    expect(redactAuditText('  correction  ')).toBe('correction');
    expect(redactAuditText('x'.repeat(600), 20)).toHaveLength(21);
  });

  it('matches known sensitive key names case-insensitively', () => {
    expect(isSensitiveAuditKey('PASSWORD')).toBe(true);
    expect(isSensitiveAuditKey('cardNumber')).toBe(true);
    expect(isSensitiveAuditKey('cvv')).toBe(true);
    expect(isSensitiveAuditKey('iban')).toBe(true);
    expect(isSensitiveAuditKey('amountMinor')).toBe(false);
    expect(isSensitiveAuditKey('reference')).toBe(false);
  });
});