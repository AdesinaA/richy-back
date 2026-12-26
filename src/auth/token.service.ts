import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AppException } from '../common/exceptions/app.exception';
import type { MemberRole } from '../common/enums/member-role.enum';

export const OPAQUE_TOKEN_BYTES = 32;

export interface AccessTokenClaims {
  /** Internal member id (ObjectId string). */
  sub: string;
  /** Public member id. */
  mid: string;
  role: MemberRole;
  /** Session id the token belongs to. */
  sid: string;
}

export interface AccessTokenPayload extends AccessTokenClaims {
  type: 'access';
  iat: number;
  exp: number;
}

export interface IssuedAccessToken {
  token: string;
  expiresIn: number;
  expiresAt: Date;
}

export interface OpaqueToken {
  /** Raw token; only ever handed to the member (email / response body). */
  token: string;
  /** Peppered SHA-256 digest persisted in MongoDB. */
  hash: string;
  expiresAt: Date;
}

/**
 * Issues and validates authentication tokens.
 * Access tokens are short-lived HS256 JWTs; refresh, verification and reset
 * tokens are high-entropy opaque strings stored only as peppered hashes.
 */
@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  /** Generates a cryptographically secure opaque token and its stored hash. */
  generateOpaqueToken(ttlSeconds?: number): OpaqueToken {
    const token = randomBytes(OPAQUE_TOKEN_BYTES).toString('base64url');
    const ttl = ttlSeconds ?? this.config.getOrThrow<number>('auth.refreshTokenTtlSeconds');
    return {
      token,
      hash: this.hashToken(token),
      expiresAt: new Date(Date.now() + ttl * 1000),
    };
  }

  /** Peppered HMAC-SHA256 digest used as the persisted representation of a token. */
  hashToken(rawToken: string): string {
    const pepper = this.config.getOrThrow<string>('auth.tokenPepper');
    return createHmac('sha256', pepper).update(rawToken, 'utf8').digest('hex');
  }

  /** Constant-time comparison of two token digests. */
  digestsEqual(a: string, b: string): boolean {
    const left = Buffer.from(a, 'utf8');
    const right = Buffer.from(b, 'utf8');
    if (left.length !== right.length) {
      return false;
    }
    return timingSafeEqual(left, right);
  }

  async issueAccessToken(claims: AccessTokenClaims): Promise<IssuedAccessToken> {
    const expiresIn = this.config.getOrThrow<number>('auth.accessTokenTtlSeconds');
    const token = await this.jwt.signAsync({ ...claims, type: 'access' }, { expiresIn });
    return { token, expiresIn, expiresAt: new Date(Date.now() + expiresIn * 1000) };
  }

  /**
   * Verifies signature, issuer, audience and expiration. Any failure is mapped
   * to a generic 401 so callers cannot distinguish token failure modes.
   */
  async verifyAccessToken(token: string): Promise<AccessTokenPayload> {
    try {
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(token, {
        issuer: this.config.getOrThrow<string>('auth.jwtIssuer'),
        audience: this.config.getOrThrow<string>('auth.jwtAudience'),
        algorithms: ['HS256'],
      });

      if (
        payload.type !== 'access' ||
        typeof payload.sub !== 'string' ||
        typeof payload.sid !== 'string' ||
        typeof payload.role !== 'string'
      ) {
        throw new Error('Malformed access token payload');
      }

      return payload;
    } catch {
      throw new AppException('UNAUTHORIZED', 'Authentication required', HttpStatus.UNAUTHORIZED);
    }
  }
}