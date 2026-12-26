import {
  DEFAULTS,
  LogLevel,
  EmailProviderKind,
  NodeEnvironment,
  parseCorsOrigins,
  parseTrustProxy,
  PaymentProviderKind,
} from './env.validation';

export interface AppConfiguration {
  app: {
    env: NodeEnvironment;
    name: string;
    version: string;
    port: number;
  };
  http: {
    apiPrefix: string;
    corsOrigins: string[];
    bodyLimit: string;
  };
  database: {
    uri: string;
    dbName?: string;
    serverSelectionTimeoutMs: number;
    retryAttempts: number;
    retryDelayMs: number;
    maxPoolSize: number;
    autoIndex: boolean;
  };
  rateLimit: {
    ttlMs: number;
    limit: number;
    /**
     * Express `trust proxy` setting (H-1). `false` = trust no proxy; a number =
     * trusted hop count; a string = named subnets / IPs / CIDRs.
     */
    trustProxy: false | number | string;
  };
  logging: {
    level: LogLevel;
  };
  swagger: {
    enabled: boolean;
    path: string;
  };
  auth: {
    jwtSecret: string;
    jwtIssuer: string;
    jwtAudience: string;
    tokenPepper: string;
    accessTokenTtlSeconds: number;
    refreshTokenTtlSeconds: number;
    emailVerificationTtlSeconds: number;
    passwordResetTtlSeconds: number;
    argon2MemoryKib: number;
    argon2TimeCost: number;
    argon2Parallelism: number;
    maxLoginAttempts: number;
    loginLockSeconds: number;
    verificationResendCooldownSeconds: number;
refreshCookie: RefreshCookieConfiguration;
};
 mail: {
 provider: EmailProviderKind;
 from: string;
 replyTo?: string;
 resendApiKey?: string;
 appPublicUrl: string;
 };
  payments: {
    provider: PaymentProviderKind;
    registrationFeeMinor: number;
    registrationFeeCurrency: string;
  };
}

/** Refresh-token cookie settings (Phase 11.6.2). */
export interface RefreshCookieConfiguration {
name: string;
path: string;
domain?: string;
sameSite: 'lax' | 'strict' | 'none';
secure: boolean;
}

