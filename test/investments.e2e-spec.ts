import { INestApplication } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { getStorageToken } from '@nestjs/throttler';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { PasswordService } from '../src/auth/password.service';
import { AccountStatus } from '../src/common/enums/account-status.enum';
import { MemberRole } from '../src/common/enums/member-role.enum';
import { InvestmentStatus } from '../src/investments/enums/investment-status.enum';
import { InvestmentPackagesSeeder } from '../src/investments/investment-packages.seeder';
import { InvestmentsService } from '../src/investments/investments.service';
import { INVESTMENT_REFERENCE_PATTERN } from '../src/investments/util/investment-reference.util';
import { MembershipPaymentStatus } from '../src/payments/enums/membership-payment-status.enum';
import { PaymentStatus } from '../src/payments/enums/payment-status.enum';
import { PaymentType } from '../src/payments/enums/payment-type.enum';
import { PAYMENT_PROVIDER } from '../src/payments/interfaces/payment-provider.interface';
import { PaymentDocument } from '../src/payments/schemas/payment.schema';
import { FakePaymentProvider } from './support/fake-payment-provider';

jest.setTimeout(60_000);

const PASSWORD = 'Str0ng!Passw0rd#2026';
const API = '/api/v1';

interface Registered {
  memberId: string;
  email: string;
  paymentReference: string;
}

/**
 * Phase 5 — investment packages and investment records. A test-only fake
 * provider adapter is injected through `PAYMENT_PROVIDER` so trusted
 * verification evidence can be simulated; production keeps the unconfigured
 * adapter, which fails closed.
 */
