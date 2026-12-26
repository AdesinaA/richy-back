import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { AdminBootstrapService } from '../src/admin-bootstrap/admin-bootstrap.service';
import { PASSWORD_PATTERN } from '../src/auth/dto/register.dto';
import { PasswordService } from '../src/auth/password.service';
import { MemberRole } from '../src/common/enums/member-role.enum';

const PASSWORD = 'Str0ng!Passw0rd#2026';
const API = '/api/v1';

/**
 * Phase 10.6 (F-4) — operator-controlled first-administrator bootstrap.
 * Exercises the real service against a real MongoDB instance: there is no
 * HTTP route, the operation runs once, and it is audited.
 */
jest.setTimeout(120_000);

describe('First-administrator bootstrap (e2e)', () => {
  let app: INestApplication;
  let mongo: MongoMemoryServer;
  let memberModel: mongoose.Model<Record<string, unknown>>;
  let auditModel: mongoose.Model<Record<string, unknown>>;
  let bootstrapService: AdminBootstrapService;
  let passwordService: PasswordService;

  const http = () => request(app.getHttpServer());

  const input = {
    email: 'Root.Admin@Example.com',
    password: PASSWORD,
    firstName: 'Root',
    lastName: 'Administrator',
  };

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongo.getUri('richkris_bootstrap_test');
    process.env.MONGODB_RETRY_ATTEMPTS = '0';
    process.env.AUTH_ARGON2_MEMORY_KIB = '8192';
    process.env.AUTH_ARGON2_TIME_COST = '2';
    process.env.RATE_LIMIT_LIMIT = '10000';

    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    configureApp(app);
    await app.init();

    memberModel = app.get(getModelToken('Member'));
    auditModel = app.get(getModelToken('FinancialAuditEvent'));
    bootstrapService = app.get(AdminBootstrapService);
    passwordService = app.get(PasswordService);
    await memberModel.syncIndexes();
  });

  afterEach(async () => {
    await memberModel.deleteMany({});
    await auditModel.deleteMany({});
  });

  afterAll(async () => {
    await app.close();
    await mongoose.disconnect();
    await mongo.stop();
  });

  it('is not reachable over HTTP (no public administrator registration)', async () => {
    await http().post(`${API}/admin/bootstrap`).send(input).expect(404);
    // The registration DTO does not accept a role: privilege escalation by payload is rejected.
    await http()
      .post(`${API}/auth/register`)
      .send({ firstName: 'Test', lastName: 'Member', email: 'escalate@example.com', password: PASSWORD, role: 'SUPER_ADMIN' })
      .expect(400);
    await http()
      .post(`${API}/auth/register`)
      .send({ firstName: 'Test', lastName: 'Member', email: 'plain@example.com', password: PASSWORD })
      .expect(201);
    const created = await memberModel.findOne({ email: 'plain@example.com' }).lean().exec();
    expect(created?.role).toBe(MemberRole.Member);
  });

  it('provisions the first administrator as an active, verified SUPER_ADMIN', async () => {
    const result = await bootstrapService.bootstrap(input);

    const member = await memberModel
      .findOne({ email: 'root.admin@example.com' })
      .select('+passwordHash')
      .lean()
      .exec();
    expect(result).toEqual({ memberId: member?.memberId, email: 'root.admin@example.com' });
    expect(member).toMatchObject({
      role: MemberRole.SuperAdmin,
      status: 'ACTIVE',
      emailVerified: true,
    });
    expect(await passwordService.verify(String(member?.passwordHash), PASSWORD)).toBe(true);

    const event = await auditModel.findOne({ eventType: 'admin.bootstrapped' }).lean().exec();
    expect(event).toMatchObject({
      module: 'auth',
      entityType: 'MEMBER',
      entityReference: result.memberId,
      outcome: 'SUCCESS',
      actorKind: 'SYSTEM',
    });
    expect(JSON.stringify(event)).not.toContain(PASSWORD);
  });

  it('allows the provisioned administrator to authenticate', async () => {
    await bootstrapService.bootstrap(input);
    await http().post(`${API}/auth/login`).send({ email: input.email, password: PASSWORD }).expect(200);
  });

  it('refuses a repeated bootstrap and creates no additional administrator', async () => {
    await bootstrapService.bootstrap(input);

    await expect(
      bootstrapService.bootstrap({ ...input, email: 'second.admin@example.com' }),
    ).rejects.toMatchObject({ code: 'ADMIN_ALREADY_EXISTS' });

    expect(await memberModel.countDocuments({ role: MemberRole.SuperAdmin })).toBe(1);
    expect(await memberModel.countDocuments({})).toBe(1);
  });

  it('rejects invalid credentials without creating a member', async () => {
    await expect(
      bootstrapService.bootstrap({ ...input, password: 'weak' }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(
      bootstrapService.bootstrap({ ...input, email: 'bad-email' }),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(PASSWORD_PATTERN.test('weak')).toBe(false);
    expect(await memberModel.countDocuments({})).toBe(0);
    expect(await auditModel.countDocuments({})).toBe(0);
  });
});