const numberOf = (value: string | undefined, fallback: number): number => {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const boolOf = (value: string | undefined, fallback: boolean): boolean => {
  if (value === undefined || value.trim() === '') return fallback;
  return ['true', '1', 'yes', 'on'].includes(value.trim().toLowerCase());
};

/**
 * Typed configuration factory. Values have already been validated by
 * `validateEnv` (see `ConfigModule.forRoot`), so this only maps them into
 * namespaced groups consumed through `ConfigService`.
 */
export default function configuration(): AppConfiguration {
  const env = (process.env.NODE_ENV as NodeEnvironment | undefined) ?? NodeEnvironment.Development;
  const defaultLogLevel: LogLevel = env === NodeEnvironment.Production ? 'info' : env === NodeEnvironment.Test ? 'silent' : 'debug';

  return {
    app: {
      env,
      name: process.env.APP_NAME || DEFAULTS.appName,
      version: process.env.APP_VERSION || DEFAULTS.appVersion,
      port: numberOf(process.env.PORT, DEFAULTS.port),
    },
    http: {
      apiPrefix: 'api/v1',
      corsOrigins: parseCorsOrigins(process.env.CORS_ORIGINS || DEFAULTS.corsOrigins),
      bodyLimit: process.env.REQUEST_BODY_LIMIT || DEFAULTS.bodyLimit,
    },
    database: {
      uri: process.env.MONGODB_URI ?? '',
      dbName: process.env.MONGODB_DB_NAME || undefined,
      serverSelectionTimeoutMs: numberOf(process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS, DEFAULTS.mongoServerSelectionTimeoutMs),
      retryAttempts: numberOf(process.env.MONGODB_RETRY_ATTEMPTS, DEFAULTS.mongoRetryAttempts),
      retryDelayMs: numberOf(process.env.MONGODB_RETRY_DELAY_MS, DEFAULTS.mongoRetryDelayMs),
      maxPoolSize: numberOf(process.env.MONGODB_MAX_POOL_SIZE, DEFAULTS.mongoMaxPoolSize),
      autoIndex: boolOf(process.env.MONGODB_AUTO_INDEX, true),
    },
    rateLimit: {
      ttlMs: numberOf(process.env.RATE_LIMIT_TTL_MS, DEFAULTS.rateLimitTtlMs),
      limit: numberOf(process.env.RATE_LIMIT_LIMIT, DEFAULTS.rateLimitLimit),
    trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
    },
    logging: {
      level: (process.env.LOG_LEVEL as LogLevel | undefined) || defaultLogLevel,
    },
    swagger: {
      enabled: boolOf(process.env.SWAGGER_ENABLED, env !== NodeEnvironment.Production),
      path: 'api/docs',
    },
    auth: {
      jwtSecret: process.env.AUTH_JWT_SECRET ?? '',
      jwtIssuer: process.env.AUTH_JWT_ISSUER || DEFAULTS.authJwtIssuer,
      jwtAudience: process.env.AUTH_JWT_AUDIENCE || DEFAULTS.authJwtAudience,
      tokenPepper: process.env.AUTH_TOKEN_PEPPER ?? '',
      accessTokenTtlSeconds: numberOf(process.env.AUTH_ACCESS_TOKEN_TTL_SECONDS, DEFAULTS.authAccessTokenTtlSeconds),
      refreshTokenTtlSeconds: numberOf(process.env.AUTH_REFRESH_TOKEN_TTL_SECONDS, DEFAULTS.authRefreshTokenTtlSeconds),
      emailVerificationTtlSeconds: numberOf(
        process.env.AUTH_EMAIL_VERIFICATION_TTL_SECONDS,
        DEFAULTS.authEmailVerificationTtlSeconds,
      ),
      passwordResetTtlSeconds: numberOf(process.env.AUTH_PASSWORD_RESET_TTL_SECONDS, DEFAULTS.authPasswordResetTtlSeconds),
      argon2MemoryKib: numberOf(process.env.AUTH_ARGON2_MEMORY_KIB, DEFAULTS.authArgon2MemoryKib),
      argon2TimeCost: numberOf(process.env.AUTH_ARGON2_TIME_COST, DEFAULTS.authArgon2TimeCost),
      argon2Parallelism: numberOf(process.env.AUTH_ARGON2_PARALLELISM, DEFAULTS.authArgon2Parallelism),
      maxLoginAttempts: numberOf(process.env.AUTH_MAX_LOGIN_ATTEMPTS, DEFAULTS.authMaxLoginAttempts),
      loginLockSeconds: numberOf(process.env.AUTH_LOGIN_LOCK_SECONDS, DEFAULTS.authLoginLockSeconds),
      verificationResendCooldownSeconds: numberOf(
        process.env.AUTH_VERIFICATION_RESEND_COOLDOWN_SECONDS,
        DEFAULTS.authVerificationResendCooldownSeconds,
      ),
refreshCookie: {
name: process.env.AUTH_REFRESH_COOKIE_NAME || DEFAULTS.authRefreshCookieName,
path: process.env.AUTH_REFRESH_COOKIE_PATH || DEFAULTS.authRefreshCookiePath,
...(process.env.AUTH_REFRESH_COOKIE_DOMAIN ? { domain: process.env.AUTH_REFRESH_COOKIE_DOMAIN } : {}),
sameSite: (process.env.AUTH_REFRESH_COOKIE_SAMESITE as 'lax' | 'strict' | 'none' | undefined) || 'lax',
secure:
process.env.AUTH_REFRESH_COOKIE_SECURE === undefined
? env === NodeEnvironment.Production
: boolOf(process.env.AUTH_REFRESH_COOKIE_SECURE, env === NodeEnvironment.Production),
},
    },
 mail: {
 provider: (process.env.EMAIL_PROVIDER as EmailProviderKind | undefined) || EmailProviderKind.Resend,
 from: process.env.EMAIL_FROM || DEFAULTS.emailFrom,
 replyTo: process.env.EMAIL_REPLY_TO || undefined,
 resendApiKey: process.env.RESEND_API_KEY || undefined,
 appPublicUrl: process.env.APP_PUBLIC_URL || DEFAULTS.appPublicUrl,
 },
  payments: {
    provider: (process.env.PAYMENT_PROVIDER as PaymentProviderKind | undefined) || PaymentProviderKind.Unconfigured,
    registrationFeeMinor: numberOf(
      process.env.PAYMENT_REGISTRATION_FEE_MINOR,
      DEFAULTS.registrationFeeMinor,
    ),
    registrationFeeCurrency: (
      process.env.PAYMENT_REGISTRATION_FEE_CURRENCY || DEFAULTS.registrationFeeCurrency
    ).toUpperCase(),
  },
  };
}