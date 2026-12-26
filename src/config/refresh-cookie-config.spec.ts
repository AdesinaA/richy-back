import configuration from './configuration';
import { NodeEnvironment, validateEnv } from './env.validation';

const baseEnv = {
NODE_ENV: 'test',
MONGODB_URI: 'mongodb://127.0.0.1:27017/richkris_test',
AUTH_JWT_SECRET: 'test-jwt-secret-that-is-at-least-32-characters-long',
AUTH_TOKEN_PEPPER: 'test-token-pepper-that-is-at-least-32-characters-long',
EMAIL_PROVIDER: 'resend',
RESEND_API_KEY: 're_test_key',
};

const productionEnv = {
...baseEnv,
NODE_ENV: NodeEnvironment.Production,
CORS_ORIGINS: 'https://app.richkris.example',
APP_PUBLIC_URL: 'https://app.richkris.example',
EMAIL_PROVIDER: 'resend',
RESEND_API_KEY: 're_test_key',
};

describe('refresh cookie configuration (Phase 11.6.2)', () => {
it('defaults to a host-only lax cookie scoped to the auth routes', () => {
const parsed = validateEnv({ ...baseEnv });
expect(parsed.AUTH_REFRESH_COOKIE_NAME).toBe('richkris_refresh');
expect(parsed.AUTH_REFRESH_COOKIE_PATH).toBe('/api/v1/auth');
expect(parsed.AUTH_REFRESH_COOKIE_SAMESITE).toBeUndefined();
expect(parsed.AUTH_REFRESH_COOKIE_DOMAIN).toBeUndefined();
});

it('is not Secure by default in development and test', () => {
const original = process.env.NODE_ENV;
process.env.NODE_ENV = 'test';
try {
expect(configuration().auth.refreshCookie.secure).toBe(false);
expect(configuration().auth.refreshCookie.sameSite).toBe('lax');
} finally {
process.env.NODE_ENV = original;
}
});

it('is Secure by default in production', () => {
const original = process.env.NODE_ENV;
process.env.NODE_ENV = 'production';
try {
expect(configuration().auth.refreshCookie.secure).toBe(true);
} finally {
process.env.NODE_ENV = original;
}
});

it('rejects an insecure cookie in production', () => {
expect(() => validateEnv({ ...productionEnv, AUTH_REFRESH_COOKIE_SECURE: 'false' })).toThrow(
/AUTH_REFRESH_COOKIE_SECURE: must be true in production/,
);
});

it('rejects first-party cookies from being downgraded to SameSite=None without Secure', () => {
expect(() => validateEnv({ ...baseEnv, AUTH_REFRESH_COOKIE_SAMESITE: 'none' })).toThrow(
/SameSite=None requires AUTH_REFRESH_COOKIE_SECURE=true/,
);
expect(validateEnv({ ...baseEnv, AUTH_REFRESH_COOKIE_SAMESITE: 'none', AUTH_REFRESH_COOKIE_SECURE: 'true' }).AUTH_REFRESH_COOKIE_SAMESITE).toBe('none');
});

it('enforces the __Host- cookie rules', () => {
expect(() =>
validateEnv({ ...baseEnv, AUTH_REFRESH_COOKIE_NAME: '__Host-richkris_refresh' }),
).toThrow(/__Host- cookie requires Path=\//);
expect(() =>
validateEnv({
...baseEnv,
AUTH_REFRESH_COOKIE_NAME: '__Host-richkris_refresh',
AUTH_REFRESH_COOKIE_PATH: '/',
AUTH_REFRESH_COOKIE_DOMAIN: 'localhost',
}),
).toThrow(/__Host- cookie must be host-only/);
expect(
validateEnv({
...baseEnv,
AUTH_REFRESH_COOKIE_NAME: '__Host-richkris_refresh',
AUTH_REFRESH_COOKIE_PATH: '/',
}).AUTH_REFRESH_COOKIE_NAME,
).toBe('__Host-richkris_refresh');
});

it('maps an explicit SameSite and Domain through the configuration factory', () => {
const previous = {
NODE_ENV: process.env.NODE_ENV,
AUTH_REFRESH_COOKIE_SAMESITE: process.env.AUTH_REFRESH_COOKIE_SAMESITE,
AUTH_REFRESH_COOKIE_DOMAIN: process.env.AUTH_REFRESH_COOKIE_DOMAIN,
AUTH_REFRESH_COOKIE_SECURE: process.env.AUTH_REFRESH_COOKIE_SECURE,
};
process.env.NODE_ENV = 'development';
process.env.AUTH_REFRESH_COOKIE_SAMESITE = 'strict';
process.env.AUTH_REFRESH_COOKIE_DOMAIN = 'localhost';
process.env.AUTH_REFRESH_COOKIE_SECURE = 'true';
try {
const mapped = configuration().auth.refreshCookie;
expect(mapped.sameSite).toBe('strict');
expect(mapped.domain).toBe('localhost');
expect(mapped.secure).toBe(true);
} finally {
for (const [key, value] of Object.entries(previous)) {
if (value === undefined) delete process.env[key];
else process.env[key] = value;
}
}
});
});