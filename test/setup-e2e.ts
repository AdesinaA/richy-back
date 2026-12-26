/**
 * Baseline environment for e2e tests. Individual suites override the values
 * they need before the application module is imported.
 */
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.APP_NAME = 'richkris-api';
process.env.APP_VERSION = '0.1.0-test';
process.env.CORS_ORIGINS = 'http://localhost:3000';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27099/richkris_test';
process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS = '200';
process.env.MONGODB_RETRY_ATTEMPTS = '0';
process.env.MONGODB_RETRY_DELAY_MS = '100';

// Phase 2 authentication — test-only secrets so no real value is ever required.
process.env.AUTH_JWT_SECRET = 'test-jwt-secret-that-is-at-least-32-characters-long';
process.env.AUTH_TOKEN_PEPPER = 'test-token-pepper-that-is-at-least-32-characters-long';
// Minimum permitted Argon2 cost for tests: fast enough for CI, still validated.
process.env.AUTH_ARGON2_MEMORY_KIB = '8192';
process.env.AUTH_ARGON2_TIME_COST = '2';
process.env.EMAIL_PROVIDER = 'resend';
process.env.RESEND_API_KEY = 're_test_key';
process.env.APP_PUBLIC_URL = 'http://localhost:3000';