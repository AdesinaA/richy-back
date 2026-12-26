import { plainToInstance, Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MinLength,
  Min,
  validateSync,
  ValidationError,
} from 'class-validator';

export enum NodeEnvironment {
  Development = 'development',
  Test = 'test',
  Production = 'production',
}

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const DEFAULTS = {
  port: 3001,
  appName: 'richkris-api',
  appVersion: '0.1.0',
  corsOrigins: 'http://localhost:3000',
  bodyLimit: '1mb',
  rateLimitTtlMs: 60_000,
  rateLimitLimit: 120,
  mongoServerSelectionTimeoutMs: 5_000,
  mongoRetryAttempts: 3,
  mongoRetryDelayMs: 1_000,
  mongoMaxPoolSize: 10,
  authJwtIssuer: 'richkris-api',
  authJwtAudience: 'richkris-web',
  authAccessTokenTtlSeconds: 900,
  authRefreshTokenTtlSeconds: 2_592_000,
  authEmailVerificationTtlSeconds: 86_400,
  authPasswordResetTtlSeconds: 3_600,
  authArgon2MemoryKib: 19_456,
  authArgon2TimeCost: 2,
  authArgon2Parallelism: 1,
  authMaxLoginAttempts: 5,
  authLoginLockSeconds: 900,
  authVerificationResendCooldownSeconds: 60,
authRefreshCookieName: 'richkris_refresh',
authRefreshCookiePath: '/api/v1/auth',
 emailFrom: 'Richkris <notifications@mail.richkris.com>',
  appPublicUrl: 'http://localhost:3000',
  registrationFeeMinor: 3000,
  registrationFeeCurrency: 'USD',
} as const;

const toBoolean = ({ value }: { value: unknown }): boolean => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return ['true', '1', 'yes', 'on'].includes(value.trim().toLowerCase());
  return false;
};

export enum EmailProviderKind {
 Resend = 'resend',
}

/**
 * Payment provider selector. `unconfigured` is the only value accepted in this
 * phase: it keeps payment verification and webhook confirmation disabled so no
 * membership can be activated without a real, trusted provider adapter.
 */
export enum PaymentProviderKind {
  Unconfigured = 'unconfigured',
}

export const SECRET_MIN_LENGTH = 32;

/**
 * Environment schema. Every variable that the application depends on is declared
 * here and validated at startup so an unsafe configuration cannot boot the API.
 */
export class EnvironmentVariables {
  @IsEnum(NodeEnvironment, { message: 'NODE_ENV must be one of development, test, production' })
  NODE_ENV: NodeEnvironment = NodeEnvironment.Development;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number = DEFAULTS.port;

  @IsString()
  @Matches(/^mongodb(\+srv)?:\/\//, {
    message: 'MONGODB_URI must be a MongoDB connection string (mongodb:// or mongodb+srv://)',
  })
  MONGODB_URI!: string;

  @IsOptional()
  @IsString()
  MONGODB_DB_NAME?: string;

  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(120_000)
  MONGODB_SERVER_SELECTION_TIMEOUT_MS: number = DEFAULTS.mongoServerSelectionTimeoutMs;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(20)
  MONGODB_RETRY_ATTEMPTS: number = DEFAULTS.mongoRetryAttempts;

  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(60_000)
  MONGODB_RETRY_DELAY_MS: number = DEFAULTS.mongoRetryDelayMs;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  MONGODB_MAX_POOL_SIZE: number = DEFAULTS.mongoMaxPoolSize;

  @Transform(toBoolean)
  @IsBoolean()
  MONGODB_AUTO_INDEX: boolean = true;

  /** Comma-separated list of allowed browser origins. Never `*` in production. */
  @IsString()
  CORS_ORIGINS: string = DEFAULTS.corsOrigins;

  @IsString()
  @Matches(/^\d+(kb|mb)$/i, { message: 'REQUEST_BODY_LIMIT must look like 512kb or 1mb' })
  REQUEST_BODY_LIMIT: string = DEFAULTS.bodyLimit;

  @Type(() => Number)
  @IsInt()
  @Min(1_000)
  @Max(3_600_000)
  RATE_LIMIT_TTL_MS: number = DEFAULTS.rateLimitTtlMs;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  RATE_LIMIT_LIMIT: number = DEFAULTS.rateLimitLimit;

