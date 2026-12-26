import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { getStorageToken } from '@nestjs/throttler';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { AuditService } from '../src/audit/audit.service';
import { PasswordService } from '../src/auth/password.service';
import { AccountStatus } from '../src/common/enums/account-status.enum';
import { MemberRole } from '../src/common/enums/member-role.enum';
import { CommissionStatus } from '../src/commissions/enums/commission-status.enum';
import { InvestmentPackagesSeeder } from '../src/investments/investment-packages.seeder';
import { InvestmentStatus } from '../src/investments/enums/investment-status.enum';
import { MembershipPaymentStatus } from '../src/payments/enums/membership-payment-status.enum';
import { PaymentType } from '../src/payments/enums/payment-type.enum';
import { PAYMENT_PROVIDER } from '../src/payments/interfaces/payment-provider.interface';
import { RewardTransactionType } from '../src/wallets/enums/reward-transaction-type.enum';
import { WalletTransactionType } from '../src/wallets/enums/wallet-transaction-type.enum';
import { FakePaymentProvider } from './support/fake-payment-provider';

jest.setTimeout(120_000);

const PASSWORD = 'Str0ng!Passw0rd#2026';
const API = '/api/v1';
const RATES = [
  { generation: 1, rateBps: 1000 },
  { generation: 2, rateBps: 500 },
  { generation: 3, rateBps: 500 },
  { generation: 4, rateBps: 100 },
];
const PKG_250 = 'PKG-USD-250';

interface Registered {
  memberId: string;
  email: string;
  paymentReference: string;
}

/**
 * Phase 7 — member cash wallet, immutable wallet ledger, commission-to-wallet
 * integration, payout recording and reconciliation, separate renewal rewards
 * points ledger, member/admin APIs, RBAC, idempotency and concurrency.
 */
