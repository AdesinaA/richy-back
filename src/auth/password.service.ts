import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';

export interface Argon2Settings {
  memoryCost: number;
  timeCost: number;
  parallelism: number;
}

/**
 * Argon2id password hashing. Parameters are environment-driven so they can be
 * tuned per deployment without code changes.
 */
@Injectable()
export class PasswordService {
  constructor(private readonly config: ConfigService) {}

  private settings(): Argon2Settings {
    return {
      memoryCost: this.config.getOrThrow<number>('auth.argon2MemoryKib'),
      timeCost: this.config.getOrThrow<number>('auth.argon2TimeCost'),
      parallelism: this.config.getOrThrow<number>('auth.argon2Parallelism'),
    };
  }

  /** Hashes a plaintext password with Argon2id (random per-hash salt). */
  async hash(password: string): Promise<string> {
    return argon2.hash(password, { type: argon2.argon2id, ...this.settings() });
  }

  /**
   * Constant-time verification performed by the argon2 library. Returns `false`
   * for invalid or malformed hashes instead of throwing.
   */
  async verify(hash: string, password: string): Promise<boolean> {
    try {
    return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  /** True when the stored hash was produced with weaker parameters than configured. */
  needsRehash(hash: string): boolean {
    try {
      return argon2.needsRehash(hash, this.settings());
    } catch {
      return true;
    }
  }
}