/**
 * Express `trust proxy` setting (H-1). Only the explicitly listed proxy hops
 * or addresses may assert `X-Forwarded-For`; any other sender's forwarded
 * header is ignored, so a client cannot spoof its IP into the rate limiter or
 * audit trail.
 *
 * Accepted forms (matching Express):
 * - `false` / unset — no proxy trusted; `req.ip` is the socket address. This
 *   is the safe default and the only correct value when the API is exposed
 *   directly (no reverse proxy).
 * - `loopback` — trust the local proxy (single-host deployment behind nginx /
 *   a platform sidecar on the same host).
 * - A positive integer (e.g. `1`, `2`) — number of trusted proxy hops in
 *   front of the API (CDN → load balancer → API is `2`).
 * - A comma-separated list of IPs / CIDRs / named subnets
 *   (`10.0.0.0/8,loopback,uniquelocal`) — the exact proxy addresses.
 */
@IsOptional()
@IsString()
TRUST_PROXY?: string;

  @IsEnum(LOG_LEVELS, { message: `LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}` })
  LOG_LEVEL: LogLevel = 'info';

/**
 * API documentation toggle. The effective default depends on `NODE_ENV`
 * (Phase 10.6, F-1): disabled in production, enabled everywhere else. It is
 * resolved in `validateEnv` so the schema itself never implies "enabled in
 * production".
 */
@IsOptional()
@Transform(toBoolean)
@IsBoolean()
SWAGGER_ENABLED?: boolean;

/**
 * Explicit, second-factor acknowledgement required to serve the Swagger UI and
 * the OpenAPI JSON document in production (Phase 10.6, F-1). Without it a
 * production deployment that sets `SWAGGER_ENABLED=true` is rejected at startup:
 * the documentation surface is an administrative aid, never a default.
 */
@Transform(toBoolean)
@IsBoolean()
SWAGGER_ALLOW_PRODUCTION: boolean = false;

  @IsString()
  APP_NAME: string = DEFAULTS.appName;

  @IsString()
  APP_VERSION: string = DEFAULTS.appVersion;

  // ---- Authentication (Phase 2) --------------------------------------------
  /** HMAC signing secret for access tokens. Required; never hardcoded. */
  @IsString()
  @MinLength(SECRET_MIN_LENGTH, {
    message: `AUTH_JWT_SECRET must be at least ${SECRET_MIN_LENGTH} characters`,
  })
  AUTH_JWT_SECRET!: string;

  /** Pepper (HMAC key) used to hash refresh, verification and reset tokens. */
  @IsString()
  @MinLength(SECRET_MIN_LENGTH, {
    message: `AUTH_TOKEN_PEPPER must be at least ${SECRET_MIN_LENGTH} characters`,
  })
  AUTH_TOKEN_PEPPER!: string;

  @IsString()
  AUTH_JWT_ISSUER: string = DEFAULTS.authJwtIssuer;

  @IsString()
  AUTH_JWT_AUDIENCE: string = DEFAULTS.authJwtAudience;

  @Type(() => Number)
  @IsInt()
  @Min(60)
  @Max(3_600)
  AUTH_ACCESS_TOKEN_TTL_SECONDS: number = DEFAULTS.authAccessTokenTtlSeconds;

  @Type(() => Number)
  @IsInt()
  @Min(300)
  @Max(31_536_000)
  AUTH_REFRESH_TOKEN_TTL_SECONDS: number = DEFAULTS.authRefreshTokenTtlSeconds;

  @Type(() => Number)
  @IsInt()
  @Min(300)
  @Max(604_800)
  AUTH_EMAIL_VERIFICATION_TTL_SECONDS: number = DEFAULTS.authEmailVerificationTtlSeconds;

  @Type(() => Number)
  @IsInt()
  @Min(300)
  @Max(86_400)
  AUTH_PASSWORD_RESET_TTL_SECONDS: number = DEFAULTS.authPasswordResetTtlSeconds;

  @Type(() => Number)
  @IsInt()
  @Min(8_192)
  @Max(1_048_576)
  AUTH_ARGON2_MEMORY_KIB: number = DEFAULTS.authArgon2MemoryKib;

  @Type(() => Number)
  @IsInt()
  @Min(2)
  @Max(10)
  AUTH_ARGON2_TIME_COST: number = DEFAULTS.authArgon2TimeCost;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(16)
  AUTH_ARGON2_PARALLELISM: number = DEFAULTS.authArgon2Parallelism;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  AUTH_MAX_LOGIN_ATTEMPTS: number = DEFAULTS.authMaxLoginAttempts;

  @Type(() => Number)
  @IsInt()
  @Min(30)
  @Max(86_400)
  AUTH_LOGIN_LOCK_SECONDS: number = DEFAULTS.authLoginLockSeconds;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(86_400)
  AUTH_VERIFICATION_RESEND_COOLDOWN_SECONDS: number = DEFAULTS.authVerificationResendCooldownSeconds;

// ---- Refresh-token cookie (Phase 11.6.2) ---------------------------------
/**
 * Name of the HttpOnly cookie that carries the refresh token. `__Host-`
 * names are accepted only when the other cookie rules allow them (Secure,
 * Path `/`, no Domain), which `validateEnv` enforces.
 */