describe('Wallets, payouts and rewards (e2e)', () => {
  let app: INestApplication;
  let mongo: MongoMemoryReplSet;
  let memberModel: mongoose.Model<Record<string, unknown>>;
  let sessionModel: mongoose.Model<Record<string, unknown>>;
  let paymentModel: mongoose.Model<Record<string, unknown>>;
  let sponsorLinkModel: mongoose.Model<Record<string, unknown>>;
  let placementModel: mongoose.Model<Record<string, unknown>>;
  let investmentModel: mongoose.Model<Record<string, unknown>>;
  let cycleModel: mongoose.Model<Record<string, unknown>>;
  let approvalModel: mongoose.Model<Record<string, unknown>>;
  let ruleModel: mongoose.Model<Record<string, unknown>>;
  let commissionModel: mongoose.Model<Record<string, unknown>>;
  let reversalModel: mongoose.Model<Record<string, unknown>>;
  let commissionEventModel: mongoose.Model<Record<string, unknown>>;
  let walletModel: mongoose.Model<Record<string, unknown>>;
  let walletTransactionModel: mongoose.Model<Record<string, unknown>>;
  let payoutModel: mongoose.Model<Record<string, unknown>>;
  let rewardsAccountModel: mongoose.Model<Record<string, unknown>>;
  let rewardsTransactionModel: mongoose.Model<Record<string, unknown>>;
  const auditEvents: Array<{ action: string; outcome: string; metadata?: Record<string, unknown> }> = [];
  const provider = new FakePaymentProvider();
  let emailCounter = 0;

  const http = (): ReturnType<typeof request> => request(app.getHttpServer());
  const get = (path: string, token?: string): request.Test => {
    const call = http().get(`${API}${path}`);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };
  const post = (path: string, token?: string): request.Test => {
    const call = http().post(`${API}${path}`);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };
  const nextEmail = (prefix = 'member'): string => {
    emailCounter += 1;
    return `${prefix}${emailCounter}@example.com`;
  };

  const register = async (): Promise<Registered> => {
    const email = nextEmail();
    const response = await http()
      .post(`${API}/auth/register`)
      .send({ firstName: 'Test', lastName: 'Member', email, password: PASSWORD })
      .expect(201);
    const member = response.body.data.member as { memberId: string };
    const payment = response.body.data.payment as { payment: { reference: string } };
    return { memberId: member.memberId, email, paymentReference: payment.payment.reference };
  };

  const login = async (email: string): Promise<string> => {
    const response = await http().post(`${API}/auth/login`).send({ email, password: PASSWORD }).expect(200);
    return response.body.data.tokens.accessToken as string;
  };

  const payRegistration = async (member: Registered): Promise<void> => {
    const stored = await paymentModel.findOne({ reference: member.paymentReference }).lean().exec();
    provider.verification = provider.successSnapshot({
      memberId: member.memberId,
      providerTransactionReference: String(stored?.providerTransactionReference ?? ''),
    });
    await post(`/payments/me/${member.paymentReference}/verify`, await login(member.email)).expect(200);
  };

  const createInvestor = async (): Promise<Registered & { token: string; internalId: string }> => {
    const member = await register();
    await payRegistration(member);
    const doc = await memberModel.findOne({ memberId: member.memberId }).lean().exec();
    return { ...member, token: await login(member.email), internalId: String(doc?._id ?? '') };
  };

  const seedStaff = async (role: MemberRole): Promise<string> => {
    const passwordService = app.get(PasswordService);
    const email = nextEmail('staff');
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

  const createActiveInvestment = async (
    investor: Registered & { token: string },
  ): Promise<{ reference: string; amountMinor: number; currency: string }> => {
    const created = await post('/investments/me', investor.token)
      .send({ packageId: PKG_250, idempotencyKey: `k-${Math.random().toString(36).slice(2, 12)}` })
      .expect(201);
    const investment = created.body.data.investment as { reference: string; amountMinor: number; currency: string };
    const payment = created.body.data.payment as { reference: string };
    const stored = await paymentModel.findOne({ reference: payment.reference }).lean().exec();
    provider.verification = provider.successSnapshot({
      memberId: String(stored?.memberPublicId ?? investor.memberId),
      providerTransactionReference: String(stored?.providerTransactionReference ?? ''),
      amountMinor: Number(stored?.amountMinor ?? 0),
      currency: String(stored?.currency ?? 'USD'),
      paymentType: (stored?.paymentType as PaymentType | undefined) ?? PaymentType.Investment,
    });
    await post(`/payments/me/${payment.reference}/verify`, investor.token).send().expect(200);
    const storedInvestment = await investmentModel.findOne({ reference: investment.reference }).lean().exec();
    expect(storedInvestment?.status).toBe(InvestmentStatus.Active);
    return investment;
  };

  const attachSponsors = async (investorInternalId: string, chain: Array<string>): Promise<void> => {
    let memberRef = investorInternalId;
    let memberPublicId = (await memberModel.findById(memberRef).lean().exec())?.memberId as string;
    for (let index = 0; index < chain.length; index += 1) {
      const sponsor = await memberModel.findOne({ memberId: chain[index] }).lean().exec();
      await sponsorLinkModel.create({
        memberRef: new mongoose.Types.ObjectId(memberRef),
        memberPublicId,
        sponsorRef: sponsor?._id,
        sponsorPublicId: chain[index],
        sponsorCode: String(sponsor?.referralCode ?? chain[index]),
        ancestors: [],
        depth: index + 1,
        status: 'ACTIVE',
      });
      memberPublicId = chain[index];
      memberRef = String(sponsor?._id ?? '');
    }
  };

  const createCycle = async (adminToken: string, cycleId: string): Promise<void> => {
    await post('/commissions/admin/cycles', adminToken)
      .send({
        cycleId,
        name: `Cycle ${cycleId}`,
        startsAt: '2026-01-01T00:00:00.000Z',
        endsAt: '2026-12-31T23:59:59.000Z',
      })
      .expect(201);
  };

  const createActiveRule = async (adminToken: string, versionId: string, currency = 'USD'): Promise<void> => {
    await post('/commissions/admin/rules', adminToken)
      .send({ versionId, currency, rates: RATES, maxGeneration: 13, maxAggregateBps: 3000 })
      .expect(201);
    await post(`/commissions/admin/rules/${versionId}/activate`, adminToken).expect(200);
  };

  const createPendingCommission = async (cycleId = 'IC-WALLET'): Promise<{
    admin: string;
    sponsor: Registered & { token: string; internalId: string };
    investor: Registered & { token: string; internalId: string };
    investment: { reference: string; amountMinor: number; currency: string };
    commission: { reference: string; commissionAmountMinor: number; status: string };
  }> => {
    const admin = await seedStaff(MemberRole.Admin);
    await createCycle(admin, cycleId);
    await post(`/commissions/admin/cycles/${cycleId}/open`, admin).expect(200);
    await createActiveRule(admin, `CR-${cycleId}`);
    const sponsor = await createInvestor();
    const investor = await createInvestor();
    await attachSponsors(investor.internalId, [sponsor.memberId]);
    const investment = await createActiveInvestment(investor);
    await post(`/commissions/admin/approvals/investments/${investment.reference}`, admin)
      .send({ cycleId })
      .expect(200);
    const list = await get(
      `/commissions/admin?investment=${investment.reference}&beneficiary=${sponsor.memberId}`,
      admin,
    ).expect(200);
    const commission = (list.body.data.items as Array<{
      reference: string;
      commissionAmountMinor: number;
      status: string;
    }>)[0];
    return { admin, sponsor, investor, investment, commission };
  };

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    process.env.MONGODB_URI = mongo.getUri('richkris_wallets_test');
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
    sponsorLinkModel = app.get(getModelToken('SponsorLink'));
    placementModel = app.get(getModelToken('BinaryPlacement'));
    investmentModel = app.get(getModelToken('Investment'));
    cycleModel = app.get(getModelToken('InvestmentCycle'));
    approvalModel = app.get(getModelToken('InvestmentApproval'));
    ruleModel = app.get(getModelToken('CommissionRule'));
    commissionModel = app.get(getModelToken('Commission'));
    reversalModel = app.get(getModelToken('CommissionReversal'));
    commissionEventModel = app.get(getModelToken('CommissionEvent'));
    walletModel = app.get(getModelToken('Wallet'));
    walletTransactionModel = app.get(getModelToken('WalletTransaction'));
    payoutModel = app.get(getModelToken('PayoutRecord'));
    rewardsAccountModel = app.get(getModelToken('RewardsAccount'));
    rewardsTransactionModel = app.get(getModelToken('RewardsTransaction'));
    const audit = app.get(AuditService);
    jest.spyOn(audit, 'record').mockImplementation((event) => {
      auditEvents.push({ action: event.action, outcome: event.outcome, metadata: event.metadata });
    });
    await Promise.all([
      memberModel.syncIndexes(),
      sessionModel.syncIndexes(),
      paymentModel.syncIndexes(),
      sponsorLinkModel.syncIndexes(),
      placementModel.syncIndexes(),
      investmentModel.syncIndexes(),
      cycleModel.syncIndexes(),
      approvalModel.syncIndexes(),
      ruleModel.syncIndexes(),
      commissionModel.syncIndexes(),
      reversalModel.syncIndexes(),
      commissionEventModel.syncIndexes(),
      walletModel.syncIndexes(),
      walletTransactionModel.syncIndexes(),
      payoutModel.syncIndexes(),
      rewardsAccountModel.syncIndexes(),
      rewardsTransactionModel.syncIndexes(),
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
      sponsorLinkModel.deleteMany({}),
      placementModel.deleteMany({}),
      investmentModel.deleteMany({}),
      cycleModel.deleteMany({}),
      approvalModel.deleteMany({}),
      ruleModel.deleteMany({}),
      commissionModel.deleteMany({}),
      reversalModel.deleteMany({}),
      commissionEventModel.deleteMany({}),
      walletModel.deleteMany({}),
      walletTransactionModel.deleteMany({}),
      payoutModel.deleteMany({}),
      rewardsAccountModel.deleteMany({}),
      rewardsTransactionModel.deleteMany({}),
    ]);
    auditEvents.length = 0;
  });

  afterAll(async () => {
    await app.close();
    await mongoose.disconnect();
    await mongo.stop();
  });

  // ---- Wallet -------------------------------------------------------------

  describe('Member cash wallet', () => {
    it('creates exactly one wallet per member and currency idempotently', async () => {
      const member = await createInvestor();
      const first = await get('/wallets/me', member.token).expect(200);
      const second = await get('/wallets/me', member.token).expect(200);
      expect(first.body.data.reference).toBe(second.body.data.reference);
      expect(first.body.data).toMatchObject({
        memberId: member.memberId,
        currency: 'USD',
        availableMinor: 0,
        reservedMinor: 0,
        totalCreditedMinor: 0,
        totalDebitedMinor: 0,
      });
      expect(await walletModel.countDocuments({ memberId: member.memberId })).toBe(1);
      expect(await walletModel.countDocuments({ memberId: member.memberId, currency: 'USD' })).toBe(1);
    });

    it('rejects unauthenticated access and never exposes another member records', async () => {
      const first = await createInvestor();
      const second = await createInvestor();
      await get('/wallets/me').expect(401);
      await get('/wallets/me/transactions').expect(401);
      await get('/wallets/me/payouts').expect(401);

      const admin = await seedStaff(MemberRole.Admin);
      await post(`/wallets/admin/members/${first.memberId}/adjust`, admin)
        .send({ type: WalletTransactionType.AdminCredit, amountMinor: 500, reason: 'Welcome credit' })
        .expect(200);

      const own = await get('/wallets/me', first.token).expect(200);
      expect(own.body.data.availableMinor).toBe(500);
      const other = await get('/wallets/me', second.token).expect(200);
      expect(other.body.data.availableMinor).toBe(0);
      expect(other.body.data.reference).not.toBe(own.body.data.reference);
      const otherHistory = await get('/wallets/me/transactions', second.token).expect(200);
      expect(otherHistory.body.data.total).toBe(0);
      const ownHistory = await get('/wallets/me/transactions', first.token).expect(200);
      expect(ownHistory.body.data.total).toBe(1);
      expect(ownHistory.body.data.items[0].actorMemberId).toBeUndefined();
    });

    it('credits and debits through the ledger, rejecting negative balances', async () => {
      const member = await createInvestor();
      const admin = await seedStaff(MemberRole.Admin);
      const credited = await post(`/wallets/admin/members/${member.memberId}/adjust`, admin)
        .send({ type: WalletTransactionType.AdminCredit, amountMinor: 5000, reason: 'Finance adjustment' })
        .expect(200);
      expect(credited.body.data).toMatchObject({
        availableMinor: 5000,
        reservedMinor: 0,
        totalCreditedMinor: 5000,
        totalDebitedMinor: 0,
      });
      const debited = await post(`/wallets/admin/members/${member.memberId}/adjust`, admin)
        .send({ type: WalletTransactionType.AdminDebit, amountMinor: 2000, reason: 'Correction' })
        .expect(200);
      expect(debited.body.data).toMatchObject({
        availableMinor: 3000,
        reservedMinor: 0,
        totalCreditedMinor: 5000,
        totalDebitedMinor: 2000,
      });
      // An overdraw is rejected and leaves no ledger entry.
      await post(`/wallets/admin/members/${member.memberId}/adjust`, admin)
        .send({ type: WalletTransactionType.AdminDebit, amountMinor: 3001, reason: 'Overdraw' })
        .expect(409);
      // Reserved / settlement / commission types cannot be used as adjustments.
      await post(`/wallets/admin/members/${member.memberId}/adjust`, admin)
        .send({ type: WalletTransactionType.Reversal, amountMinor: 100, reason: 'Not allowed' })
        .expect(400);
      // A reason is mandatory and amounts must be positive integers.
      await post(`/wallets/admin/members/${member.memberId}/adjust`, admin)
        .send({ type: WalletTransactionType.AdminCredit, amountMinor: 100 })
        .expect(400);
      await post(`/wallets/admin/members/${member.memberId}/adjust`, admin)
        .send({ type: WalletTransactionType.AdminCredit, amountMinor: 1.5, reason: 'Float' })
        .expect(400);

      const ledger = await walletTransactionModel
        .find({ memberId: member.memberId })
        .sort({ recordedAt: 1 })
        .lean()
        .exec();
      expect(ledger).toHaveLength(2);
      expect(ledger[0]).toMatchObject({
        type: WalletTransactionType.AdminCredit,
        direction: 'CREDIT',
        amountMinor: 5000,
        previousAvailableMinor: 0,
        newAvailableMinor: 5000,
        previousReservedMinor: 0,
        newReservedMinor: 0,
        reason: 'Finance adjustment',
      });
      expect(ledger[1]).toMatchObject({
        type: WalletTransactionType.AdminDebit,
        direction: 'DEBIT',
        amountMinor: 2000,
        previousAvailableMinor: 5000,
        newAvailableMinor: 3000,
        reason: 'Correction',
      });
      expect(auditEvents.map((event) => event.action)).toContain('wallet.adjusted');
      const wallets = await get(`/wallets/admin?member=${member.memberId}`, admin).expect(200);
      expect(wallets.body.data.total).toBe(1);
      const detail = await get(`/wallets/admin/members/${member.memberId}`, admin).expect(200);
      expect(detail.body.data.availableMinor).toBe(3000);
      const transactions = await get(
        `/wallets/admin/transactions?member=${member.memberId}&type=ADMIN_CREDIT`,
        admin,
      ).expect(200);
      expect(transactions.body.data.total).toBe(1);
      expect(transactions.body.data.items[0].actorMemberId).toBeTruthy();
    });

    it('handles duplicate adjustment requests idempotently', async () => {
      const member = await createInvestor();
      const admin = await seedStaff(MemberRole.Admin);
      const payload = {
        type: WalletTransactionType.AdminCredit,
        amountMinor: 1500,
        reason: 'Idempotent credit',
        idempotencyKey: 'adj-idem-1',
      };
      const first = await post(`/wallets/admin/members/${member.memberId}/adjust`, admin)
        .send(payload)
        .expect(200);
      const second = await post(`/wallets/admin/members/${member.memberId}/adjust`, admin)
        .send(payload)
        .expect(200);
      expect(second.body.data.availableMinor).toBe(1500);
      expect(first.body.data.availableMinor).toBe(1500);
      expect(await walletTransactionModel.countDocuments({ memberId: member.memberId })).toBe(1);
    });

    it('serialises concurrent wallet transactions without inconsistent balances', async () => {
      const member = await createInvestor();
      const admin = await seedStaff(MemberRole.Admin);
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, index) =>
          post(`/wallets/admin/members/${member.memberId}/adjust`, admin).send({
            type: WalletTransactionType.AdminCredit,
            amountMinor: 100,
            reason: `Concurrent credit ${index}`,
            idempotencyKey: `concurrent-${index}`,
          }),
        ),
      );
      expect(results.every((response) => response.status === 200)).toBe(true);
      const wallet = await get('/wallets/me', member.token).expect(200);
      expect(wallet.body.data.availableMinor).toBe(800);
      expect(wallet.body.data.totalCreditedMinor).toBe(800);
      const ledger = await walletTransactionModel
        .find({ memberId: member.memberId })
        .sort({ recordedAt: 1, _id: 1 })
        .lean()
        .exec();
      expect(ledger).toHaveLength(8);
      let running = 0;
      for (const entry of ledger) {
        expect(entry.previousAvailableMinor).toBe(running);
        running += Number(entry.amountMinor);
        expect(entry.newAvailableMinor).toBe(running);
      }
      expect(running).toBe(800);

      // The same idempotency key fired concurrently yields one ledger entry.
      const duplicateResults = await Promise.all(
        Array.from({ length: 4 }, () =>
          post(`/wallets/admin/members/${member.memberId}/adjust`, admin).send({
            type: WalletTransactionType.AdminCredit,
            amountMinor: 50,
            reason: 'Same key race',
            idempotencyKey: 'same-key-race',
          }),
        ),
      );
      expect(duplicateResults.every((response) => response.status === 200)).toBe(true);
      expect(await walletTransactionModel.countDocuments({ idempotencyKey: 'SAME-KEY-RACE' })).toBe(1);
      const after = await get('/wallets/me', member.token).expect(200);
      expect(after.body.data.availableMinor).toBe(850);
    });

    it('enforces RBAC on wallet endpoints', async () => {
      const member = await createInvestor();
      const support = await seedStaff(MemberRole.Support);
      const admin = await seedStaff(MemberRole.Admin);
      await get('/wallets/admin', member.token).expect(403);
      await get('/wallets/admin', support).expect(200);
      await get('/wallets/admin').expect(401);
      await post(`/wallets/admin/members/${member.memberId}/adjust`, support)
        .send({ type: WalletTransactionType.AdminCredit, amountMinor: 100, reason: 'No' })
        .expect(403);
      await post(`/wallets/admin/members/${member.memberId}/adjust`, member.token)
        .send({ type: WalletTransactionType.AdminCredit, amountMinor: 100, reason: 'No' })
        .expect(403);
      await post('/wallets/admin/payouts', support)
        .send({
          memberId: member.memberId,
          amountMinor: 100,
          settlementReference: 'RBAC-1',
          settlementDate: '2026-02-01T00:00:00.000Z',
        })
        .expect(403);
      await get(`/wallets/admin/members/${member.memberId}`, admin).expect(200);
    });
  });

  // ---- Commission integration --------------------------------------------

  describe('Commission and wallet integration', () => {
    it('does not credit a PENDING commission and credits an APPROVED commission exactly once', async () => {
      const { admin, sponsor, investment, commission } = await createPendingCommission();
      const before = await get('/wallets/me', sponsor.token).expect(200);
      expect(before.body.data.availableMinor).toBe(0);
      expect(
        await walletTransactionModel.countDocuments({ sourceReference: commission.reference }),
      ).toBe(0);

      const approved = await post(`/commissions/admin/${commission.reference}/approve`, admin).expect(200);
      expect(approved.body.data.status).toBe(CommissionStatus.Approved);
      const wallet = await get('/wallets/me', sponsor.token).expect(200);
      expect(wallet.body.data).toMatchObject({
        availableMinor: commission.commissionAmountMinor,
        reservedMinor: 0,
        totalCreditedMinor: commission.commissionAmountMinor,
        totalDebitedMinor: 0,
      });
      const credits = await walletTransactionModel
        .find({ memberId: sponsor.memberId, type: WalletTransactionType.CommissionCredit })
        .lean()
        .exec();
      expect(credits).toHaveLength(1);
      expect(credits[0]).toMatchObject({
        sourceReference: commission.reference,
        currency: 'USD',
        direction: 'CREDIT',
        amountMinor: commission.commissionAmountMinor,
      });
      expect((credits[0].metadata as Record<string, unknown>).investmentReference).toBe(
        investment.reference,
      );

      // Repeated approvals are idempotent and never duplicate the credit.
      await post(`/commissions/admin/${commission.reference}/approve`, admin).expect(200);
      await post(`/commissions/admin/${commission.reference}/approve`, admin).expect(200);
      expect(
        await walletTransactionModel.countDocuments({ sourceReference: commission.reference }),
      ).toBe(1);
      const after = await get('/wallets/me', sponsor.token).expect(200);
      expect(after.body.data.availableMinor).toBe(commission.commissionAmountMinor);
    });

    it('serialises concurrent commission approvals without duplicating wallet credits', async () => {
      const { admin, sponsor, commission } = await createPendingCommission();
      const responses = await Promise.all(
        Array.from({ length: 5 }, () =>
          post(`/commissions/admin/${commission.reference}/approve`, admin),
        ),
      );
      expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200, 200]);
      expect(
        await walletTransactionModel.countDocuments({
          memberId: sponsor.memberId,
          type: WalletTransactionType.CommissionCredit,
        }),
      ).toBe(1);
      const wallet = await get('/wallets/me', sponsor.token).expect(200);
      expect(wallet.body.data.availableMinor).toBe(commission.commissionAmountMinor);
    });

    it('rolls back the commission approval when the wallet credit fails', async () => {
      const { admin, sponsor, investor, investment } = await createPendingCommission();
      const storedInvestment = await investmentModel.findOne({ reference: investment.reference }).lean().exec();
      const storedSponsor = await memberModel.findOne({ memberId: sponsor.memberId }).lean().exec();
      const reference = 'CMFAILWALLET0000000000000001';
      await commissionModel.create({
        reference,
        sourceInvestmentReference: investment.reference,
        sourceInvestmentRef: new mongoose.Types.ObjectId(String(storedInvestment?._id)),
        investmentApprovalReference: 'APFAILED00000000000000000001',
        investmentApprovalRef: new mongoose.Types.ObjectId(),
        cycleId: 'IC-WALLET',
        beneficiaryMemberId: sponsor.memberId,
        beneficiaryRef: new mongoose.Types.ObjectId(String(storedSponsor?._id)),
        sourceInvestorMemberId: investor.memberId,
        generation: 1,
        originalAmountMinor: 25000,
        commissionRateBps: 1000,
        commissionAmountMinor: 2500,
        currency: 'EUR',
        commissionRuleVersion: 'CR-1',
        status: CommissionStatus.Pending,
      });

      // EUR is outside the supported wallet currencies: the wallet credit fails.
      await post(`/commissions/admin/${reference}/approve`, admin).expect(400);
      const stored = await commissionModel.findOne({ reference }).lean().exec();
      expect(stored?.status).toBe(CommissionStatus.Pending);
      expect(stored?.approvedBy).toBeNull();
      expect(await walletTransactionModel.countDocuments({ sourceReference: reference })).toBe(0);
      expect(await walletTransactionModel.countDocuments({ memberId: sponsor.memberId })).toBe(0);
      // The pre-existing PENDING commission from the helper was never approved either.
      const untouched = await commissionModel
        .findOne({ sourceInvestmentReference: investment.reference, currency: 'USD' })
        .lean()
        .exec();
      expect(untouched?.status).toBe(CommissionStatus.Pending);
    });

    it('keeps commission amount, currency, beneficiary and rule version immutable through the API', async () => {
      const { admin, sponsor, commission } = await createPendingCommission();
      const original = await commissionModel.findOne({ reference: commission.reference }).lean().exec();
      await post(`/commissions/admin/${commission.reference}/approve`, admin)
        .send({ commissionAmountMinor: 1, beneficiaryMemberId: 'RKHACK000000' })
        .expect(200);
      const stored = await commissionModel.findOne({ reference: commission.reference }).lean().exec();
      expect(stored?.status).toBe(CommissionStatus.Approved);
      expect(stored?.commissionAmountMinor).toBe(original?.commissionAmountMinor);
      expect(stored?.currency).toBe(original?.currency);
      expect(stored?.beneficiaryMemberId).toBe(sponsor.memberId);
      expect(stored?.commissionRuleVersion).toBe(original?.commissionRuleVersion);
      const wallet = await get('/wallets/me', sponsor.token).expect(200);
      expect(wallet.body.data.availableMinor).toBe(commission.commissionAmountMinor);
    });

    it('reconciles a PAID commission with one payout settlement and no double debit', async () => {
      const { admin, sponsor, commission } = await createPendingCommission();
      await post(`/commissions/admin/${commission.reference}/approve`, admin).expect(200);

      // Paying without a recorded settlement is impossible.
      await post(`/commissions/admin/${commission.reference}/pay`, admin)
        .send({ settlementReference: 'PAY-NONE' })
        .expect(409);

      // A settlement belonging to another member cannot settle this commission.
      const other = await createInvestor();
      await post(`/wallets/admin/members/${other.memberId}/adjust`, admin)
        .send({ type: WalletTransactionType.AdminCredit, amountMinor: 100, reason: 'Seed balance' })
        .expect(200);
      await post('/wallets/admin/payouts', admin)
        .send({
          memberId: other.memberId,
          amountMinor: 100,
          settlementReference: 'PAY-OTHER',
          settlementDate: '2026-02-01T00:00:00.000Z',
        })
        .expect(201);
      await post(`/commissions/admin/${commission.reference}/pay`, admin)
        .send({ settlementReference: 'PAY-OTHER' })
        .expect(409);

      const payout = await post('/wallets/admin/payouts', admin)
        .send({
          memberId: sponsor.memberId,
          amountMinor: commission.commissionAmountMinor,
          settlementReference: 'PAY-COMM',
          settlementDate: '2026-02-01T12:00:00.000Z',
          commissionReferences: [commission.reference],
        })
        .expect(201);
      const payoutReference = payout.body.data.reference as string;

      // The wallet is credited once and debited once by the payout settlement.
      const walletAfterPayout = await get('/wallets/me', sponsor.token).expect(200);
      expect(walletAfterPayout.body.data).toMatchObject({
        availableMinor: 0,
        reservedMinor: 0,
        totalCreditedMinor: commission.commissionAmountMinor,
        totalDebitedMinor: commission.commissionAmountMinor,
      });
      const payoutEntries = await walletTransactionModel
        .find({ sourceReference: payoutReference })
        .sort({ recordedAt: 1 })
        .lean()
        .exec();
      expect(payoutEntries.map((entry) => entry.type)).toEqual([
        WalletTransactionType.PayoutReservation,
        WalletTransactionType.PayoutSettlement,
      ]);
      expect(payoutEntries[1].previousReservedMinor).toBe(commission.commissionAmountMinor);
      expect(payoutEntries[1].newReservedMinor).toBe(0);

      // Wallet settlement does not mark the commission PAID by itself.
      const beforePay = await commissionModel.findOne({ reference: commission.reference }).lean().exec();
      expect(beforePay?.status).toBe(CommissionStatus.Approved);

      const paid = await post(`/commissions/admin/${commission.reference}/pay`, admin)
        .send({ settlementReference: 'PAY-COMM' })
        .expect(200);
      expect(paid.body.data.status).toBe(CommissionStatus.Paid);
      expect(paid.body.data.settlementReference).toBe('PAY-COMM');
      const stored = await commissionModel.findOne({ reference: commission.reference }).lean().exec();
      expect(stored?.payoutReference).toBe(payoutReference);

      // Marking PAID adds no extra wallet entry: the money is counted once.
      const entries = await walletTransactionModel.find({ memberId: sponsor.memberId }).lean().exec();
      expect(entries).toHaveLength(3);
      const walletFinal = await get('/wallets/me', sponsor.token).expect(200);
      expect(walletFinal.body.data).toMatchObject({
        availableMinor: 0,
        reservedMinor: 0,
        totalCreditedMinor: commission.commissionAmountMinor,
        totalDebitedMinor: commission.commissionAmountMinor,
      });
      const report = await get('/wallets/admin/reconciliation', admin).expect(200);
      expect(report.body.data.ok).toBe(true);
      expect(report.body.data.issues).toEqual([]);
    });

    it('reverses an APPROVED commission with a compensating entry and rejects negative balances', async () => {
      const { admin, sponsor, commission } = await createPendingCommission();
      await post(`/commissions/admin/${commission.reference}/approve`, admin).expect(200);
      const reversed = await post(`/commissions/admin/${commission.reference}/reverse`, admin)
        .send({ reason: 'Duplicate generation' })
        .expect(200);
      expect(reversed.body.data.status).toBe(CommissionStatus.Reversed);
      const wallet = await get('/wallets/me', sponsor.token).expect(200);
      expect(wallet.body.data).toMatchObject({
        availableMinor: 0,
        reservedMinor: 0,
        totalCreditedMinor: commission.commissionAmountMinor,
        totalDebitedMinor: commission.commissionAmountMinor,
      });
      const entries = await walletTransactionModel
        .find({ memberId: sponsor.memberId })
        .sort({ recordedAt: 1 })
        .lean()
        .exec();
      expect(entries.map((entry) => entry.type)).toEqual([
        WalletTransactionType.CommissionCredit,
        WalletTransactionType.Reversal,
      ]);
      expect(entries[1]).toMatchObject({
        amountMinor: commission.commissionAmountMinor,
        direction: 'DEBIT',
        previousAvailableMinor: commission.commissionAmountMinor,
        newAvailableMinor: 0,
        reason: 'Duplicate generation',
      });

      // A second commission whose funds were already paid out cannot be reversed.
      const second = await createPendingCommission('IC-WALLET-2');
      await post(`/commissions/admin/${second.commission.reference}/approve`, admin).expect(200);
      await post('/wallets/admin/payouts', admin)
        .send({
          memberId: second.sponsor.memberId,
          amountMinor: second.commission.commissionAmountMinor,
          settlementReference: 'PAY-SPENT',
          settlementDate: '2026-02-02T00:00:00.000Z',
        })
        .expect(201);
      await post(`/commissions/admin/${second.commission.reference}/reverse`, admin)
        .send({ reason: 'Too late' })
        .expect(409);
      const stillApproved = await commissionModel
        .findOne({ reference: second.commission.reference })
        .lean()
        .exec();
      expect(stillApproved?.status).toBe(CommissionStatus.Approved);
      expect(
        await walletTransactionModel.countDocuments({
          sourceReference: second.commission.reference,
          type: WalletTransactionType.Reversal,
        }),
      ).toBe(0);
      const secondWallet = await get('/wallets/me', second.sponsor.token).expect(200);
      expect(secondWallet.body.data.availableMinor).toBe(0);
      expect(secondWallet.body.data.totalCreditedMinor).toBe(second.commission.commissionAmountMinor);
      expect(secondWallet.body.data.totalDebitedMinor).toBe(second.commission.commissionAmountMinor);
    });
  });

  // ---- Payouts -----------------------------------------------------------

  describe('Payout records', () => {
    it('records externally settled payouts with unique settlement references', async () => {
      const member = await createInvestor();
      const admin = await seedStaff(MemberRole.Admin);
      await post(`/wallets/admin/members/${member.memberId}/adjust`, admin)
        .send({ type: WalletTransactionType.AdminCredit, amountMinor: 5000, reason: 'Seed balance' })
        .expect(200);

      const created = await post('/wallets/admin/payouts', admin)
        .send({
          memberId: member.memberId,
          amountMinor: 2000,
          settlementReference: 'BANK-TXN-1',
          settlementDate: '2026-02-01T12:00:00.000Z',
          description: 'External bank transfer',
        })
        .expect(201);
      expect(created.body.data).toMatchObject({
        settlementReference: 'BANK-TXN-1',
        memberId: member.memberId,
        amountMinor: 2000,
        currency: 'USD',
        status: 'SETTLED',
        settlementDate: '2026-02-01T12:00:00.000Z',
        commissionReferences: [],
      });
      expect(created.body.data.recordedBy).toBeTruthy();

      const wallet = await get('/wallets/me', member.token).expect(200);
      expect(wallet.body.data).toMatchObject({
        availableMinor: 3000,
        reservedMinor: 0,
        totalCreditedMinor: 5000,
        totalDebitedMinor: 2000,
      });
      const entries = await walletTransactionModel
        .find({ memberId: member.memberId })
        .sort({ recordedAt: 1 })
        .lean()
        .exec();
      expect(entries.map((entry) => entry.type)).toEqual([
        WalletTransactionType.AdminCredit,
        WalletTransactionType.PayoutReservation,
        WalletTransactionType.PayoutSettlement,
      ]);
      expect(entries[1]).toMatchObject({
        amountMinor: 2000,
        direction: 'TRANSFER',
        previousAvailableMinor: 5000,
        newAvailableMinor: 3000,
        previousReservedMinor: 0,
        newReservedMinor: 2000,
      });
      expect(entries[2]).toMatchObject({
        amountMinor: 2000,
        direction: 'DEBIT',
        previousAvailableMinor: 3000,
        newAvailableMinor: 3000,
        previousReservedMinor: 2000,
        newReservedMinor: 0,
      });

      // Settlement references are unique: a duplicate is rejected without any movement.
      await post('/wallets/admin/payouts', admin)
        .send({
          memberId: member.memberId,
          amountMinor: 2000,
          settlementReference: 'BANK-TXN-1',
          settlementDate: '2026-02-01T12:00:00.000Z',
        })
        .expect(409);
      expect(await payoutModel.countDocuments({ settlementReference: 'BANK-TXN-1' })).toBe(1);
      expect(await walletTransactionModel.countDocuments({ memberId: member.memberId })).toBe(3);
      const unchanged = await get('/wallets/me', member.token).expect(200);
      expect(unchanged.body.data.availableMinor).toBe(3000);

      // Member payout history is own-only and never exposes the recording actor.
      const own = await get('/wallets/me/payouts', member.token).expect(200);
      expect(own.body.data.total).toBe(1);
      expect(own.body.data.items[0].settlementReference).toBe('BANK-TXN-1');
      expect(own.body.data.items[0].recordedBy).toBeUndefined();
      await get('/wallets/me/payouts').expect(401);
      const other = await createInvestor();
      const otherPayouts = await get('/wallets/me/payouts', other.token).expect(200);
      expect(otherPayouts.body.data.total).toBe(0);

      // Administrative listing, detail and audit trail.
      const list = await get(`/wallets/admin/payouts?member=${member.memberId}`, admin).expect(200);
      expect(list.body.data.total).toBe(1);
      expect(list.body.data.items[0].recordedBy).toBeTruthy();
      const detail = await get(`/wallets/admin/payouts/${created.body.data.reference}`, admin).expect(200);
      expect(detail.body.data.reference).toBe(created.body.data.reference);
      await get('/wallets/admin/payouts/POUNKNOWN0000000000000000', admin).expect(404);
      expect(auditEvents.map((event) => event.action)).toContain('payout.settlement.recorded');
    });

    it('rejects payouts exceeding the available balance without corrupting wallet state', async () => {
      const member = await createInvestor();
      const admin = await seedStaff(MemberRole.Admin);
      await post('/wallets/admin/payouts', admin)
        .send({
          memberId: member.memberId,
          amountMinor: 5000,
          settlementReference: 'BANK-OVERDRAW',
          settlementDate: '2026-02-01T00:00:00.000Z',
        })
        .expect(409);
      expect(await payoutModel.countDocuments({})).toBe(0);
      expect(await walletTransactionModel.countDocuments({ memberId: member.memberId })).toBe(0);
      const wallet = await get('/wallets/me', member.token).expect(200);
      expect(wallet.body.data.availableMinor).toBe(0);
      expect(wallet.body.data.reservedMinor).toBe(0);
      expect(wallet.body.data.totalDebitedMinor).toBe(0);

      // An unknown commission reference also rolls the payout back completely.
      await post(`/wallets/admin/members/${member.memberId}/adjust`, admin)
        .send({ type: WalletTransactionType.AdminCredit, amountMinor: 5000, reason: 'Seed balance' })
        .expect(200);
      await post('/wallets/admin/payouts', admin)
        .send({
          memberId: member.memberId,
          amountMinor: 1000,
          settlementReference: 'BANK-BAD-COMM',
          settlementDate: '2026-02-01T00:00:00.000Z',
          commissionReferences: ['CMUNKNOWN0000000000000000'],
        })
        .expect(404);
      expect(await payoutModel.countDocuments({})).toBe(0);
      expect(await walletTransactionModel.countDocuments({ memberId: member.memberId })).toBe(1);
      const after = await get('/wallets/me', member.token).expect(200);
      expect(after.body.data).toMatchObject({ availableMinor: 5000, reservedMinor: 0, totalDebitedMinor: 0 });
    });

    it('prevents allocating one commission to two payouts', async () => {
      const { admin, sponsor, commission } = await createPendingCommission();
      await post(`/wallets/admin/members/${sponsor.memberId}/adjust`, admin)
        .send({ type: WalletTransactionType.AdminCredit, amountMinor: 5000, reason: 'Extra funds' })
        .expect(200);
      await post(`/commissions/admin/${commission.reference}/approve`, admin).expect(200);

      await post('/wallets/admin/payouts', admin)
        .send({
          memberId: sponsor.memberId,
          amountMinor: commission.commissionAmountMinor,
          settlementReference: 'BANK-ALLOC-1',
          settlementDate: '2026-02-01T00:00:00.000Z',
          commissionReferences: [commission.reference],
        })
        .expect(201);
      await post('/wallets/admin/payouts', admin)
        .send({
          memberId: sponsor.memberId,
          amountMinor: commission.commissionAmountMinor,
          settlementReference: 'BANK-ALLOC-2',
          settlementDate: '2026-02-02T00:00:00.000Z',
          commissionReferences: [commission.reference],
        })
        .expect(409);
      expect(await payoutModel.countDocuments({})).toBe(1);
      const stored = await commissionModel.findOne({ reference: commission.reference }).lean().exec();
      expect(stored?.status).toBe(CommissionStatus.Approved);
      expect(stored?.payoutReference).toBeTruthy();
    });

    it('rejects allocating more commission value than the payout amount', async () => {
      const { admin, sponsor, commission } = await createPendingCommission();
      await post(`/commissions/admin/${commission.reference}/approve`, admin).expect(200);
      await post(`/wallets/admin/members/${sponsor.memberId}/adjust`, admin)
        .send({ type: WalletTransactionType.AdminCredit, amountMinor: 5000, reason: 'Extra funds' })
        .expect(200);
      await post('/wallets/admin/payouts', admin)
        .send({
          memberId: sponsor.memberId,
          amountMinor: commission.commissionAmountMinor - 1,
          settlementReference: 'BANK-TOO-LOW',
          settlementDate: '2026-02-01T00:00:00.000Z',
          commissionReferences: [commission.reference],
        })
        .expect(409);
      expect(await payoutModel.countDocuments({})).toBe(0);
      const stored = await commissionModel.findOne({ reference: commission.reference }).lean().exec();
      expect(stored?.payoutReference).toBeNull();
    });
  });

  // ---- Renewal rewards ---------------------------------------------------

  describe('Renewal rewards points', () => {
    it('keeps points in a separate domain and never converts them into cash', async () => {
      const member = await createInvestor();
      const admin = await seedStaff(MemberRole.Admin);
      const initial = await get('/rewards/me', member.token).expect(200);
      expect(initial.body.data).toMatchObject({
        memberId: member.memberId,
        pointsBalance: 0,
        totalCreditedPoints: 0,
        totalDebitedPoints: 0,
      });

      const credited = await post(`/rewards/admin/accounts/${member.memberId}/adjust`, admin)
        .send({ direction: 'CREDIT', points: 100, reason: 'Goodwill points' })
        .expect(200);
      expect(credited.body.data.transaction).toMatchObject({
        type: RewardTransactionType.AdminCredit,
        direction: 'CREDIT',
        points: 100,
        previousBalancePoints: 0,
        newBalancePoints: 100,
      });
      expect(credited.body.data.account.pointsBalance).toBe(100);

      // Cash wallet is untouched and still holds USD only.
      const wallet = await get('/wallets/me', member.token).expect(200);
      expect(wallet.body.data).toMatchObject({
        currency: 'USD',
        availableMinor: 0,
        totalCreditedMinor: 0,
      });
      expect(await walletTransactionModel.countDocuments({ memberId: member.memberId })).toBe(0);

      // Points cannot be sent to a wallet endpoint and wallet endpoints reject points fields.
      await post(`/wallets/admin/members/${member.memberId}/adjust`, admin)
        .send({ direction: 'CREDIT', points: 100, reason: 'Points as cash' })
        .expect(400);
      await post(`/rewards/admin/accounts/${member.memberId}/adjust`, admin)
        .send({ direction: 'CREDIT', points: 10, reason: 'Cash as points', currency: 'USD', amountMinor: 100 })
        .expect(400);
      await post(`/rewards/me/convert`, member.token).expect(404);
      const walletAfter = await get('/wallets/me', member.token).expect(200);
      expect(walletAfter.body.data.availableMinor).toBe(0);
      expect(await rewardsAccountModel.countDocuments({ memberId: member.memberId })).toBe(1);
    });

    it('handles duplicate point transactions idempotently', async () => {
      const member = await createInvestor();
      const admin = await seedStaff(MemberRole.Admin);
      const payload = {
        direction: 'CREDIT',
        points: 40,
        reason: 'Idempotent points',
        idempotencyKey: 'pts-idem-1',
      };
      const first = await post(`/rewards/admin/accounts/${member.memberId}/adjust`, admin)
        .send(payload)
        .expect(200);
      const second = await post(`/rewards/admin/accounts/${member.memberId}/adjust`, admin)
        .send(payload)
        .expect(200);
      expect(second.body.data.transaction.reference).toBe(first.body.data.transaction.reference);
      expect(second.body.data.account.pointsBalance).toBe(40);
      expect(await rewardsTransactionModel.countDocuments({ memberId: member.memberId })).toBe(1);

      // The same idempotency key fired concurrently also yields one entry.
      const concurrent = await Promise.all(
        Array.from({ length: 4 }, () =>
          post(`/rewards/admin/accounts/${member.memberId}/adjust`, admin).send({
            direction: 'CREDIT',
            points: 10,
            reason: 'Same key race',
            idempotencyKey: 'pts-race-1',
          }),
        ),
      );
      expect(concurrent.every((response) => response.status === 200)).toBe(true);
      expect(await rewardsTransactionModel.countDocuments({ idempotencyKey: 'PTS-RACE-1' })).toBe(1);
      const account = await get('/rewards/me', member.token).expect(200);
      expect(account.body.data.pointsBalance).toBe(50);
    });

    it('requires a reason, rejects overdrafts and denies member or non-management adjustments', async () => {
      const member = await createInvestor();
      const admin = await seedStaff(MemberRole.Admin);
      const support = await seedStaff(MemberRole.Support);

      await post(`/rewards/admin/accounts/${member.memberId}/adjust`, admin)
        .send({ direction: 'CREDIT', points: 10 })
        .expect(400);
      await post(`/rewards/admin/accounts/${member.memberId}/adjust`, admin)
        .send({ direction: 'CREDIT', points: 1.5, reason: 'Fraction' })
        .expect(400);
      await post(`/rewards/admin/accounts/${member.memberId}/adjust`, admin)
        .send({ direction: 'DEBIT', points: 10, reason: 'No balance' })
        .expect(409);

      await post(`/rewards/admin/accounts/${member.memberId}/adjust`, member.token)
        .send({ direction: 'CREDIT', points: 10, reason: 'Self service' })
        .expect(403);
      await post(`/rewards/admin/accounts/${member.memberId}/adjust`, support)
        .send({ direction: 'CREDIT', points: 10, reason: 'Support' })
        .expect(403);
      await post(`/rewards/admin/accounts/${member.memberId}/adjust`)
        .send({ direction: 'CREDIT', points: 10, reason: 'Anonymous' })
        .expect(401);
      await get('/rewards/admin/accounts', member.token).expect(403);
      await get('/rewards/admin/accounts').expect(401);
      await get('/rewards/admin/accounts', support).expect(200);
      await post('/rewards/me/adjust', member.token)
        .send({ direction: 'CREDIT', points: 10, reason: 'No' })
        .expect(404);
      expect(await rewardsTransactionModel.countDocuments({})).toBe(0);
      expect(auditEvents.map((event) => event.action)).not.toContain('rewards.adjusted');
    });

    it('reverses points entries with compensating entries that preserve the original', async () => {
      const member = await createInvestor();
      const admin = await seedStaff(MemberRole.Admin);
      const credit = await post(`/rewards/admin/accounts/${member.memberId}/adjust`, admin)
        .send({ direction: 'CREDIT', points: 100, reason: 'Initial credit' })
        .expect(200);
      const originalReference = credit.body.data.transaction.reference as string;

      await post(`/rewards/admin/transactions/${originalReference}/reverse`, admin).send({}).expect(400);
      const reversed = await post(`/rewards/admin/transactions/${originalReference}/reverse`, admin)
        .send({ reason: 'Entered in error' })
        .expect(200);
      expect(reversed.body.data.transaction).toMatchObject({
        type: RewardTransactionType.Reversal,
        direction: 'DEBIT',
        points: 100,
        previousBalancePoints: 100,
        newBalancePoints: 0,
        referenceTransactionReference: originalReference,
        reason: 'Entered in error',
      });
      expect(reversed.body.data.account.pointsBalance).toBe(0);

      const entries = await rewardsTransactionModel
        .find({ memberId: member.memberId })
        .sort({ recordedAt: 1 })
        .lean()
        .exec();
      expect(entries).toHaveLength(2);
      // The original entry is untouched.
      expect(entries[0]).toMatchObject({
        reference: originalReference,
        type: RewardTransactionType.AdminCredit,
        direction: 'CREDIT',
        points: 100,
        newBalancePoints: 100,
        reason: 'Initial credit',
      });
      // Reversing twice returns the same compensating entry and never duplicates it.
      const again = await post(`/rewards/admin/transactions/${originalReference}/reverse`, admin)
        .send({ reason: 'Entered in error' })
        .expect(200);
      expect(again.body.data.transaction.reference).toBe(reversed.body.data.transaction.reference);
      expect(await rewardsTransactionModel.countDocuments({ type: RewardTransactionType.Reversal })).toBe(1);
      // A reversal entry itself cannot be reversed.
      await post(
        `/rewards/admin/transactions/${reversed.body.data.transaction.reference}/reverse`,
        admin,
      )
        .send({ reason: 'Reverse the reversal' })
        .expect(409);
      await post('/rewards/admin/transactions/RWUNKNOWN0000000000000000/reverse', admin)
        .send({ reason: 'Missing' })
        .expect(404);

      // Reversing a debit credits the points back.
      await post(`/rewards/admin/accounts/${member.memberId}/adjust`, admin)
        .send({ direction: 'CREDIT', points: 50, reason: 'Top up' })
        .expect(200);
      const debit = await post(`/rewards/admin/accounts/${member.memberId}/adjust`, admin)
        .send({ direction: 'DEBIT', points: 30, reason: 'Manual debit' })
        .expect(200);
      const restored = await post(
        `/rewards/admin/transactions/${debit.body.data.transaction.reference}/reverse`,
        admin,
      )
        .send({ reason: 'Debit was wrong' })
        .expect(200);
      expect(restored.body.data.transaction).toMatchObject({
        type: RewardTransactionType.Reversal,
        direction: 'CREDIT',
        points: 30,
      });
      expect(restored.body.data.account.pointsBalance).toBe(50);
      const report = await get('/rewards/admin/reconciliation', admin).expect(200);
      expect(report.body.data.ok).toBe(true);
      expect(report.body.data.issues).toEqual([]);
      expect(auditEvents.map((event) => event.action)).toContain('rewards.reversed');
    });

    it('isolates rewards accounts and history per member', async () => {
      const first = await createInvestor();
      const second = await createInvestor();
      const admin = await seedStaff(MemberRole.Admin);
      await post(`/rewards/admin/accounts/${first.memberId}/adjust`, admin)
        .send({ direction: 'CREDIT', points: 75, reason: 'Referral bonus placeholder' })
        .expect(200);
      const own = await get('/rewards/me/transactions', first.token).expect(200);
      expect(own.body.data.total).toBe(1);
      expect(own.body.data.items[0].points).toBe(75);
      expect(own.body.data.items[0].actorMemberId).toBeUndefined();
      const other = await get('/rewards/me', second.token).expect(200);
      expect(other.body.data.pointsBalance).toBe(0);
      const otherHistory = await get('/rewards/me/transactions', second.token).expect(200);
      expect(otherHistory.body.data.total).toBe(0);
      await get('/rewards/me').expect(401);
      await get('/rewards/me/transactions').expect(401);
      const accounts = await get(
        `/rewards/admin/accounts?member=${first.memberId}`,
        admin,
      ).expect(200);
      expect(accounts.body.data.total).toBe(1);
      const account = await get(`/rewards/admin/accounts/${first.memberId}`, admin).expect(200);
      expect(account.body.data.pointsBalance).toBe(75);
      const history = await get(
        `/rewards/admin/transactions?member=${first.memberId}&type=ADMIN_CREDIT`,
        admin,
      ).expect(200);
      expect(history.body.data.total).toBe(1);
      expect(history.body.data.items[0].actorMemberId).toBeTruthy();
    });
  });

 // ---- H-3: complete, bounded-memory wallet reconciliation ----------------

 describe('Complete wallet reconciliation (H-3)', () => {
 const seedLedgerRows = async (
  wallet: { reference: string; memberId: string; _id?: unknown },
  count: number,
  startBalance = 0,
 ): Promise<void> => {
  const rows: Record<string, unknown>[] = [];
  let balance = startBalance;
  for (let index = 0; index < count; index += 1) {
   const amount = 100;
   rows.push({
    reference: `WTH3${String(index).padStart(6, '0')}${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    walletReference: wallet.reference,
    walletRef: wallet._id,
    memberId: wallet.memberId,
    type: WalletTransactionType.AdminCredit,
    amountMinor: amount,
    currency: 'USD',
    direction: 'CREDIT',
    previousAvailableMinor: balance,
    newAvailableMinor: balance + amount,
    previousReservedMinor: 0,
    newReservedMinor: 0,
    sourceReference: `H3-${String(index).padStart(6, '0')}`,
    sourceType: 'ADMIN',
    idempotencyKey: `H3:${wallet.reference}:${index}`,
    description: 'H-3 reconciliation fixture entry',
    recordedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + index * 1000),
   });
   balance += amount;
  }
  await walletTransactionModel.insertMany(rows);
  await walletModel
   .updateOne(
    { reference: wallet.reference },
    { $set: { availableMinor: balance, totalCreditedMinor: balance } },
   )
   .exec();
 };

 it('reconciles an empty ledger without issues and reports completeness metadata', async () => {
  const admin = await seedStaff(MemberRole.Admin);
  const report = await get('/wallets/admin/reconciliation', admin).expect(200);
  expect(report.body.data).toMatchObject({
   ok: true,
   truncated: false,
   checkedWallets: 0,
   checkedTransactions: 0,
   checkedPayouts: 0,
   issues: [],
  });
  expect(report.body.data.processedBatches).toBeGreaterThanOrEqual(0);
  expect(report.body.data.interruptionReason).toBeUndefined();
 });

 it('reconciles fewer than 20,000 transactions exactly, as before', async () => {
  const admin = await seedStaff(MemberRole.Admin);
  const investor = await createInvestor();
  await get('/wallets/me', investor.token).expect(200);
  const wallet = await walletModel.findOne({ memberId: investor.memberId }).lean().exec();
  await seedLedgerRows(
   { reference: String(wallet?.reference), memberId: investor.memberId, _id: wallet?._id },
   25,
  );

  const report = await get('/wallets/admin/reconciliation', admin).expect(200);
  expect(report.body.data.ok).toBe(true);
  expect(report.body.data.truncated).toBe(false);
  expect(report.body.data.checkedTransactions).toBe(25);
  expect(report.body.data.issues).toEqual([]);
 });

 it('includes every transaction beyond 20,000 rows (no silent truncation)', async () => {
  const admin = await seedStaff(MemberRole.Admin);
  const investor = await createInvestor();
  await get('/wallets/me', investor.token).expect(200);
  const wallet = await walletModel.findOne({ memberId: investor.memberId }).lean().exec();
  const target = { reference: String(wallet?.reference), memberId: investor.memberId, _id: wallet?._id };

  // 20,001 entries: previously the 20,000-row limit hid the newest row, which
  // is exactly where the balance moved beyond the reported window.
  await seedLedgerRows(target, 20_001);

  const report = await get('/wallets/admin/reconciliation', admin).expect(200);
  expect(report.body.data.truncated).toBe(false);
  expect(report.body.data.checkedTransactions).toBeGreaterThanOrEqual(20_001);
  expect(report.body.data.ok).toBe(true);
  expect(report.body.data.issues).toEqual([]);
  // Every cursor batch was processed (batch size is 500 in the service).
  expect(report.body.data.processedBatches).toBeGreaterThan(1);
 });

 it('processes multiple cursor batches and still detects a genuine mismatch', async () => {
  const admin = await seedStaff(MemberRole.Admin);
  const investor = await createInvestor();
  await get('/wallets/me', investor.token).expect(200);
  const wallet = await walletModel.findOne({ memberId: investor.memberId }).lean().exec();
  const target = { reference: String(wallet?.reference), memberId: investor.memberId, _id: wallet?._id };
  await seedLedgerRows(target, 1_200);

  // Corrupt the stored balance only: the derived ledger total is correct, so
  // the report must still flag the wallet despite spanning several batches.
  await walletModel
   .updateOne({ reference: target.reference }, { $set: { availableMinor: 1 } })
   .exec();
  const report = await get('/wallets/admin/reconciliation', admin).expect(200);
  expect(report.body.data.ok).toBe(false);
  expect(report.body.data.truncated).toBe(false);
  expect(report.body.data.processedBatches).toBeGreaterThan(1);
  const mismatch = report.body.data.issues.filter(
   (issue: { code: string }) => issue.code === 'BALANCE_MISMATCH',
  );
  expect(mismatch).toHaveLength(1);
  expect(mismatch[0].walletReference).toBe(target.reference);
 });

 it('keeps reconciliation read-only: it never changes a balance or ledger entry', async () => {
  const admin = await seedStaff(MemberRole.Admin);
  const investor = await createInvestor();
  await get('/wallets/me', investor.token).expect(200);
  const wallet = await walletModel.findOne({ memberId: investor.memberId }).lean().exec();
  const target = { reference: String(wallet?.reference), memberId: investor.memberId, _id: wallet?._id };
  await seedLedgerRows(target, 10);
  await walletModel
   .updateOne({ reference: target.reference }, { $set: { availableMinor: 5 } })
   .exec();
  const beforeWallet = await walletModel.findOne({ reference: target.reference }).lean().exec();
  const beforeEntries = await walletTransactionModel.countDocuments({});

  const report = await get('/wallets/admin/reconciliation', admin).expect(200);
  expect(report.body.data.ok).toBe(false);

  const afterWallet = await walletModel.findOne({ reference: target.reference }).lean().exec();
  expect(afterWallet).toEqual(beforeWallet);
  expect(await walletTransactionModel.countDocuments({})).toBe(beforeEntries);
 });

 it('reports an incomplete scan as truncated and never asserts a definitive mismatch', async () => {
  const admin = await seedStaff(MemberRole.Admin);
  const investor = await createInvestor();
  await get('/wallets/me', investor.token).expect(200);
  const wallet = await walletModel.findOne({ memberId: investor.memberId }).lean().exec();
  const target = { reference: String(wallet?.reference), memberId: investor.memberId, _id: wallet?._id };
  await seedLedgerRows(target, 5);

  // Simulate an interrupted scan: the ledger cursor fails mid-flight.
  const failing = {
   sort: () => failing,
   batchSize: () => failing,
   cursor: () => ({
    [Symbol.asyncIterator]: async function* () {
     throw Object.assign(new Error('simulated connection loss'), { name: 'MongoNetworkError' });
    },
   }),
  };
  const spy = jest
   .spyOn(walletTransactionModel, 'find')
   .mockImplementationOnce((() => failing) as unknown as typeof walletTransactionModel.find);

  try {
   const report = await get('/wallets/admin/reconciliation', admin).expect(200);
   expect(report.body.data.truncated).toBe(true);
   expect(report.body.data.ok).toBe(false);
   expect(report.body.data.issues).toEqual([]);
   expect(String(report.body.data.interruptionReason)).toContain('LEDGER_SCAN_INTERRUPTED');
  } finally {
   spy.mockRestore();
  }
 });

 it('reconciles correctly while a concurrent wallet adjustment is committed', async () => {
  const admin = await seedStaff(MemberRole.Admin);
  const investor = await createInvestor();
  await get('/wallets/me', investor.token).expect(200);

  const [report, adjustment] = await Promise.all([
   get('/wallets/admin/reconciliation', admin).expect(200),
   post(`/wallets/admin/members/${investor.memberId}/adjust`, admin)
    .send({
     type: 'ADMIN_CREDIT',
     amountMinor: 500,
     reason: 'H-3 concurrency probe',
     idempotencyKey: 'h3-concurrent-1',
    })
    .expect(200),
  ]);
  expect(adjustment.body.data.availableMinor).toBe(500);
  // The report is a consistent snapshot: either it saw the credit (and the
  // wallet matches) or it did not (and the wallet still matched the ledger).
  expect(report.body.data.truncated).toBe(false);
 });
 });
});