describe('Investments: packages, records and lifecycle (e2e)', () => {
  let app: INestApplication;
  let mongo: MongoMemoryReplSet;
  let memberModel: mongoose.Model<Record<string, unknown>>;
  let sessionModel: mongoose.Model<Record<string, unknown>>;
  let paymentModel: mongoose.Model<Record<string, unknown>>;
  let eventModel: mongoose.Model<Record<string, unknown>>;
  let sponsorLinkModel: mongoose.Model<Record<string, unknown>>;
  let placementModel: mongoose.Model<Record<string, unknown>>;
  let packageModel: mongoose.Model<Record<string, unknown>>;
  let investmentModel: mongoose.Model<Record<string, unknown>>;
  let investmentEventModel: mongoose.Model<Record<string, unknown>>;
  const provider = new FakePaymentProvider();
  let emailCounter = 0;

  const http = (): ReturnType<typeof request> => request(app.getHttpServer());
  const nextEmail = (prefix = 'investor'): string => {
    emailCounter += 1;
    return `${prefix}${emailCounter}@example.com`;
  };

  const register = async (): Promise<Registered> => {
    const email = nextEmail();
    const response = await http()
      .post(`${API}/auth/register`)
      .send({ firstName: 'Test', lastName: 'Investor', email, password: PASSWORD })
      .expect(201);
    const member = response.body.data.member as { memberId: string };
    const payment = response.body.data.payment as { payment: { reference: string } };
    return { memberId: member.memberId, email, paymentReference: payment.payment.reference };
  };

  const login = async (email: string): Promise<string> => {
    const response = await http().post(`${API}/auth/login`).send({ email, password: PASSWORD }).expect(200);
    return response.body.data.tokens.accessToken as string;
  };

  const get = (path: string, token?: string): request.Test => {
    const call = http().get(`${API}${path}`);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };

  const post = (path: string, token?: string): request.Test => {
    const call = http().post(`${API}${path}`);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };

  /** Pays a member's registration fee through trusted verification evidence. */
  const payRegistration = async (member: Registered): Promise<void> => {
    const stored = await paymentModel.findOne({ reference: member.paymentReference }).lean().exec();
    provider.verification = provider.successSnapshot({
      memberId: member.memberId,
      providerTransactionReference: String(stored?.providerTransactionReference ?? ''),
    });
    await post(`/payments/me/${member.paymentReference}/verify`, await login(member.email)).expect(200);
  };

  /** A member with a paid registration fee, ready to invest. */
  const createInvestor = async (): Promise<Registered & { token: string }> => {
    const member = await register();
    await payRegistration(member);
    return { ...member, token: await login(member.email) };
  };

  const initiateInvestment = async (
    token: string,
    packageId: string,
    idempotencyKey?: string,
  ): Promise<{
    investment: { reference: string; amountMinor: number; currency: string; status: string };
    payment: { reference: string; amountMinor: number; currency: string; status: string };
  }> => {
    const response = await post('/investments/me', token)
      .send({ packageId, ...(idempotencyKey ? { idempotencyKey } : {}) })
      .expect(201);
    return response.body.data;
  };

  const verifyPayment = async (
    token: string,
    paymentReference: string,
    overrides: Partial<Parameters<FakePaymentProvider['successSnapshot']>[0]> = {},
    expectedStatus = 200,
  ): Promise<request.Response> => {
    const stored = await paymentModel.findOne({ reference: paymentReference }).lean().exec();
    provider.verification = provider.successSnapshot({
      memberId: String(stored?.memberPublicId ?? ''),
      providerTransactionReference: String(stored?.providerTransactionReference ?? ''),
      amountMinor: Number(stored?.amountMinor ?? 0),
      currency: String(stored?.currency ?? 'USD'),
      paymentType: (stored?.paymentType as PaymentType | undefined) ?? PaymentType.Investment,
      ...overrides,
    });
    const response = await post(`/payments/me/${paymentReference}/verify`, token).send();
    expect(response.status).toBe(expectedStatus);
    return response;
  };

  const seedStaff = async (role: MemberRole): Promise<string> => {
    const passwordService = app.get(PasswordService);
    const email = `staff${role.toLowerCase()}${Date.now()}${Math.floor(Math.random() * 1000)}@example.com`;
    await memberModel.create({
      memberId: `RK${Math.random().toString(36).slice(2, 12).toUpperCase()}`,
      referralCode: `RF${Math.random().toString(36).slice(2, 12).toUpperCase()}`,
      firstName: 'Staff',
      lastName: 'User',
      email,
      passwordHash: await passwordService.hash(PASSWORD),
      role,
      status: AccountStatus.Active,
      membershipPaymentStatus: MembershipPaymentStatus.Paid,
      emailVerified: true,
      emailVerifiedAt: new Date(),
    });
    return login(email);
  };

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    process.env.MONGODB_URI = mongo.getUri('richkris_investments_test');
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
    paymentModel = app.get(getModelToken('Payment'));
    eventModel = app.get(getModelToken('PaymentEvent'));
    sponsorLinkModel = app.get(getModelToken('SponsorLink'));
    placementModel = app.get(getModelToken('BinaryPlacement'));
    packageModel = app.get(getModelToken('InvestmentPackage'));
    investmentModel = app.get(getModelToken('Investment'));
    investmentEventModel = app.get(getModelToken('InvestmentEvent'));
    await Promise.all([
      memberModel.syncIndexes(),
      sessionModel.syncIndexes(),
      paymentModel.syncIndexes(),
      eventModel.syncIndexes(),
      sponsorLinkModel.syncIndexes(),
      placementModel.syncIndexes(),
      packageModel.syncIndexes(),
      investmentModel.syncIndexes(),
      investmentEventModel.syncIndexes(),
    ]);

    await app.get(InvestmentPackagesSeeder).seed();
  });

  beforeEach(() => {
    provider.verification = null;
    provider.verificationFails = false;
  });

  afterEach(async () => {
    await Promise.all([
      memberModel.deleteMany({}),
      sessionModel.deleteMany({}),
      paymentModel.deleteMany({}),
      eventModel.deleteMany({}),
      sponsorLinkModel.deleteMany({}),
      placementModel.deleteMany({}),
      investmentModel.deleteMany({}),
      investmentEventModel.deleteMany({}),
    ]);
    // Packages are restored to the seeded catalogue after every test.
    await packageModel.deleteMany({});
    await app.get(InvestmentPackagesSeeder).seed();
  });

  afterAll(async () => {
    await app.close();
    await mongoose.disconnect();
    await mongo.stop();
  });

  // ---- Package catalogue ---------------------------------------------------

  describe('Package catalogue', () => {
    it('seeds all twelve predefined USD packages in integer minor units', async () => {
      const response = await get('/investments/packages').expect(200);
      const items = response.body.data.items as Array<{ packageId: string; amountMinor: number; currency: string }>;
      expect(response.body.data.total).toBe(12);
      expect(items.map((item) => item.amountMinor)).toEqual([
        25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000, 2_500_000, 5_000_000, 10_000_000,
        25_000_000, 50_000_000, 100_000_000,
      ]);
      expect(items.every((item) => item.currency === 'USD')).toBe(true);
      expect(items.some((item) => item.amountMinor === 3000)).toBe(false);
    });

    it('seeds idempotently without duplicating or resurrecting deactivated packages', async () => {
      const seeder = app.get(InvestmentPackagesSeeder);
      const adminToken = await seedStaff(MemberRole.Admin);
      await post('/investments/admin/packages/PKG-USD-500/deactivate', adminToken).expect(200);

      const second = await seeder.seed();
      expect(second.created).toBe(0);
      expect(second.existing).toBe(12);
      expect(await packageModel.countDocuments({})).toBe(12);
      const deactivated = await packageModel.findOne({ packageId: 'PKG-USD-500' }).lean().exec();
      expect(deactivated?.status).toBe('INACTIVE');
    });

    it('rejects duplicate identifiers and duplicate active amounts', async () => {
      const adminToken = await seedStaff(MemberRole.Admin);
      const duplicateId = await post('/investments/admin/packages', adminToken)
        .send({ packageId: 'PKG-USD-250', name: 'Duplicate id', amountMinor: 77_700 })
        .expect(409);
      expect(duplicateId.body.error.code).toBe('INVESTMENT_PACKAGE_EXISTS');

      const duplicateAmount = await post('/investments/admin/packages', adminToken)
        .send({ packageId: 'PKG-USD-250-B', name: 'Duplicate amount', amountMinor: 25_000 })
        .expect(409);
      expect(duplicateAmount.body.error.code).toBe('INVESTMENT_PACKAGE_AMOUNT_EXISTS');

      const nonInteger = await post('/investments/admin/packages', adminToken)
        .send({ packageId: 'PKG-USD-750', name: 'Fractional', amountMinor: 750.5 })
        .expect(400);
      expect(nonInteger.status).toBe(400);
    });

    it('hides inactive packages from member-facing endpoints but keeps them for admins', async () => {
      const adminToken = await seedStaff(MemberRole.Admin);
      const deactivated = await post('/investments/admin/packages/PKG-USD-500/deactivate', adminToken).expect(200);
      expect(deactivated.body.data.status).toBe('INACTIVE');

      const active = await get('/investments/packages').expect(200);
      expect(active.body.data.total).toBe(11);
      expect(
        (active.body.data.items as Array<{ packageId: string }>).some((item) => item.packageId === 'PKG-USD-500'),
      ).toBe(false);
      await get('/investments/packages/PKG-USD-500').expect(404);

      const adminList = await get('/investments/admin/packages', adminToken).expect(200);
      expect(adminList.body.data.total).toBe(12);
      expect(
        (adminList.body.data.items as Array<{ packageId: string }>).some((item) => item.packageId === 'PKG-USD-500'),
      ).toBe(true);
    });

    it('preserves the historical investment snapshot after package deactivation', async () => {
      const investor = await createInvestor();
      const started = await initiateInvestment(investor.token, 'PKG-USD-1000');
      const adminToken = await seedStaff(MemberRole.Admin);
      await post('/investments/admin/packages/PKG-USD-1000/deactivate', adminToken).expect(200);

      await verifyPayment(investor.token, started.payment.reference);
      const detail = await get(`/investments/me/${started.investment.reference}`, investor.token).expect(200);
      expect(detail.body.data).toMatchObject({
        packageId: 'PKG-USD-1000',
        packageVersion: 1,
        amountMinor: 100_000,
        currency: 'USD',
        status: InvestmentStatus.Active,
      });
      await get('/investments/packages/PKG-USD-1000').expect(404);
    });
  });

  // ---- Investment records --------------------------------------------------

  describe('Investment records', () => {
    it('rejects unauthenticated access to investment records', async () => {
      await get('/investments/me').expect(401);
      await post('/investments/me').send({ packageId: 'PKG-USD-250' }).expect(401);
      await get('/investments/packages').expect(200);
    });

    it('scopes investment records to their owner', async () => {
      const owner = await createInvestor();
      const other = await createInvestor();
      const started = await initiateInvestment(owner.token, 'PKG-USD-250');

      const own = await get('/investments/me', owner.token).expect(200);
      expect(own.body.data.total).toBe(1);
      expect((own.body.data.items as Array<{ reference: string }>)[0].reference).toBe(started.investment.reference);
      await get(`/investments/me/${started.investment.reference}`, owner.token).expect(200);

      const otherList = await get('/investments/me', other.token).expect(200);
      expect(otherList.body.data.total).toBe(0);
      await get(`/investments/me/${started.investment.reference}`, other.token).expect(404);
    });

    it('rejects unknown package identifiers and malformed requests', async () => {
      const investor = await createInvestor();
      const unknown = await post('/investments/me', investor.token)
        .send({ packageId: 'PKG-USD-999999' })
        .expect(404);
      expect(unknown.body.error.code).toBe('INVESTMENT_PACKAGE_NOT_FOUND');
      await post('/investments/me', investor.token).send({ packageId: 'not a package!' }).expect(400);
      await post('/investments/me', investor.token).send({}).expect(400);
      expect(await investmentModel.countDocuments({})).toBe(0);
    });

    it('prices the investment from the stored package, never from the client', async () => {
      const investor = await createInvestor();
      const response = await post('/investments/me', investor.token)
        .send({ packageId: 'PKG-USD-250', amountMinor: 1, currency: 'NGN', status: 'ACTIVE' })
        .expect(400);
      expect(response.status).toBe(400);

      const started = await initiateInvestment(investor.token, 'PKG-USD-250');
      expect(started.investment).toMatchObject({ amountMinor: 25_000, currency: 'USD', status: 'PENDING_PAYMENT' });
      expect(started.payment).toMatchObject({ amountMinor: 25_000, currency: 'USD', status: 'PENDING' });

      const stored = await paymentModel.findOne({ reference: started.payment.reference }).lean().exec();
      expect(stored?.paymentType).toBe(PaymentType.Investment);
      expect(stored?.amountMinor).toBe(25_000);
    });

    it('allocates unique references and cannot change an investment amount afterwards', async () => {
      const investor = await createInvestor();
      const first = await initiateInvestment(investor.token, 'PKG-USD-250');
      const second = await initiateInvestment(investor.token, 'PKG-USD-500');
      expect(first.investment.reference).not.toBe(second.investment.reference);
      expect(INVESTMENT_REFERENCE_PATTERN.test(first.investment.reference)).toBe(true);
      expect(INVESTMENT_REFERENCE_PATTERN.test(second.investment.reference)).toBe(true);

      // There is no endpoint that mutates amounts, currencies or statuses.
      const attempt = await http()
        .patch(`${API}/investments/me/${first.investment.reference}`)
        .set('Authorization', `Bearer ${investor.token}`)
        .send({ amountMinor: 1 })
        .expect(404);
      expect(attempt.status).toBe(404);

      const stored = await investmentModel.findOne({ reference: first.investment.reference }).lean().exec();
      expect(stored?.amountMinor).toBe(25_000);
      expect(stored?.currency).toBe('USD');
    });

    it('requires a paid registration fee before an investment can be initiated', async () => {
      const unpaid = await register();
      const token = await login(unpaid.email);
      const response = await post('/investments/me', token).send({ packageId: 'PKG-USD-250' }).expect(403);
      expect(response.body.error.code).toBe('MEMBER_NOT_ELIGIBLE');
      expect(await investmentModel.countDocuments({})).toBe(0);
    });

    it('replays an idempotency key instead of creating a second investment', async () => {
      const investor = await createInvestor();
      const first = await initiateInvestment(investor.token, 'PKG-USD-250', 'idem_invest_0001');
      const second = await initiateInvestment(investor.token, 'PKG-USD-250', 'idem_invest_0001');
      expect(second.investment.reference).toBe(first.investment.reference);
      expect(second.payment.reference).toBe(first.payment.reference);
      expect(await investmentModel.countDocuments({})).toBe(1);
      expect(await paymentModel.countDocuments({ paymentType: PaymentType.Investment })).toBe(1);
    });
  });

  // ---- Lifecycle -----------------------------------------------------------

  describe('Lifecycle', () => {
    it('creates investments PENDING_PAYMENT and never activates on request', async () => {
      const investor = await createInvestor();
      const started = await initiateInvestment(investor.token, 'PKG-USD-250');
      expect(started.investment.status).toBe(InvestmentStatus.PendingPayment);
      expect(started.payment.status).toBe(PaymentStatus.Pending);
      await get(`/investments/me/${started.investment.reference}`, investor.token)
        .expect(200)
        .expect((res) => expect(res.body.data.activatedAt).toBeNull());
    });

    it('activates the investment only after trusted verification settles the payment', async () => {
      const investor = await createInvestor();
      const started = await initiateInvestment(investor.token, 'PKG-USD-250');
      await verifyPayment(investor.token, started.payment.reference);

      const detail = await get(`/investments/me/${started.investment.reference}`, investor.token).expect(200);
      expect(detail.body.data.status).toBe(InvestmentStatus.Active);
      expect(detail.body.data.activatedAt).not.toBeNull();
      const storedPayment = await paymentModel.findOne({ reference: started.payment.reference }).lean().exec();
      expect(storedPayment?.status).toBe(PaymentStatus.Succeeded);
    });

    it('keeps the investment pending when the provider evidence does not match', async () => {
      const investor = await createInvestor();
      const started = await initiateInvestment(investor.token, 'PKG-USD-250');

      await verifyPayment(investor.token, started.payment.reference, { amountMinor: 3000 });
      await verifyPayment(investor.token, started.payment.reference, { currency: 'NGN' });
      await verifyPayment(investor.token, started.payment.reference, { paymentType: PaymentType.MembershipRegistration })
 ;

      const detail = await get(`/investments/me/${started.investment.reference}`, investor.token).expect(200);
      expect(detail.body.data.status).toBe(InvestmentStatus.PendingPayment);
      const storedPayment = await paymentModel.findOne({ reference: started.payment.reference }).lean().exec();
      expect(storedPayment?.status).toBe(PaymentStatus.Pending);
    });

    it('treats repeated verification as idempotent and records one activation event', async () => {
      const investor = await createInvestor();
      const started = await initiateInvestment(investor.token, 'PKG-USD-250');
      await verifyPayment(investor.token, started.payment.reference);
      await verifyPayment(investor.token, started.payment.reference);

      const detail = await get(`/investments/me/${started.investment.reference}`, investor.token).expect(200);
      expect(detail.body.data.status).toBe(InvestmentStatus.Active);
      const activations = await investmentEventModel
        .countDocuments({ action: 'investment.activated', entityId: started.investment.reference })
        .exec();
      expect(activations).toBe(1);
    });

    it('prevents one payment from activating more than one investment', async () => {
      const investor = await createInvestor();
      const started = await initiateInvestment(investor.token, 'PKG-USD-250');
      const payment = await paymentModel.findOne({ reference: started.payment.reference }).lean().exec();
      const memberDoc = await memberModel.findOne({ memberId: investor.memberId }).lean().exec();
      const packageDoc = await packageModel.findOne({ packageId: 'PKG-USD-500' }).lean().exec();

      await expect(
        investmentModel.create({
          reference: 'IVAAAAAAAAAAAAAAAAAAAAAAAA',
          memberRef: memberDoc?._id,
          memberPublicId: investor.memberId,
          packageRef: packageDoc?._id,
          packageId: 'PKG-USD-500',
          packageVersion: 1,
          packageName: 'USD 500 Investment Package',
          amountMinor: 50_000,
          currency: 'USD',
          status: InvestmentStatus.PendingPayment,
          paymentReference: started.payment.reference,
          paymentRef: payment?._id,
          initiatedAt: new Date(),
          lastStatusAt: new Date(),
        }),
      ).rejects.toMatchObject({ code: 11000 });

      const investmentsService = app.get(InvestmentsService);
      const connection = app.get<{
        startSession: () => Promise<mongoose.ClientSession>;
      }>(getConnectionToken());
      const session = await connection.startSession();
      try {
        const first = await session.withTransaction(() =>
          investmentsService.activateFromVerifiedPayment(
            payment as unknown as PaymentDocument,
            new Date(),
            session,
          ),
        );
        const second = await session.withTransaction(() =>
          investmentsService.activateFromVerifiedPayment(
            payment as unknown as PaymentDocument,
            new Date(),
            session,
          ),
        );
        expect(first).toBe(true);
        expect(second).toBe(false);
      } finally {
        await session.endSession();
      }
      expect(await investmentModel.countDocuments({ status: InvestmentStatus.Active })).toBe(1);
    });

    it('mirrors a failed payment onto the investment and never activates it afterwards', async () => {
      const investor = await createInvestor();
      const started = await initiateInvestment(investor.token, 'PKG-USD-250');
      await verifyPayment(investor.token, started.payment.reference, { status: PaymentStatus.Failed });

      const failed = await get(`/investments/me/${started.investment.reference}`, investor.token).expect(200);
      expect(failed.body.data.status).toBe(InvestmentStatus.Failed);
      expect(failed.body.data.failureReasonCode).toBe('PAYMENT_FAILED');

      // A later success evidence cannot resurrect a failed payment or investment.
      await verifyPayment(investor.token, started.payment.reference, { status: PaymentStatus.Succeeded });
      const after = await get(`/investments/me/${started.investment.reference}`, investor.token).expect(200);
      expect(after.body.data.status).toBe(InvestmentStatus.Failed);
      const storedPayment = await paymentModel.findOne({ reference: started.payment.reference }).lean().exec();
      expect(storedPayment?.status).toBe(PaymentStatus.Failed);
    });

    it('rolls back settlement when the investment cannot be activated', async () => {
      const investor = await createInvestor();
      const started = await initiateInvestment(investor.token, 'PKG-USD-250');
      await investmentModel
        .updateOne({ reference: started.investment.reference }, { $set: { status: InvestmentStatus.Cancelled } })
        .exec();

 // The settlement transaction aborts, so the payment is never marked
 // SUCCEEDED and the investment is never activated.
 const response = await verifyPayment(investor.token, started.payment.reference, {}, 503);
 expect(response.status).toBe(503);
 expect(response.body.error.code).toBe('PAYMENT_SETTLEMENT_PENDING');

      const storedPayment = await paymentModel.findOne({ reference: started.payment.reference }).lean().exec();
      expect(storedPayment?.status).toBe(PaymentStatus.Pending);
      const investment = await investmentModel.findOne({ reference: started.investment.reference }).lean().exec();
      expect(investment?.status).toBe(InvestmentStatus.Cancelled);
    });
  });

  // ---- Administration and audit -------------------------------------------

  describe('Administration and audit', () => {
    it('forbids non-administrators from creating, activating or deactivating packages', async () => {
      const investor = await createInvestor();
      const supportToken = await seedStaff(MemberRole.Support);

      await post('/investments/admin/packages', investor.token)
        .send({ packageId: 'PKG-USD-750', name: 'Nope', amountMinor: 75_000 })
        .expect(403);
      await post('/investments/admin/packages/PKG-USD-250/deactivate', investor.token).expect(403);
      await post('/investments/admin/packages/PKG-USD-250/deactivate', supportToken).expect(403);
      await post('/investments/admin/packages', supportToken)
        .send({ packageId: 'PKG-USD-750', name: 'Nope', amountMinor: 75_000 })
        .expect(403);

      // Support staff may read administrative listings.
      await get('/investments/admin/packages', supportToken).expect(200);
      await get('/investments/admin', supportToken).expect(200);
      expect(await packageModel.countDocuments({})).toBe(12);
    });

    it('lets authorized administrators manage packages and records an audit event per change', async () => {
      const adminToken = await seedStaff(MemberRole.Admin);
      const created = await post('/investments/admin/packages', adminToken)
        .send({ packageId: 'PKG-USD-750', name: 'USD 750 Investment Package', amountMinor: 75_000 })
        .expect(201);
      expect(created.body.data).toMatchObject({ packageId: 'PKG-USD-750', amountMinor: 75_000, status: 'ACTIVE' });

      await post('/investments/admin/packages/PKG-USD-750/deactivate', adminToken).expect(200);
      await post('/investments/admin/packages/PKG-USD-750/activate', adminToken).expect(200);

      const events = await investmentEventModel
        .find({ entityType: 'PACKAGE', entityId: 'PKG-USD-750' })
        .sort({ at: 1 })
        .lean()
        .exec();
      expect(events.map((event) => event.action)).toEqual([
        'package.created',
        'package.deactivated',
        'package.activated',
      ]);
      expect(events.every((event) => typeof event.actorMemberId === 'string')).toBe(true);
      expect(events[1]).toMatchObject({ previousStatus: 'ACTIVE', newStatus: 'INACTIVE' });
    });

    it('exposes an append-only audit history with an investment record', async () => {
      const investor = await createInvestor();
      const adminToken = await seedStaff(MemberRole.Admin);
      const started = await initiateInvestment(investor.token, 'PKG-USD-250');
      await verifyPayment(investor.token, started.payment.reference);

      const detail = await get(`/investments/admin/${started.investment.reference}`, adminToken).expect(200);
      const actions = (detail.body.data.events as Array<{ action: string }>).map((event) => event.action);
      expect(actions).toEqual(['investment.created', 'investment.activated']);
      expect(detail.body.data).toMatchObject({ memberId: investor.memberId, status: 'ACTIVE' });
    });

    it('filters admin investment records by member, status, currency and date range', async () => {
      const first = await createInvestor();
      const second = await createInvestor();
      const startedFirst = await initiateInvestment(first.token, 'PKG-USD-250');
      await verifyPayment(first.token, startedFirst.payment.reference);
      await initiateInvestment(second.token, 'PKG-USD-500');
      const adminToken = await seedStaff(MemberRole.Admin);

      const byMember = await get(`/investments/admin?memberId=${first.memberId}`, adminToken).expect(200);
      expect(byMember.body.data.total).toBe(1);
      expect((byMember.body.data.items as Array<{ reference: string }>)[0].reference).toBe(
        startedFirst.investment.reference,
      );

      const active = await get('/investments/admin?status=ACTIVE', adminToken).expect(200);
      expect(active.body.data.total).toBe(1);
      const pending = await get('/investments/admin?status=PENDING_PAYMENT', adminToken).expect(200);
      expect(pending.body.data.total).toBe(1);

      const usd = await get('/investments/admin?currency=USD', adminToken).expect(200);
      expect(usd.body.data.total).toBe(2);
      const other = await get('/investments/admin?currency=NGN', adminToken).expect(200);
      expect(other.body.data.total).toBe(0);

      const past = await get('/investments/admin?to=2020-01-01T00:00:00.000Z', adminToken).expect(200);
      expect(past.body.data.total).toBe(0);
      const future = await get('/investments/admin?from=2020-01-01T00:00:00.000Z', adminToken).expect(200);
      expect(future.body.data.total).toBe(2);

      await get('/investments/admin?currency=US', adminToken).expect(400);
      await get('/investments/admin?status=BOGUS', adminToken).expect(400);
    });
  });
});