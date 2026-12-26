import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { getStorageToken } from '@nestjs/throttler';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { PasswordService } from '../src/auth/password.service';
import { AccountStatus } from '../src/common/enums/account-status.enum';
import { MemberRole } from '../src/common/enums/member-role.enum';
import { InvestmentPackagesSeeder } from '../src/investments/investment-packages.seeder';
import { MembershipPaymentStatus } from '../src/payments/enums/membership-payment-status.enum';
import { PaymentStatus } from '../src/payments/enums/payment-status.enum';

jest.setTimeout(60_000);

const PASSWORD = 'Str0ng!Passw0rd#2026';
const API = '/api/v1';

/**
 * Production default: `PAYMENT_PROVIDER=unconfigured`. An investment can be
 * recorded as PENDING_PAYMENT, but no endpoint can activate it: verification
 * is unavailable, so nothing pretends an investment has been paid.
 */
describe('Investments with the unconfigured provider (e2e)', () => {
  let app: INestApplication;
  let mongo: MongoMemoryReplSet;
  let memberModel: mongoose.Model<Record<string, unknown>>;
  let sessionModel: mongoose.Model<Record<string, unknown>>;
  let investmentModel: mongoose.Model<Record<string, unknown>>;
  let investmentEventModel: mongoose.Model<Record<string, unknown>>;
  let packageModel: mongoose.Model<Record<string, unknown>>;

  const http = (): ReturnType<typeof request> => request(app.getHttpServer());

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    process.env.MONGODB_URI = mongo.getUri('richkris_investments_unconfigured_test');
    process.env.MONGODB_RETRY_ATTEMPTS = '0';
    process.env.AUTH_ARGON2_MEMORY_KIB = '8192';
    process.env.AUTH_ARGON2_TIME_COST = '2';
    process.env.RATE_LIMIT_LIMIT = '10000';
    process.env.PAYMENT_PROVIDER = 'unconfigured';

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

    memberModel = app.get(getModelToken('Member'));
    sessionModel = app.get(getModelToken('RefreshSession'));
    investmentModel = app.get(getModelToken('Investment'));
    investmentEventModel = app.get(getModelToken('InvestmentEvent'));
    packageModel = app.get(getModelToken('InvestmentPackage'));
    await Promise.all([
      memberModel.syncIndexes(),
      sessionModel.syncIndexes(),
      investmentModel.syncIndexes(),
      investmentEventModel.syncIndexes(),
      packageModel.syncIndexes(),
    ]);
    await app.get(InvestmentPackagesSeeder).seed();
  });

  afterEach(async () => {
    await Promise.all([
      memberModel.deleteMany({}),
      sessionModel.deleteMany({}),
      investmentModel.deleteMany({}),
      investmentEventModel.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await app.close();
    await mongoose.disconnect();
    await mongo.stop();
  });

  const paidMemberToken = async (): Promise<string> => {
    const passwordService = app.get(PasswordService);
    const email = `paid${Date.now()}${Math.floor(Math.random() * 1000)}@example.com`;
    await memberModel.create({
      memberId: `RK${Math.random().toString(36).slice(2, 12).toUpperCase()}`,
      referralCode: `RF${Math.random().toString(36).slice(2, 12).toUpperCase()}`,
      firstName: 'Paid',
      lastName: 'Member',
      email,
      passwordHash: await passwordService.hash(PASSWORD),
      role: MemberRole.Member,
      status: AccountStatus.Active,
      membershipPaymentStatus: MembershipPaymentStatus.Paid,
      emailVerified: true,
      emailVerifiedAt: new Date(),
    });
    const login = await http().post(`${API}/auth/login`).send({ email, password: PASSWORD }).expect(200);
    return login.body.data.tokens.accessToken as string;
  };

  it('records a PENDING_PAYMENT investment with no checkout and no activation path', async () => {
    const token = await paidMemberToken();
    const created = await http()
      .post(`${API}/investments/me`)
      .set('Authorization', `Bearer ${token}`)
      .send({ packageId: 'PKG-USD-250' })
      .expect(201);
    expect(created.body.data.providerConfigured).toBe(false);
    expect(created.body.data.checkoutUrl).toBeNull();
    expect(created.body.data.investment.status).toBe('PENDING_PAYMENT');
    expect(created.body.data.payment.status).toBe(PaymentStatus.Pending);

    const paymentReference = created.body.data.payment.reference as string;
    const verify = await http()
      .post(`${API}/payments/me/${paymentReference}/verify`)
      .set('Authorization', `Bearer ${token}`)
      .expect(503);
    expect(verify.body.error.code).toBe('PAYMENT_PROVIDER_NOT_CONFIGURED');

    const detail = await http()
      .get(`${API}/investments/me/${created.body.data.investment.reference}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(detail.body.data.status).toBe('PENDING_PAYMENT');
    expect(detail.body.data.activatedAt).toBeNull();
    expect(await investmentEventModel.countDocuments({ action: 'investment.activated' })).toBe(0);
  });

  it('has no endpoint that activates an investment without payment verification', async () => {
    const token = await paidMemberToken();
    const created = await http()
      .post(`${API}/investments/me`)
      .set('Authorization', `Bearer ${token}`)
      .send({ packageId: 'PKG-USD-500' })
      .expect(201);
    const reference = created.body.data.investment.reference as string;

    await http()
      .post(`${API}/investments/me/${reference}/activate`)
      .set('Authorization', `Bearer ${token}`)
      .expect(404);
    await http()
      .patch(`${API}/investments/me/${reference}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'ACTIVE' })
      .expect(404);
    const stored = await investmentModel.findOne({ reference }).lean().exec();
    expect(stored?.status).toBe('PENDING_PAYMENT');
  });
});