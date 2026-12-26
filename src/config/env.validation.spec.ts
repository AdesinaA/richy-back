import {
  LOG_LEVELS,
  NodeEnvironment,
  parseCorsOrigins,
  parseTrustProxy,
  validateEnv,
} from './env.validation';

const baseEnv = {
 NODE_ENV: 'test',
 MONGODB_URI: 'mongodb://127.0.0.1:27017/richkris_test',
 AUTH_JWT_SECRET: 'test-jwt-secret-that-is-at-least-32-characters-long',
 AUTH_TOKEN_PEPPER: 'test-token-pepper-that-is-at-least-32-characters-long',
 EMAIL_PROVIDER: 'resend',
 RESEND_API_KEY: 're_test_key',
};

describe('validateEnv', () => {
  it('accepts a minimal valid configuration and applies defaults', () => {
    const result = validateEnv({ ...baseEnv });

    expect(result.NODE_ENV).toBe(NodeEnvironment.Test);
    expect(result.PORT).toBe(3001);
    expect(result.CORS_ORIGINS).toBe('http://localhost:3000');
    expect(result.RATE_LIMIT_LIMIT).toBe(120);
    expect(result.REQUEST_BODY_LIMIT).toBe('1mb');
    expect(result.MONGODB_RETRY_ATTEMPTS).toBe(3);
    expect(result.MONGODB_AUTO_INDEX).toBe(true);
    expect(LOG_LEVELS).toContain(result.LOG_LEVEL);
  });

 describe('parseTrustProxy (H-1)', () => {
  it('trusts no proxy by default', () => {
   expect(parseTrustProxy(undefined)).toBe(false);
   expect(parseTrustProxy('')).toBe(false);
   expect(parseTrustProxy('false')).toBe(false);
   expect(parseTrustProxy('FALSE')).toBe(false);
  });

  it('reads a positive integer as a trusted hop count', () => {
   expect(parseTrustProxy('1')).toBe(1);
   expect(parseTrustProxy('2')).toBe(2);
   expect(parseTrustProxy('  3 ')).toBe(3);
   expect(parseTrustProxy('0')).toBe(false);
  });

  it('passes named subnets, IPs and CIDR lists through unchanged', () => {
   expect(parseTrustProxy('loopback')).toBe('loopback');
   expect(parseTrustProxy('10.0.0.0/8,loopback,uniquelocal')).toBe('10.0.0.0/8,loopback,uniquelocal');
   expect(parseTrustProxy('203.0.113.7')).toBe('203.0.113.7');
  });
 });

 it('accepts TRUST_PROXY in the environment and keeps it optional', () => {
  const withoutProxy = validateEnv({ ...baseEnv });
  expect(withoutProxy.TRUST_PROXY).toBeUndefined();
  const withProxy = validateEnv({ ...baseEnv, TRUST_PROXY: 'loopback' });
  expect(withProxy.TRUST_PROXY).toBe('loopback');
 });

  it('coerces numeric and boolean strings', () => {
    const result = validateEnv({
      ...baseEnv,
      PORT: '4000',
      MONGODB_RETRY_ATTEMPTS: '0',
      MONGODB_AUTO_INDEX: 'false',
      SWAGGER_ENABLED: 'false',
      LOG_LEVEL: 'warn',
    });

    expect(result.PORT).toBe(4000);
    expect(result.MONGODB_RETRY_ATTEMPTS).toBe(0);
    expect(result.MONGODB_AUTO_INDEX).toBe(false);
    expect(result.SWAGGER_ENABLED).toBe(false);
    expect(result.LOG_LEVEL).toBe('warn');
  });

  it('rejects a configuration without MONGODB_URI', () => {
    expect(() => validateEnv({ NODE_ENV: 'test' })).toThrow(/MONGODB_URI/);
  });

  it('rejects a malformed MONGODB_URI', () => {
    expect(() => validateEnv({ ...baseEnv, MONGODB_URI: 'postgres://localhost/db' })).toThrow(
      /MONGODB_URI must be a MongoDB connection string/,
    );
  });

  it('rejects invalid scalar values', () => {
    expect(() => validateEnv({ ...baseEnv, PORT: '70000' })).toThrow(/PORT/);
    expect(() => validateEnv({ ...baseEnv, PORT: 'abc' })).toThrow(/PORT/);
    expect(() => validateEnv({ ...baseEnv, NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
    expect(() => validateEnv({ ...baseEnv, LOG_LEVEL: 'verbose' })).toThrow(/LOG_LEVEL/);
    expect(() => validateEnv({ ...baseEnv, REQUEST_BODY_LIMIT: '1gb' })).toThrow(/REQUEST_BODY_LIMIT/);
  });

  it('rejects an empty CORS origin list', () => {
    expect(() => validateEnv({ ...baseEnv, CORS_ORIGINS: ' , ' })).toThrow(/at least one origin/);
  });

  it('rejects wildcard CORS origins in production', () => {
    expect(() =>
      validateEnv({ ...baseEnv, NODE_ENV: 'production', CORS_ORIGINS: 'https://richkris.com,*' }),
    ).toThrow(/wildcard origin is not allowed in production/);
  });

  it('rejects non-https CORS origins in production', () => {
    expect(() =>
      validateEnv({ ...baseEnv, NODE_ENV: 'production', CORS_ORIGINS: 'http://richkris.com' }),
    ).toThrow(/production origins must use https/);
  });

  it('requires CORS_ORIGINS to be explicit in production', () => {
    expect(() => validateEnv({ ...baseEnv, NODE_ENV: 'production' })).toThrow(
      /CORS_ORIGINS: must be set explicitly in production/,
    );
  });

  it('accepts a valid production configuration', () => {
    const result = validateEnv({
      ...baseEnv,
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://richkris.com, https://www.richkris.com',
    APP_PUBLIC_URL: 'https://richkris.com',
    MAIL_TRANSPORT: 'smtp',
    SMTP_HOST: 'smtp.richkris.example',
      LOG_LEVEL: 'info',
    });

    expect(result.NODE_ENV).toBe(NodeEnvironment.Production);
  });

describe('validateEnv (Phase 2 authentication and mail settings)', () => {
  it('requires authentication secrets of at least 32 characters', () => {
    expect(() => validateEnv({ ...baseEnv, AUTH_JWT_SECRET: 'short' })).toThrow(/AUTH_JWT_SECRET/);
    expect(() => validateEnv({ ...baseEnv, AUTH_TOKEN_PEPPER: 'short' })).toThrow(/AUTH_TOKEN_PEPPER/);
    const missing = { NODE_ENV: 'test', MONGODB_URI: baseEnv.MONGODB_URI };
    expect(() => validateEnv(missing)).toThrow(/AUTH_JWT_SECRET/);
  });

  it('defaults to the log mail transport outside production', () => {
    const result = validateEnv({ ...baseEnv });
    expect(result.EMAIL_PROVIDER).toBe('resend');
    expect(result.APP_PUBLIC_URL).toBe('http://localhost:3000');
    expect(result.AUTH_ACCESS_TOKEN_TTL_SECONDS).toBe(900);
    expect(result.AUTH_MAX_LOGIN_ATTEMPTS).toBe(5);
  });

  it('rejects the log transport and non-https public URLs in production', () => {
    const production = {
      ...baseEnv,
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://richkris.com',
    };
    expect(() => validateEnv(production)).toThrow(/APP_PUBLIC_URL: must use https in production/);
 expect(() =>
 validateEnv({ ...production, APP_PUBLIC_URL: 'https://richkris.com' }),
).not.toThrow();
  });

  it('rejects unknown mail transports and malformed public URLs', () => {
    expect(() => validateEnv({ ...baseEnv, EMAIL_PROVIDER: 'sendgrid' })).toThrow(/EMAIL_PROVIDER/);
    expect(() => validateEnv({ ...baseEnv, APP_PUBLIC_URL: 'not-a-url' })).toThrow(/APP_PUBLIC_URL/);
  });
});
});

describe('validateEnv — Swagger exposure policy (Phase 10.6, F-1)', () => {
 const production = {
 ...baseEnv,
 NODE_ENV: 'production',
 CORS_ORIGINS: 'https://richkris.com',
 APP_PUBLIC_URL: 'https://richkris.com',
 MAIL_TRANSPORT: 'smtp',
 SMTP_HOST: 'smtp.richkris.example',
 };

 it('disables Swagger by default in production', () => {
 expect(validateEnv({ ...production }).SWAGGER_ENABLED).toBe(false);
 expect(validateEnv({ ...production, SWAGGER_ENABLED: 'false' }).SWAGGER_ENABLED).toBe(false);
 });

 it('keeps Swagger enabled by default outside production', () => {
 expect(validateEnv({ ...baseEnv }).SWAGGER_ENABLED).toBe(true);
 expect(validateEnv({ ...baseEnv, NODE_ENV: 'development', SWAGGER_ENABLED: undefined }).SWAGGER_ENABLED).toBe(true);
 });

 it('requires an explicit acknowledgement to enable Swagger in production', () => {
 expect(() => validateEnv({ ...production, SWAGGER_ENABLED: 'true' })).toThrow(
 /SWAGGER_ENABLED: documented API endpoints are disabled in production by default/,
 );
 expect(() =>
 validateEnv({ ...production, SWAGGER_ENABLED: 'true', SWAGGER_ALLOW_PRODUCTION: 'true' }),
 ).not.toThrow();
 expect(
 validateEnv({ ...production, SWAGGER_ENABLED: 'true', SWAGGER_ALLOW_PRODUCTION: 'true' }).SWAGGER_ENABLED,
 ).toBe(true);
 });

 it('ignores the acknowledgement when Swagger is not enabled', () => {
 expect(validateEnv({ ...production, SWAGGER_ALLOW_PRODUCTION: 'true' }).SWAGGER_ENABLED).toBe(false);
 });
});

describe('parseCorsOrigins', () => {
  it('trims, splits and drops empty entries', () => {
    expect(parseCorsOrigins(' https://a.example , ,https://b.example ')).toEqual([
      'https://a.example',
      'https://b.example',
    ]);
  });
});