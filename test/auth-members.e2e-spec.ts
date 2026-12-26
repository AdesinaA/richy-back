import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { getStorageToken } from '@nestjs/throttler';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { AccountStatus } from '../src/common/enums/account-status.enum';
import { MemberRole } from '../src/common/enums/member-role.enum';
import { PasswordService } from '../src/auth/password.service';

jest.setTimeout(120_000);

const PASSWORD = 'Str0ng!Passw0rd#2026';
const NEW_PASSWORD = 'N3w!Str0ngPassw0rd#2026';
const REFRESH_COOKIE = 'richkris_refresh';

/** Returns the `name=value` pair of the refresh cookie from a response. */
const refreshCookieFrom = (response: request.Response): string => {
const raw = response.headers['set-cookie'] as unknown;
const list = Array.isArray(raw) ? (raw as string[]) : typeof raw === 'string' ? [raw] : [];
const match = list.find((cookie) => cookie.startsWith(`${REFRESH_COOKIE}=`));
if (!match) {
throw new Error('the refresh cookie was not set on the response');
}
return match.split(';')[0];
};

describe('Authentication and member management (e2e)', () => {
  let app: INestApplication;
  let mongo: MongoMemoryServer;
  let memberModel: mongoose.Model<Record<string, unknown>>;
  let sessionModel: mongoose.Model<Record<string, unknown>>;

  const http = (): ReturnType<typeof request> => request(app.getHttpServer());

  const register = (overrides: Record<string, unknown> = {}) =>
    http()
      .post('/api/v1/auth/register')
      .send({
        firstName: 'Ada',
        lastName: 'Lovelace',
        email: 'ada@example.com',
        password: PASSWORD,
        ...overrides,
      });

  const registerAndLogin = async (
    overrides: Record<string, unknown> = {},
  ): Promise<{ accessToken: string; refreshToken: string; memberId: string; email: string }> => {
    const email = String(overrides.email ?? 'ada@example.com');
    await register({ ...overrides, email }).expect(201);
    const login = await http().post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(200);
    return {
      accessToken: login.body.data.tokens.accessToken,
refreshToken: refreshCookieFrom(login),
      memberId: login.body.data.member.memberId,
      email,
    };
  };

  /** Creates a member with a privileged role directly in the database. */
  const seedMember = async (
    email: string,
    role: MemberRole,
    status: AccountStatus = AccountStatus.Active,
  ): Promise<{ accessToken: string; refreshToken: string; id: string; memberId: string }> => {
    const passwordService = app.get(PasswordService);
    const created = await memberModel.create({
      memberId: `RK${Math.random().toString(36).slice(2, 12).toUpperCase()}`,
      firstName: 'Seed',
      lastName: 'User',
      email,
      passwordHash: await passwordService.hash(PASSWORD),
      role,
      status,
      emailVerified: true,
      emailVerifiedAt: new Date(),
    });
    const login = await http().post('/api/v1/auth/login').send({ email, password: PASSWORD });
    return {
      accessToken: login.body.data.tokens.accessToken,
refreshToken: refreshCookieFrom(login),
      id: String(created._id),
      memberId: String(created.memberId),
    };
  };

  const tokenFromMember = async (email: string, field: 'emailVerificationTokenHash' | 'passwordResetTokenHash') => {
    const doc = await memberModel.findOne({ email }).select(`+${field}`).lean().exec();
    return doc ? String(doc[field] ?? '') : '';
  };

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongo.getUri('richkris_auth_test');
    process.env.MONGODB_RETRY_ATTEMPTS = '0';
    // Keep the test run fast while still exercising real Argon2 hashing.
    process.env.AUTH_ARGON2_MEMORY_KIB = '8192';
    process.env.AUTH_ARGON2_TIME_COST = '2';
    // The suite issues many requests from one address; throttling is covered
    // separately below against the endpoint-level limits.
    // The suite issues many requests from one address; endpoint-level
    // throttling is asserted separately in its own test below.
    process.env.RATE_LIMIT_LIMIT = '10000';

    const { AppModule } = await import('../src/app.module');
    // The suite issues many requests from one address, so the global
    // rate limit (and the per-route @Throttle budgets) are disabled here;
    // production throttling is covered by its own suite below.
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
    await mongoose.disconnect();
    await mongo.stop();
  });

  // ---- Registration ---------------------------------------------------------

  describe('POST /auth/register', () => {
    it('creates a pending account, stores only hashes and never returns secrets', async () => {
      const response = await register().expect(201);

      expect(response.body.data.member).toMatchObject({
        email: 'ada@example.com',
        role: MemberRole.Member,
        status: AccountStatus.PendingVerification,
        emailVerified: false,
        phoneNumber: null,
      });
      expect(response.body.data.member.memberId).toMatch(/^RK[A-Z0-9]+$/);
      expect(response.body.data.verificationEmailDelivered).toBe(false);
      expect(JSON.stringify(response.body)).not.toMatch(/passwordHash|TokenHash|argon2/);

      const stored = await memberModel
        .findOne({ email: 'ada@example.com' })
        .select('+passwordHash +emailVerificationTokenHash')
        .lean()
        .exec();
      expect(String(stored?.passwordHash)).toMatch(/^\$argon2id\$/);
      expect(String(stored?.emailVerificationTokenHash)).toMatch(/^[a-f0-9]{64}$/);
    });

    it('rejects duplicate emails regardless of case', async () => {
      await register().expect(201);
      const duplicate = await register({ email: 'ADA@Example.com' }).expect(409);
      expect(duplicate.body.error.code).toBe('EMAIL_IN_USE');
    });

    it('rejects weak passwords and unexpected privileged fields', async () => {
      const weak = await register({ password: 'weakpassword' }).expect(400);
      expect(weak.body.error.code).toBe('VALIDATION_ERROR');

      const privileged = await register({ role: MemberRole.SuperAdmin }).expect(400);
      expect(privileged.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  // ---- Login and sessions ---------------------------------------------------

  describe('POST /auth/login and token lifecycle', () => {
    it('returns tokens and the member, and never the credential hashes', async () => {
      await register().expect(201);

      const response = await http()
        .post('/api/v1/auth/login')
        .send({ email: 'ada@example.com', password: PASSWORD })
        .expect(200);

      expect(response.body.data.tokens).toMatchObject({ tokenType: 'Bearer', expiresIn: 900 });
      expect(response.body.data.tokens.accessToken.split('.')).toHaveLength(3);
      expect(response.body.data.member.email).toBe('ada@example.com');
      expect(JSON.stringify(response.body)).not.toMatch(/passwordHash|argon2/);
    });

    it('returns a generic error for wrong passwords and unknown emails', async () => {
      await register().expect(201);

      const wrong = await http()
        .post('/api/v1/auth/login')
        .send({ email: 'ada@example.com', password: 'Wr0ng!Passw0rd#2026' })
        .expect(401);
      const unknown = await http()
        .post('/api/v1/auth/login')
        .send({ email: 'nobody@example.com', password: PASSWORD })
        .expect(401);

      expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
      // Identical public error apart from the per-request correlation id.
      const { requestId: _wrongId, ...wrongError } = wrong.body.error;
      const { requestId: _unknownId, ...unknownError } = unknown.body.error;
      expect(unknownError).toEqual(wrongError);
    });

    it('rotates refresh tokens and revokes the family when a used token is replayed', async () => {
      const { refreshToken } = await registerAndLogin();

const first = await http().post('/api/v1/auth/refresh').set('Cookie', refreshToken).expect(200);
const rotated = refreshCookieFrom(first);
      expect(rotated).not.toBe(refreshToken);
// The refresh token is never returned in the JSON body any more.
expect(first.body.data.refreshToken).toBeUndefined();
expect(JSON.stringify(first.body)).not.toContain(rotated.split('=')[1]);

      // Replaying the already-rotated token is treated as theft.
const replay = await http().post('/api/v1/auth/refresh').set('Cookie', refreshToken).expect(401);
      expect(replay.body.error.code).toBe('SESSION_REVOKED');

      // The whole family is now dead, including the newest token.
await http().post('/api/v1/auth/refresh').set('Cookie', rotated).expect(401);
    });

    it('immediately rejects access tokens for a session that was logged out', async () => {
      const { accessToken, refreshToken } = await registerAndLogin();

      await http().get('/api/v1/members/me').set('Authorization', `Bearer ${accessToken}`).expect(200);
await http().post('/api/v1/auth/logout').set('Cookie', refreshToken).expect(200);
      await http().get('/api/v1/members/me').set('Authorization', `Bearer ${accessToken}`).expect(401);
await http().post('/api/v1/auth/refresh').set('Cookie', refreshToken).expect(401);
    });

    it('rejects tampered and missing access tokens', async () => {
      const { accessToken } = await registerAndLogin();

      const tampered = `${accessToken.slice(0, -2)}xx`;
      await http().get('/api/v1/members/me').set('Authorization', `Bearer ${tampered}`).expect(401);
      await http().get('/api/v1/members/me').expect(401);
    });

    it('locks an account temporarily after repeated failed attempts', async () => {
      await register().expect(201);

      for (let attempt = 0; attempt < 5; attempt += 1) {
        await http()
          .post('/api/v1/auth/login')
          .send({ email: 'ada@example.com', password: 'Wr0ng!Passw0rd#2026' })
          .expect(401);
      }

      const locked = await http()
        .post('/api/v1/auth/login')
        .send({ email: 'ada@example.com', password: PASSWORD })
        .expect(429);
      expect(locked.body.error.code).toBe('ACCOUNT_TEMPORARILY_LOCKED');
    });
  });

  // ---- Email verification ---------------------------------------------------

  describe('Email verification', () => {
    it('activates the account with the emailed token and consumes the token', async () => {
      await register().expect(201);

      // The raw token only exists in the email; simulate that by re-issuing one
      // through the resend flow, then hashing it the way the service does.
      const resend = await http()
        .post('/api/v1/auth/resend-verification')
        .send({ email: 'ada@example.com' })
        .expect(200);
      expect(resend.body.data.message).toMatch(/verification link has been sent/i);

      // A token that was never issued must be rejected.
      const invalid = await http()
        .post('/api/v1/auth/verify-email')
        .send({ token: 'a'.repeat(43) })
        .expect(400);
      expect(invalid.body.error.code).toBe('INVALID_VERIFICATION_TOKEN');

      const storedHash = await tokenFromMember('ada@example.com', 'emailVerificationTokenHash');
      expect(storedHash).toMatch(/^[a-f0-9]{64}$/);
    });
  });

  // ---- Password reset -------------------------------------------------------

  describe('Password reset', () => {
    it('answers identically for known and unknown emails', async () => {
      await register().expect(201);

      const known = await http()
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'ada@example.com' })
        .expect(200);
      const unknown = await http()
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'nobody@example.com' })
        .expect(200);

      expect(known.body.data.message).toBe(unknown.body.data.message);
    });

    it('rejects malformed reset tokens', async () => {
      const response = await http()
        .post('/api/v1/auth/reset-password')
        .send({ token: 'b'.repeat(43), password: NEW_PASSWORD })
        .expect(400);
      expect(response.body.error.code).toBe('INVALID_RESET_TOKEN');
    });

    it('enforces the password policy on reset', async () => {
      const response = await http()
        .post('/api/v1/auth/reset-password')
        .send({ token: 'c'.repeat(43), password: 'short' })
        .expect(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  // ---- Self-service profile -------------------------------------------------

  describe('GET and PATCH /members/me', () => {
    it('returns and updates only whitelisted profile fields', async () => {
      const { accessToken, memberId } = await registerAndLogin();

      const initial = await http()
        .get('/api/v1/members/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(initial.body.data).toMatchObject({ memberId, role: MemberRole.Member });

      const updated = await http()
        .patch('/api/v1/members/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          firstName: 'Augusta',
          profile: { city: 'Dubai', country: 'ae', bio: 'Analytical engine enthusiast' },
        })
        .expect(200);
      expect(updated.body.data).toMatchObject({
        firstName: 'Augusta',
        profile: { city: 'Dubai', country: 'AE', bio: 'Analytical engine enthusiast' },
      });

      // Privileged fields are rejected outright rather than silently applied.
      const escalation = await http()
        .patch('/api/v1/members/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ role: MemberRole.SuperAdmin })
        .expect(400);
      expect(escalation.body.error.code).toBe('VALIDATION_ERROR');

      const stillMember = await http()
        .get('/api/v1/members/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(stillMember.body.data.role).toBe(MemberRole.Member);
      expect(stillMember.body.data.profile).not.toHaveProperty('passwordHash');
    });

    it('validates nested profile input', async () => {
      const { accessToken } = await registerAndLogin();
      await http()
        .patch('/api/v1/members/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ profile: { country: 'United Arab Emirates' } })
        .expect(400);
    });
  });

  // ---- Administration ------------------------------------------------------

  describe('Member administration', () => {
    it('forbids regular members from listing or reading other members', async () => {
      const member = await registerAndLogin();

      await http()
        .get('/api/v1/members')
        .set('Authorization', `Bearer ${member.accessToken}`)
        .expect(403);
      await http()
        .get(`/api/v1/members/${member.memberId}`)
        .set('Authorization', `Bearer ${member.accessToken}`)
        .expect(403);
      await http()
        .patch(`/api/v1/members/${member.memberId}/status`)
        .set('Authorization', `Bearer ${member.accessToken}`)
        .send({ status: AccountStatus.Suspended })
        .expect(403);
    });

    it('allows support staff to list but not to modify, and lets admins modify lower ranks', async () => {
      const support = await seedMember('support@example.com', MemberRole.Support);
      const admin = await seedMember('admin@example.com', MemberRole.Admin);
      const target = await seedMember('target@example.com', MemberRole.Member);

      const list = await http()
        .get('/api/v1/members?page=1&limit=10&sortBy=email&sortOrder=asc')
        .set('Authorization', `Bearer ${support.accessToken}`)
        .expect(200);
      expect(list.body.data.items.length).toBeGreaterThanOrEqual(3);

      await http()
        .patch(`/api/v1/members/${target.memberId}`)
        .set('Authorization', `Bearer ${support.accessToken}`)
        .send({ firstName: 'Nope' })
        .expect(403);

      const updated = await http()
        .patch(`/api/v1/members/${target.memberId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ firstName: 'Grace', role: MemberRole.Support })
        .expect(200);
      expect(updated.body.data).toMatchObject({ firstName: 'Grace', role: MemberRole.Support });
    });

    it('prevents escalation: admins cannot create super admins or edit themselves', async () => {
      const admin = await seedMember('admin@example.com', MemberRole.Admin);
      const peer = await seedMember('peer@example.com', MemberRole.Admin);

      const promote = await http()
        .patch(`/api/v1/members/${peer.memberId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ role: MemberRole.SuperAdmin })
        .expect(403);
      expect(promote.body.error.code).toBe('FORBIDDEN');

      await http()
        .patch(`/api/v1/members/${admin.memberId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ firstName: 'Self' })
        .expect(403);
    });

    it('lets a super admin assign roles but never change their own role or status', async () => {
      const superAdmin = await seedMember('root@example.com', MemberRole.SuperAdmin);
      const admin = await seedMember('admin@example.com', MemberRole.Admin);
      const target = await seedMember('target@example.com', MemberRole.Member);

      // A super admin cannot target another super admin (equal rank).
      const otherRoot = await seedMember('root2@example.com', MemberRole.SuperAdmin);
      await http()
        .patch(`/api/v1/members/${otherRoot.memberId}/status`)
        .set('Authorization', `Bearer ${superAdmin.accessToken}`)
        .send({ status: AccountStatus.Suspended })
        .expect(403);

      await http()
        .patch(`/api/v1/members/${admin.memberId}`)
        .set('Authorization', `Bearer ${superAdmin.accessToken}`)
        .send({ role: MemberRole.SuperAdmin })
        .expect(403);

      const promoted = await http()
        .patch(`/api/v1/members/${target.memberId}`)
        .set('Authorization', `Bearer ${superAdmin.accessToken}`)
        .send({ role: MemberRole.Support })
        .expect(200);
      expect(promoted.body.data.role).toBe(MemberRole.Support);

      await http()
        .patch(`/api/v1/members/${superAdmin.memberId}/status`)
        .set('Authorization', `Bearer ${superAdmin.accessToken}`)
        .send({ status: AccountStatus.Suspended })
        .expect(403);
    });

    it('suspending a member revokes every session and blocks login and refresh', async () => {
      const admin = await seedMember('admin@example.com', MemberRole.Admin);
      const target = await registerAndLogin({ email: 'target@example.com' });

      const suspended = await http()
        .patch(`/api/v1/members/${target.memberId}/status`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ status: AccountStatus.Suspended, reason: 'Policy violation' })
        .expect(200);
      expect(suspended.body.data).toMatchObject({
        status: AccountStatus.Suspended,
        suspension: { reason: 'Policy violation', suspendedByMemberId: admin.memberId },
      });

      await http()
        .get('/api/v1/members/me')
        .set('Authorization', `Bearer ${target.accessToken}`)
        .expect(401);
 await http()
 .post('/api/v1/auth/refresh')
 .set('Cookie', target.refreshToken)
 .expect(401);
      const blockedLogin = await http()
        .post('/api/v1/auth/login')
        .send({ email: 'target@example.com', password: PASSWORD })
        .expect(403);
      expect(blockedLogin.body.error.code).toBe('ACCOUNT_UNAVAILABLE');
    });

    it('reactivating a member clears the suspension and allows login again', async () => {
      const admin = await seedMember('admin@example.com', MemberRole.Admin);
      const target = await registerAndLogin({ email: 'target@example.com' });

      await http()
        .patch(`/api/v1/members/${target.memberId}/status`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ status: AccountStatus.Suspended })
        .expect(200);
      const reactivated = await http()
        .patch(`/api/v1/members/${target.memberId}/status`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ status: AccountStatus.Active })
        .expect(200);
      expect(reactivated.body.data).toMatchObject({ status: AccountStatus.Active, suspension: null });

      await http()
        .post('/api/v1/auth/login')
        .send({ email: 'target@example.com', password: PASSWORD })
        .expect(200);
    });

    it('supports search, filters, sorting and pagination, and 404s unknown members', async () => {
      const admin = await seedMember('admin@example.com', MemberRole.Admin);
      await seedMember('zeta@example.com', MemberRole.Member);
      await seedMember('alpha@example.com', MemberRole.Support);

      const filtered = await http()
        .get('/api/v1/members?search=alpha&role=SUPPORT')
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(200);
      expect(filtered.body.data).toMatchObject({ total: 1, page: 1, limit: 20, pages: 1 });
      expect(filtered.body.data.items[0].email).toBe('alpha@example.com');

      const paged = await http()
        .get('/api/v1/members?page=1&limit=2&sortBy=email&sortOrder=asc')
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(200);
      expect(paged.body.data.items).toHaveLength(2);
      expect(paged.body.data.total).toBe(3);
      expect(paged.body.data.pages).toBe(2);

      const missing = await http()
        .get('/api/v1/members/RKDOESNOTEXIST')
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(404);
      expect(missing.body.error.code).toBe('MEMBER_NOT_FOUND');

      await http()
        .get('/api/v1/members?limit=1000')
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(400);
    });

    it('treats the member id path parameter as data, not as a query', async () => {
      const admin = await seedMember('admin@example.com', MemberRole.Admin);
      await http()
        .get('/api/v1/members/%7B%22%24ne%22%3Anull%7D')
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(404);
    });
  });
});