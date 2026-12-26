import type { ConfigService } from '@nestjs/config';
import { PasswordService } from './password.service';

const config = {
  getOrThrow: (key: string) =>
    ({
      'auth.argon2MemoryKib': 19456,
      'auth.argon2TimeCost': 2,
      'auth.argon2Parallelism': 1,
    })[key],
} as unknown as ConfigService;

describe('PasswordService', () => {
  const service = new PasswordService(config);

  it('hashes with argon2id and verifies only the matching password', async () => {
    const hash = await service.hash('Str0ng!Passw0rd#2026');

    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).not.toContain('Str0ng!Passw0rd#2026');
    await expect(service.verify(hash, 'Str0ng!Passw0rd#2026')).resolves.toBe(true);
    await expect(service.verify(hash, 'wrong-password-123')).resolves.toBe(false);
  });

  it('returns false for malformed hashes instead of throwing', async () => {
    await expect(service.verify('not-a-hash', 'anything')).resolves.toBe(false);
    expect(service.needsRehash('not-a-hash')).toBe(true);
  });

  it('does not request a rehash for hashes produced with current parameters', async () => {
    const hash = await service.hash('Str0ng!Passw0rd#2026');
    expect(service.needsRehash(hash)).toBe(false);
  });
});