@IsString()
@Matches(/^[A-Za-z0-9_.-]{1,64}$/, {
message: 'AUTH_REFRESH_COOKIE_NAME must be 1-64 characters of letters, digits, "_", "-" or "."',
})
AUTH_REFRESH_COOKIE_NAME: string = DEFAULTS.authRefreshCookieName;

/** Path scoping the cookie to the authentication routes only. */
@IsString()
@Matches(/^\/[A-Za-z0-9_./-]*$/, {
message: 'AUTH_REFRESH_COOKIE_PATH must be an absolute path (e.g. /api/v1/auth)',
})
AUTH_REFRESH_COOKIE_PATH: string = DEFAULTS.authRefreshCookiePath;

/**
 * Optional explicit Domain. Unset (the default) yields a host-only cookie,
 * which is preferred: the refresh token is never shared with sibling
 * subdomains.
 */
@IsOptional()
@IsString()
AUTH_REFRESH_COOKIE_DOMAIN?: string;

/**
 * SameSite policy. `lax` is correct for the Richkris topology (frontend and
 * API are same-site: different ports locally, different subdomains of the
 * same registrable domain in production). `none` is permitted only together
 * with Secure and is guarded by Origin validation on refresh/logout.
 */
@IsOptional()
@IsEnum(['lax', 'strict', 'none'], { message: 'AUTH_REFRESH_COOKIE_SAMESITE must be one of lax, strict, none' })
AUTH_REFRESH_COOKIE_SAMESITE?: 'lax' | 'strict' | 'none';

/**
 * Secure flag. Defaults to `true` in production and `false` elsewhere; a
 * production configuration that explicitly sets `false` is rejected.
 */
@IsOptional()
@Transform(toBoolean)
@IsBoolean()
AUTH_REFRESH_COOKIE_SECURE?: boolean;

 // ---- Email delivery (Resend) ---------------------------------------------
 @IsEnum(EmailProviderKind, { message: 'EMAIL_PROVIDER must be resend' })
 EMAIL_PROVIDER!: EmailProviderKind;

 @IsString()
 EMAIL_FROM: string = DEFAULTS.emailFrom;

 @IsOptional()
 @IsString()
 EMAIL_REPLY_TO?: string;

 @IsOptional()
 @IsString()
 RESEND_API_KEY?: string;

  /** Public frontend origin used to build verification and reset links. */
  @IsString()
  @Matches(/^https?:\/\/[^\s]+$/i, { message: 'APP_PUBLIC_URL must be an http(s) URL' })
  APP_PUBLIC_URL: string = DEFAULTS.appPublicUrl;

  // ---- Payments (Phase 4) -------------------------------------------------
  /** Provider adapter to use. Only `unconfigured` exists until a gateway is approved. */
  @IsEnum(PaymentProviderKind, { message: 'PAYMENT_PROVIDER must be one of unconfigured' })
  PAYMENT_PROVIDER: PaymentProviderKind = PaymentProviderKind.Unconfigured;

  /** Mandatory membership registration fee in integer minor units (USD 30 = 3000). */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  PAYMENT_REGISTRATION_FEE_MINOR: number = DEFAULTS.registrationFeeMinor;

  /** ISO 4217 currency code of the registration fee. */
  @IsString()
  @Matches(/^[A-Za-z]{3}$/, { message: 'PAYMENT_REGISTRATION_FEE_CURRENCY must be a 3-letter ISO 4217 code' })
  PAYMENT_REGISTRATION_FEE_CURRENCY: string = DEFAULTS.registrationFeeCurrency;
}

export type ValidatedEnvironment = EnvironmentVariables;

