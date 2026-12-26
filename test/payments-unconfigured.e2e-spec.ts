import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { getStorageToken } from '@nestjs/throttler';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { AccountStatus } from '../src/common/enums/account-status.enum';
import { MembershipPaymentStatus } from '../src/payments/enums/membership-payment-status.enum';
import { PaymentStatus } from '../src/payments/enums/payment-status.enum';
import { PaymentType } from '../src/payments/enums/payment-type.enum';

jest.setTimeout(60_000);

const PASSWORD = 'Str0ng!Passw0rd#2026';
const API = '/api/v1';

/**
 * Production default: no payment provider is configured. Initiation records a
 * pending payment but offers no checkout; verification, webhooks and refunds
 * are disabled so no membership can be activated.
 */
describe('Payments with the unconfigured provider (e2e)', () => {
  let app: INestApplication;
  let mongo: MongoMemoryServer;
  let paymentModel: mongoose.Model<Record<string, unknown>>;
  let memberModel: mongoose.Model<Record<string, unknown>>;
  let sessionModel: mongoose.Model<Record<string, unknown>>;
  let eventModel: mongoose.Model<Record<string, unknown>>;

  const http = (): ReturnType<typeof request> => request(app.getHttpServer());

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongo.getUri('richkris_payments_unconfigured_test');
    process.env.MONGODB_RETRY_ATTEMPTS = '0';
    process.env.AUTH_ARGON2_MEMORY_KIB = '8192';
    process.env.AUTH_ARGON2_TIME_COST = '2';
    process.env.RATE_LIMIT_LIMIT = '10000';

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

    paymentModel = app.get(getModelToken('Payment'));
    memberModel = app.get(getModelToken('Member'));
    sessionModel = app.get(getModelToken('RefreshSession'));
    eventModel = app.get(getModelToken('PaymentEvent'));
    await Promise.all([
      paymentModel.syncIndexes(),
      memberModel.syncIndexes(),
      sessionModel.syncIndexes(),
      eventModel.syncIndexes(),
    ]);
  });

  afterEach(async () => {
    await Promise.all([
      paymentModel.deleteMany({}),
      memberModel.deleteMany({}),
      sessionModel.deleteMany({}),
      eventModel.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await app.close();
    await mongoose.disconnect();
    await mongo.stop();
  });

  it('registers an unpaid member with a pending USD 30 payment and no checkout URL', async () => {
    const response = await http()
      .post(`${API}/auth/register`)
      .send({ firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com', password: PASSWORD })
      .expect(201);

    expect(response.body.data.payment).toMatchObject({
      providerConfigured: false,
      checkoutUrl: null,
      payment: {
        amountMinor: 3000,
        currency: 'USD',
        paymentType: PaymentType.MembershipRegistration,
        status: PaymentStatus.Pending,
        provider: 'unconfigured',
      },
    });
    const doc = await memberModel.findOne({ memberId: response.body.data.member.memberId }).lean().exec();
    expect(doc?.membershipPaymentStatus).toBe(MembershipPaymentStatus.PaymentPending);
  });

  it('keeps verification and webhooks disabled until a provider is configured', async () => {
    const registration = await http()
      .post(`${API}/auth/register`)
      .send({ firstName: 'Ada', lastName: 'Lovelace', email: 'ada2@example.com', password: PASSWORD })
      .expect(201);
    const reference = registration.body.data.payment.payment.reference as string;
    const login = await http()
      .post(`${API}/auth/login`)
      .send({ email: 'ada2@example.com', password: PASSWORD })
      .expect(200);
    const token = login.body.data.tokens.accessToken as string;

    const verify = await http()
      .post(`${API}/payments/me/${reference}/verify`)
      .set('Authorization', `Bearer ${token}`)
      .expect(503);
    expect(verify.body.error.code).toBe('PAYMENT_PROVIDER_NOT_CONFIGURED');

    const webhook = await http()
      .post(`${API}/payments/webhooks/unconfigured`)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ paymentReference: reference, status: 'SUCCEEDED' }))
      .expect(404);
    expect(webhook.body.error.code).toBe('PAYMENT_WEBHOOKS_DISABLED');

    const payment = await paymentModel.findOne({ reference }).lean().exec();
    expect(payment?.status).toBe(PaymentStatus.Pending);
    expect(await eventModel.countDocuments({})).toBe(0);
    const doc = await memberModel.findOne({ email: 'ada2@example.com' }).lean().exec();
    expect(doc?.membershipPaymentStatus).toBe(MembershipPaymentStatus.PaymentPending);
    expect(doc?.status).toBe(AccountStatus.PendingVerification);
  });
});