import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { getStorageToken } from '@nestjs/throttler';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { configureApp } from '../src/app.setup';

jest.setTimeout(120_000);

const PASSWORD = 'Str0ng!Passw0rd#2026';
const COOKIE = 'richkris_refresh';
const FRONTEND_ORIGIN = 'http://localhost:3000';

/**
 * Phase 11.6.2: the refresh token is delivered exclusively through an HttpOnly
 * cookie. These tests exercise the full HTTP cookie flow plus the Origin
 * allowlist that backs CSRF protection.
 */
describe('HttpOnly refresh-token cookie flow (e2e)', () => {
let app: INestApplication;
let mongo: MongoMemoryServer;
let memberModel: mongoose.Model<Record<string, unknown>>;
let sessionModel: mongoose.Model<Record<string, unknown>>;

const http = (): ReturnType<typeof request> => request(app.getHttpServer());

const setCookieHeaders = (response: request.Response): string[] => {
const raw = response.headers['set-cookie'] as unknown;
if (Array.isArray(raw)) return raw as string[];
return typeof raw === 'string' ? [raw] : [];
};

const refreshCookie = (response: request.Response): string => {
const header = setCookieHeaders(response).find((cookie) => cookie.startsWith(`${COOKIE}=`));
if (!header) throw new Error('refresh cookie missing from Set-Cookie');
return header;
};

const cookiePair = (response: request.Response): string => refreshCookie(response).split(';')[0];

const createMemberAndLogin = async () => {
await http()
.post('/api/v1/auth/register')
.send({ firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', password: PASSWORD })
.expect(201);
return http()
.post('/api/v1/auth/login')
.send({ email: 'ada@example.com', password: PASSWORD })
.expect(200);
};

beforeAll(async () => {
mongo = await MongoMemoryServer.create();
process.env.MONGODB_URI = mongo.getUri('richkris_cookie_test');
process.env.MONGODB_RETRY_ATTEMPTS = '0';
process.env.AUTH_ARGON2_MEMORY_KIB = '8192';
process.env.AUTH_ARGON2_TIME_COST = '2';
process.env.RATE_LIMIT_LIMIT = '10000';
process.env.CORS_ORIGINS = FRONTEND_ORIGIN;
process.env.AUTH_REFRESH_COOKIE_SECURE = 'true';

const { AppModule } = await import('../src/app.module');
const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
.overrideProvider(getStorageToken())
.useValue({
increment: async () => ({ totalHits: 1, timeToExpire: 60, isBlocked: false, timeToBlockExpire: 0 }),
})
.compile();
app = moduleRef.createNestApplication({ bodyParser: false });
configureApp(app);
await app.init();

memberModel = app.get<mongoose.Model<Record<string, unknown>>>(getModelToken('Member'));
sessionModel = app.get<mongoose.Model<Record<string, unknown>>>(getModelToken('RefreshSession'));
await Promise.all([memberModel.syncIndexes(), sessionModel.syncIndexes()]);
});

afterEach(async () => {
await Promise.all([memberModel.deleteMany({}), sessionModel.deleteMany({})]);
});

afterAll(async () => {
await app.close();
await mongo.stop();
});

it('login sets an HttpOnly, Secure, SameSite=Lax, path-scoped cookie and no refresh token in JSON', async () => {
const response = await createMemberAndLogin();

const header = refreshCookie(response);
const value = cookiePair(response).slice(`${COOKIE}=`.length);
expect(header).toMatch(/HttpOnly/i);
expect(header).toMatch(/Secure/i);
expect(header).toMatch(/SameSite=Lax/i);
expect(header).toMatch(/Path=\/api\/v1\/auth/i);
expect(header).not.toMatch(/Domain=/i);
expect(header).toMatch(/Max-Age=2592000/i);

// The token is in the cookie and nowhere in the JSON envelope or headers.
expect(response.body.data.tokens).not.toHaveProperty('refreshToken');
expect(JSON.stringify(response.body)).not.toContain(value);
// Only the Set-Cookie header carries the token; no other header or body does.
const { 'set-cookie': _setCookie, ...otherHeaders } = response.headers;
expect(JSON.stringify(otherHeaders)).not.toContain(value);
expect(response.body.data.tokens.accessToken).toEqual(expect.any(String));
});

it('a missing cookie cannot refresh', async () => {
await createMemberAndLogin();
const response = await http().post('/api/v1/auth/refresh').expect(401);
expect(response.body.error.code).toBe('INVALID_REFRESH_TOKEN');
});

it('rotates the cookie, replaces it, and rejects the previous token', async () => {
const login = await createMemberAndLogin();
const first = cookiePair(login);
const firstValue = first.slice(`${COOKIE}=`.length);

const rotated = await http()
.post('/api/v1/auth/refresh')
.set('Cookie', first)
.set('Origin', FRONTEND_ORIGIN)
.expect(200);

const second = cookiePair(rotated);
expect(second).not.toBe(first);
expect(refreshCookie(rotated)).toMatch(/HttpOnly/i);
expect(rotated.body.data.accessToken).toEqual(expect.any(String));
expect(rotated.body.data).not.toHaveProperty('refreshToken');
expect(JSON.stringify(rotated.body)).not.toContain(second.slice(`${COOKIE}=`.length));

// Reuse of the rotated token revokes the whole family.
const replay = await http().post('/api/v1/auth/refresh').set('Cookie', first).expect(401);
expect(replay.body.error.code).toBe('SESSION_REVOKED');
expect(JSON.stringify(replay.body)).not.toContain(firstValue);

await http().post('/api/v1/auth/refresh').set('Cookie', second).expect(401);
});

it('rejects an expired or malformed cookie', async () => {
await createMemberAndLogin();
await http().post('/api/v1/auth/refresh').set('Cookie', `${COOKIE}=not-a-real-token-at-all-xxxx`).expect(401);
await http().post('/api/v1/auth/refresh').set('Cookie', 'other=1').expect(401);
});

it('logout revokes the session and clears the cookie with matching attributes', async () => {
const login = await createMemberAndLogin();
const cookie = cookiePair(login);

const logout = await http()
.post('/api/v1/auth/logout')
.set('Cookie', cookie)
.set('Origin', FRONTEND_ORIGIN)
.expect(200);
expect(logout.body.data.message).toBe('Session terminated');

const cleared = refreshCookie(logout);
expect(cleared).toMatch(new RegExp(`^${COOKIE}=;`));
expect(cleared).toMatch(/Path=\/api\/v1\/auth/i);
expect(cleared).toMatch(/HttpOnly/i);
expect(cleared).not.toMatch(/Domain=/i);
expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/i);

// The revoked session can no longer refresh, even with the original cookie.
await http().post('/api/v1/auth/refresh').set('Cookie', cookie).expect(401);
});

it('clears the refresh cookie after a rejected refresh', async () => {
const login = await createMemberAndLogin();
const cookie = cookiePair(login);
await http().post('/api/v1/auth/logout').set('Cookie', cookie).expect(200);

const rejected = await http().post('/api/v1/auth/refresh').set('Cookie', cookie).expect(401);
expect(refreshCookie(rejected)).toMatch(new RegExp(`^${COOKIE}=;`));
});

it('rejects cookie-authenticated requests from an untrusted origin', async () => {
const login = await createMemberAndLogin();
const cookie = cookiePair(login);

const evil = await http()
.post('/api/v1/auth/refresh')
.set('Cookie', cookie)
.set('Origin', 'https://evil.example')
.expect(403);
expect(evil.body.error.code).toBe('FORBIDDEN_ORIGIN');

const evilLogout = await http()
.post('/api/v1/auth/logout')
.set('Cookie', cookie)
.set('Origin', 'https://evil.example')
.expect(403);
expect(evilLogout.body.error.code).toBe('FORBIDDEN_ORIGIN');

// The legitimate cookie is still usable: the rejected calls did not rotate it.
await http().post('/api/v1/auth/refresh').set('Cookie', cookie).set('Origin', FRONTEND_ORIGIN).expect(200);
});

it('permits credentialed CORS only for the configured frontend origin', async () => {
const allowed = await http()
.options('/api/v1/auth/refresh')
.set('Origin', FRONTEND_ORIGIN)
.set('Access-Control-Request-Method', 'POST')
.expect(204);
expect(allowed.headers['access-control-allow-origin']).toBe(FRONTEND_ORIGIN);
expect(allowed.headers['access-control-allow-credentials']).toBe('true');

const untrusted = await http()
.options('/api/v1/auth/refresh')
.set('Origin', 'https://evil.example')
.set('Access-Control-Request-Method', 'POST');
expect(untrusted.headers['access-control-allow-origin']).toBeUndefined();
});

it('keeps the bearer-token API unchanged: access tokens still authorise /members/me', async () => {
const login = await createMemberAndLogin();
const accessToken = login.body.data.tokens.accessToken as string;
const profile = await http().get('/api/v1/members/me').set('Authorization', `Bearer ${accessToken}`).expect(200);
expect(profile.body.data.email).toBe('ada@example.com');
});
});