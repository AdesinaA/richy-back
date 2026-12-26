import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { getStorageToken } from '@nestjs/throttler';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { MemberRole } from '../src/common/enums/member-role.enum';
import { MembershipPaymentStatus } from '../src/payments/enums/membership-payment-status.enum';
import { PaymentStatus } from '../src/payments/enums/payment-status.enum';
import { PAYMENT_PROVIDER } from '../src/payments/interfaces/payment-provider.interface';
import { PaymentsService } from '../src/payments/payments.service';
import { PaymentVerificationService } from '../src/payments/payment-verification.service';
import { FakePaymentProvider } from './support/fake-payment-provider';

const PASSWORD = 'Str0ng!Passw0rd#2026';
const API = '/api/v1';

/**
 * Standalone MongoDB (no multi-document transactions): payment verification
 * must never fall back to non-transactional activation. Registration still
 * creates the unpaid member and pending payment, and a trusted verification
 * leaves the payment in a recoverable state that reconciliation reports.
 */
jest.setTimeout(120_000);

describe('Payments on a standalone MongoDB deployment (e2e)', () => {
  let app: INestApplication;
  let mongo: MongoMemoryServer;
  let memberModel: mongoose.Model<Record<string, unknown>>;
  let sessionModel: mongoose.Model<Record<string, unknown>>;
  let sponsorLinkModel: mongoose.Model<Record<string, unknown>>;
  let placementModel: mongoose.Model<Record<string, unknown>>;
  let paymentModel: mongoose.Model<Record<string, unknown>>;
  let eventModel: mongoose.Model<Record<string, unknown>>;
  const provider = new FakePaymentProvider();

  const http = (): ReturnType<typeof request> => request(app.getHttpServer());

  const register = async (
    email: string,
  ): Promise<{ member: Record<string, unknown>; reference: string }> => {
    const response = await http()
      .post(`${API}/auth/register`)
      .send({ firstName: 'Test', lastName: 'Member', email, password: PASSWORD })
      .expect(201);
    return {
      member: response.body.data.member as Record<string, unknown>,
      reference: response.body.data.payment.payment.reference as string,
    };
  };

  const login = async (email: string): Promise<string> => {
    const response = await http().post(`${API}/auth/login`).send({ email, password: PASSWORD }).expect(200);
    return response.body.data.tokens.accessToken as string;
  };

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongo.getUri('richkris_network_standalone_test');
    process.env.MONGODB_RETRY_ATTEMPTS = '0';
    process.env.AUTH_ARGON2_MEMORY_KIB = '8192';
    process.env.AUTH_ARGON2_TIME_COST = '2';
    process.env.RATE_LIMIT_LIMIT = '10000';

    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_PROVIDER)
      .useValue(provider)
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
    sponsorLinkModel = app.get(getModelToken('SponsorLink'));
    placementModel = app.get(getModelToken('BinaryPlacement'));
    paymentModel = app.get(getModelToken('Payment'));
    eventModel = app.get(getModelToken('PaymentEvent'));
    await Promise.all([
      memberModel.syncIndexes(),
      sessionModel.syncIndexes(),
      sponsorLinkModel.syncIndexes(),
      placementModel.syncIndexes(),
      paymentModel.syncIndexes(),
      eventModel.syncIndexes(),
    ]);
  });

  afterEach(async () => {
    await Promise.all([
      memberModel.deleteMany({}),
      sessionModel.deleteMany({}),
      sponsorLinkModel.deleteMany({}),
      placementModel.deleteMany({}),
      paymentModel.deleteMany({}),
      eventModel.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await app.close();
    await mongoose.disconnect();
    await mongo.stop();
  });

  it('creates the unpaid member and pending payment without any network relationship', async () => {
    const root = await register('root@example.com');
    expect(root.member.referralCode).toMatch(/^RF/);

    const doc = await memberModel.findOne({ memberId: root.member.memberId }).lean().exec();
    expect(doc?.membershipPaymentStatus).toBe(MembershipPaymentStatus.PaymentPending);
    expect(await sponsorLinkModel.countDocuments({})).toBe(0);
    expect(await placementModel.countDocuments({})).toBe(0);
  });

  it('refuses to fall back to non-transactional activation and leaves the payment recoverable', async () => {
    const root = await register('root@example.com');
    const payments = app.get(PaymentsService);
    const verification = app.get(PaymentVerificationService);
    const payment = await payments.findByReference(root.reference);

    await expect(
      verification.applyProviderSnapshot(
        payment,
        provider.successSnapshot({
          memberId: String(root.member.memberId),
          providerTransactionReference: payment.providerTransactionReference,
        }),
        'provider_verification',
      ),
    ).rejects.toMatchObject({ code: 'PAYMENT_SETTLEMENT_PENDING' });

    const stored = await paymentModel.findOne({ reference: root.reference }).lean().exec();
    expect(stored?.status).toBe(PaymentStatus.Pending);
    const doc = await memberModel.findOne({ memberId: root.member.memberId }).lean().exec();
    expect(doc?.membershipPaymentStatus).toBe(MembershipPaymentStatus.PaymentPending);
    expect(await sponsorLinkModel.countDocuments({})).toBe(0);
    expect(await placementModel.countDocuments({})).toBe(0);
  });

  it('reports the recoverable payment in reconciliation', async () => {
    const root = await register('root@example.com');
    const old = new Date(Date.now() - 120 * 60_000);
    await paymentModel.updateOne({ reference: root.reference }, { $set: { initiatedAt: old } }).exec();
    await memberModel.updateOne({ email: 'root@example.com' }, { $set: { role: MemberRole.Admin } }).exec();

    const adminToken = await login('root@example.com');
    const report = await http()
      .get(`${API}/payments/admin/reconciliation`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(report.body.data.issues.map((issue: { type: string }) => issue.type)).toContain('PAYMENT_STUCK_OPEN');
  });
});