export function parseCorsOrigins(raw: string): string[] {
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

/**
 * Parses `TRUST_PROXY` into the value Express expects. Returns `false` when
 * unset/blank/`false`, a hop count when a bare positive integer is supplied,
 * and the raw string otherwise (Express accepts named subnets, IPs, CIDRs and
 * comma-separated combinations).
 */
export function parseTrustProxy(raw: string | undefined): false | number | string {
 if (raw === undefined) return false;
 const value = raw.trim();
 if (value === '' || value.toLowerCase() === 'false') return false;
 if (/^\d+$/.test(value)) {
 const hops = Number(value);
 return hops > 0 ? hops : false;
 }
 return value;
}

function formatErrors(errors: ValidationError[], prefix = ''): string[] {
  return errors.flatMap((error) => {
    const path = prefix ? `${prefix}.${error.property}` : error.property;
    const own = Object.values(error.constraints ?? {}).map((message) => `${path}: ${message}`);
    const children = error.children?.length ? formatErrors(error.children, path) : [];
    return [...own, ...children];
  });
}

/**
 * Passed to `ConfigModule.forRoot({ validate })`. Throwing here aborts bootstrap
 * before any port is bound or any connection is attempted.
 */
export function validateEnv(config: Record<string, unknown>): ValidatedEnvironment {
  const parsed = plainToInstance(EnvironmentVariables, config, {
    exposeDefaultValues: true,
    enableImplicitConversion: false,
  });

  const errors = validateSync(parsed, {
    whitelist: true,
    forbidUnknownValues: false,
  });

  if (errors.length > 0) {
    throw new Error(`Invalid environment configuration:\n- ${formatErrors(errors).join('\n- ')}`);
  }

// F-1: production defaults to no Swagger; other environments default to enabled.
if (parsed.SWAGGER_ENABLED === undefined) {
 parsed.SWAGGER_ENABLED = parsed.NODE_ENV !== NodeEnvironment.Production;
}

  const origins = parseCorsOrigins(parsed.CORS_ORIGINS);

  if (origins.length === 0) {
    throw new Error('Invalid environment configuration:\n- CORS_ORIGINS: at least one origin is required');
  }

  if (parsed.NODE_ENV === NodeEnvironment.Production) {
 if (parsed.SWAGGER_ENABLED === true && parsed.SWAGGER_ALLOW_PRODUCTION !== true) {
 throw new Error(
 'Invalid environment configuration:\n- SWAGGER_ENABLED: documented API endpoints are disabled in production by default; enabling them requires the explicit acknowledgement SWAGGER_ALLOW_PRODUCTION=true',
 );
 }

    if (config.CORS_ORIGINS === undefined) {
      throw new Error('Invalid environment configuration:\n- CORS_ORIGINS: must be set explicitly in production');
    }

    if (origins.includes('*')) {
      throw new Error('Invalid environment configuration:\n- CORS_ORIGINS: wildcard origin is not allowed in production');
    }

    const insecure = origins.filter((origin) => !origin.startsWith('https://'));
    if (insecure.length > 0) {
      throw new Error(
        `Invalid environment configuration:\n- CORS_ORIGINS: production origins must use https (${insecure.join(', ')})`,
      );
    }

    if (!parsed.APP_PUBLIC_URL.startsWith('https://')) {
      throw new Error(
        'Invalid environment configuration:\n- APP_PUBLIC_URL: must use https in production',
      );
    }

  }

// Refresh cookie hardening (Phase 11.6.2). The Secure flag defaults to `true`
// in production and `false` elsewhere; a production deployment can never
// downgrade the refresh cookie to an insecure combination.
const cookieSecure =
parsed.AUTH_REFRESH_COOKIE_SECURE ?? parsed.NODE_ENV === NodeEnvironment.Production;
if (parsed.NODE_ENV === NodeEnvironment.Production && cookieSecure !== true) {
throw new Error(
'Invalid environment configuration:\n- AUTH_REFRESH_COOKIE_SECURE: must be true in production (the refresh cookie is HttpOnly and Secure only)',
);
}

if (parsed.AUTH_REFRESH_COOKIE_SAMESITE === 'none' && cookieSecure !== true) {
throw new Error(
'Invalid environment configuration:\n- AUTH_REFRESH_COOKIE_SAMESITE: SameSite=None requires AUTH_REFRESH_COOKIE_SECURE=true',
);
}

if (parsed.AUTH_REFRESH_COOKIE_NAME.startsWith('__Host-')) {
if (parsed.AUTH_REFRESH_COOKIE_PATH !== '/') {
throw new Error(
'Invalid environment configuration:\n- AUTH_REFRESH_COOKIE_PATH: a __Host- cookie requires Path=/',
);
}
if (parsed.AUTH_REFRESH_COOKIE_DOMAIN) {
throw new Error(
'Invalid environment configuration:\n- AUTH_REFRESH_COOKIE_DOMAIN: a __Host- cookie must be host-only (no Domain)',
);
}
}

 if (parsed.EMAIL_PROVIDER === undefined) {
 throw new Error(
 'Invalid environment configuration:\n- EMAIL_PROVIDER: required (only the resend provider is supported)',
 );
 }

 if (parsed.EMAIL_PROVIDER !== EmailProviderKind.Resend) {
 throw new Error('Invalid environment configuration:\n- EMAIL_PROVIDER: unsupported provider (only resend is supported)');
 }

 if (!parsed.RESEND_API_KEY || parsed.RESEND_API_KEY.trim() === '') {
 throw new Error(
 'Invalid environment configuration:\n- RESEND_API_KEY: required when EMAIL_PROVIDER=resend',
 );
 }

  return parsed;
}