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
import { InvestmentPackagesSeeder } from '../src/investments/investment-packages.seeder';
import { InvestmentStatus } from '../src/investments/enums/investment-status.enum';
import { MembershipPaymentStatus } from '../src/payments/enums/membership-payment-status.enum';
import { PaymentType } from '../src/payments/enums/payment-type.enum';
import { PAYMENT_PROVIDER } from '../src/payments/interfaces/payment-provider.interface';
import { WalletTransactionType } from '../src/wallets/enums/wallet-transaction-type.enum';
import { FakePaymentProvider } from './support/fake-payment-provider';

jest.setTimeout(180_000);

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

interface Actor extends Registered {
  token: string;
  internalId: string;
}

interface InvestmentFacts {
  reference: string;
  amountMinor: number;
  currency: string;
}

/**
 * Phase 8 — investment projects and allocations, immutable project financial
 * ledger, quarterly periods, versioned performance snapshots, distribution
 * policies, distribution batches and entitlements, wallet credit integration,
 * reconciliation reports, RBAC and member isolation.
 */
describe('Investment accounting and distributions (e2e)', () => {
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
  let projectModel: mongoose.Model<Record<string, unknown>>;
  let allocationModel: mongoose.Model<Record<string, unknown>>;
  let entryModel: mongoose.Model<Record<string, unknown>>;
  let periodModel: mongoose.Model<Record<string, unknown>>;
  let snapshotModel: mongoose.Model<Record<string, unknown>>;
  let policyModel: mongoose.Model<Record<string, unknown>>;
  let batchModel: mongoose.Model<Record<string, unknown>>;
  let entitlementModel: mongoose.Model<Record<string, unknown>>;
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
  const patch = (path: string, token?: string): request.Test => {
    const call = http().patch(`${API}${path}`);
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

  const createInvestor = async (): Promise<Actor> => {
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

  const createActiveInvestment = async (investor: Actor): Promise<InvestmentFacts> => {
    const created = await post('/investments/me', investor.token)
      .send({ packageId: PKG_250, idempotencyKey: `k-${Math.random().toString(36).slice(2, 12)}` })
      .expect(201);
    const investment = created.body.data.investment as InvestmentFacts;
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
    await post(`/commissions/admin/cycles/${cycleId}/open`, adminToken).expect(200);
  };

  const createActiveRule = async (adminToken: string, versionId: string, currency = 'USD'): Promise<void> => {
    await post('/commissions/admin/rules', adminToken)
      .send({ versionId, currency, rates: RATES, maxGeneration: 13, maxAggregateBps: 3000 })
      .expect(201);
    await post(`/commissions/admin/rules/${versionId}/activate`, adminToken).expect(200);
  };

  /** Creates an investor investment that holds an investment-cycle approval. */
  const createApprovedInvestment = async (
    adminToken: string,
    cycleId: string,
    investor?: Actor,
  ): Promise<{ actor: Actor; investment: InvestmentFacts }> => {
    const owner = investor ?? (await createInvestor());
    const investment = await createActiveInvestment(owner);
    await post(`/commissions/admin/approvals/investments/${investment.reference}`, adminToken)
      .send({ cycleId })
      .expect(200);
    return { actor: owner, investment };
  };

  const createProject = async (
    adminToken: string,
    overrides: Record<string, unknown> = {},
  ): Promise<{ reference: string; currency: string; status: string }> => {
    const response = await post('/accounting/admin/projects', adminToken)
      .send({
        name: `Riverside Project ${Math.random().toString(36).slice(2, 8)}`,
        description: 'Rental property project',
        category: 'RENTAL_PROPERTY',
        location: 'Austin, TX',
        currency: 'USD',
        startDate: '2026-01-01T00:00:00.000Z',
        ...overrides,
      })
      .expect(201);
    return response.body.data as { reference: string; currency: string; status: string };
  };

  const activateProject = async (adminToken: string, reference: string): Promise<void> => {
    await post(`/accounting/admin/projects/${reference}/status`, adminToken)
      .send({ status: 'ACTIVE', reason: 'Ready for allocations' })
      .expect(200);
  };

  const createPeriod = async (
    adminToken: string,
    year: number,
    quarter: number,
    open = true,
  ): Promise<string> => {
    const response = await post('/accounting/admin/periods', adminToken).send({ year, quarter }).expect(201);
    const reference = response.body.data.reference as string;
    if (open) {
      await post(`/accounting/admin/periods/${reference}/open`, adminToken).expect(200);
    }
    return reference;
  };

  const recordEntry = async (
    adminToken: string,
    projectReference: string,
    periodReference: string,
    overrides: Record<string, unknown> = {},
  ): Promise<{ reference: string; status: string; amountMinor: number; direction: string }> => {
    const response = await post('/accounting/admin/entries', adminToken)
      .send({
        projectReference,
        periodReference,
        entryType: 'REALIZED_INCOME',
        amountMinor: 100_000,
        transactionDate: '2026-02-10T00:00:00.000Z',
        sourceReference: `SRC-${Math.random().toString(36).slice(2, 12)}`,
        description: 'Monthly rental income received',
        ...overrides,
      })
      .expect(201);
    return response.body.data as { reference: string; status: string; amountMinor: number; direction: string };
  };

  const approveEntry = async (adminToken: string, reference: string): Promise<void> => {
    await post(`/accounting/admin/entries/${reference}/approve`, adminToken).expect(200);
  };

  const calculatePerformance = async (
    adminToken: string,
    projectReference: string,
    periodReference: string,
  ): Promise<Record<string, unknown>> => {
    const response = await post('/accounting/admin/performance/calculate', adminToken)
      .send({ projectReference, periodReference })
      .expect(201);
    return response.body.data as Record<string, unknown>;
  };

  const createActivePolicy = async (
    adminToken: string,
    overrides: Record<string, unknown> = {},
  ): Promise<{ version: string; status: string }> => {
    const created = await post('/accounting/admin/policies', adminToken)
      .send({
        description: 'Quarterly distribution policy',
        currency: 'USD',
        eligibleProjectCategories: ['RENTAL_PROPERTY'],
        allocationMethod: 'PRO_RATA_ORIGINAL_AMOUNT',
        reserveBps: 0,
        deductionBps: 0,
        walletCreditTiming: 'ON_APPROVAL',
        effectiveDate: '2026-01-01T00:00:00.000Z',
        ...overrides,
      })
      .expect(201);
    const version = created.body.data.version as string;
    await post(`/accounting/admin/policies/${version}/approve`, adminToken).expect(200);
    const activated = await post(`/accounting/admin/policies/${version}/activate`, adminToken).expect(200);
    return { version, status: activated.body.data.status as string };
  };

  /**
   * Builds a fully verified project/period/snapshot/policy/batch chain:
   * two investors are allocated PKG-USD-250 each, the project earns 60_000
   * distributable minor units, and a batch plan splits it pro rata.
   */
  const createCalculatedBatch = async (): Promise<{
    admin: string;
    projectReference: string;
    periodReference: string;
    snapshotReference: string;
    policyVersion: string;
    batchReference: string;
    investors: Array<{ actor: Actor; investment: InvestmentFacts }>;
    distributable: number;
  }> => {
    const admin = await seedStaff(MemberRole.Admin);
    const cycleId = `IC-ACC-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    await createCycle(admin, cycleId);
    await createActiveRule(admin, `CR-${cycleId}`);
    const project = await createProject(admin);
    await activateProject(admin, project.reference);
    const periodReference = await createPeriod(admin, 2026, 1);
    const investors = [
      await createApprovedInvestment(admin, cycleId),
      await createApprovedInvestment(admin, cycleId),
    ];
    for (const holder of investors) {
      await post('/accounting/admin/allocations', admin)
        .send({
          investmentReference: holder.investment.reference,
          projectReference: project.reference,
          allocationDate: '2026-01-15T00:00:00.000Z',
        })
        .expect(201);
    }
    const income = await recordEntry(admin, project.reference, periodReference, { amountMinor: 80_000 });
    const expense = await recordEntry(admin, project.reference, periodReference, {
      entryType: 'OPERATING_EXPENSE',
      amountMinor: 20_000,
      sourceReference: `EXP-${Math.random().toString(36).slice(2, 12)}`,
      description: 'Maintenance expense',
    });
    await approveEntry(admin, income.reference);
    await approveEntry(admin, expense.reference);
    const snapshot = await calculatePerformance(admin, project.reference, periodReference);
    const policy = await createActivePolicy(admin);
    const batch = await post('/accounting/admin/batches', admin)
      .send({
        projectReference: project.reference,
        periodReference,
        performanceSnapshotReference: snapshot.reference as string,
        policyVersion: policy.version,
        cycleId,
      })
      .expect(201);
    const batchReference = batch.body.data.reference as string;
    const calculated = await post(`/accounting/admin/batches/${batchReference}/calculate`, admin).expect(200);
    expect(calculated.body.data.status).toBe('CALCULATED');
    return {
      admin,
      projectReference: project.reference,
      periodReference,
      snapshotReference: snapshot.reference as string,
      policyVersion: policy.version,
      batchReference,
      investors,
      distributable: 60_000,
    };
  };

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    process.env.MONGODB_URI = mongo.getUri('richkris_accounting_test');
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
    projectModel = app.get(getModelToken('InvestmentProject'));
    allocationModel = app.get(getModelToken('InvestmentAllocation'));
    entryModel = app.get(getModelToken('ProjectFinancialEntry'));
    periodModel = app.get(getModelToken('AccountingPeriod'));
    snapshotModel = app.get(getModelToken('ProjectPerformanceSnapshot'));
    policyModel = app.get(getModelToken('DistributionPolicy'));
    batchModel = app.get(getModelToken('DistributionBatch'));
    entitlementModel = app.get(getModelToken('DistributionEntitlement'));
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
      projectModel.syncIndexes(),
      allocationModel.syncIndexes(),
      entryModel.syncIndexes(),
      periodModel.syncIndexes(),
      snapshotModel.syncIndexes(),
      policyModel.syncIndexes(),
      batchModel.syncIndexes(),
      entitlementModel.syncIndexes(),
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
      projectModel.deleteMany({}),
      allocationModel.deleteMany({}),
      entryModel.deleteMany({}),
      periodModel.deleteMany({}),
      snapshotModel.deleteMany({}),
      policyModel.deleteMany({}),
      batchModel.deleteMany({}),
      entitlementModel.deleteMany({}),
    ]);
    auditEvents.length = 0;
  });

  afterAll(async () => {
    await app.close();
    await mongoose.disconnect();
    await mongo.stop();
  });

  describe('projects', () => {
    it('requires authentication and an administrative role', async () => {
      await get('/accounting/admin/projects').expect(401);
      const member = await createInvestor();
      await get('/accounting/admin/projects', member.token).expect(403);
      await post('/accounting/admin/projects', member.token).send({}).expect(403);
      await get('/accounting/admin/periods', member.token).expect(403);
      await get('/accounting/admin/policies', member.token).expect(403);
      await get('/accounting/admin/batches', member.token).expect(403);
      await get('/accounting/admin/reconciliation/project', member.token).expect(403);
    });

    it('allows administrative read roles but forbids them from state changes', async () => {
      const support = await seedStaff(MemberRole.Support);
      await get('/accounting/admin/projects', support).expect(200);
      await post('/accounting/admin/projects', support)
        .send({
          name: 'Support project',
          category: 'OTHER',
          currency: 'USD',
          startDate: '2026-01-01T00:00:00.000Z',
        })
        .expect(403);
    });

    it('creates a DRAFT project and validates the payload', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await createProject(admin);
      expect(project.status).toBe('DRAFT');
      expect(project.reference).toMatch(/^PJ[A-HJ-NP-Z2-9]{24}$/);
      expect(project.currency).toBe('USD');

      const fetched = await get(`/accounting/admin/projects/${project.reference}`, admin).expect(200);
      expect(fetched.body.data.statusHistory).toHaveLength(1);
      expect(fetched.body.data.statusHistory[0].to).toBe('DRAFT');

      await post('/accounting/admin/projects', admin)
        .send({ name: 'Missing everything' })
        .expect(400);
      await post('/accounting/admin/projects', admin)
        .send({
          name: 'Bad currency',
          category: 'NOT_A_CATEGORY',
          currency: 'US',
          startDate: 'not-a-date',
        })
        .expect(400);
      await get('/accounting/admin/projects/PJ0000000000000000000000000', admin).expect(404);
    });

    it('allows metadata updates but validates status transitions', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await createProject(admin);

      const updated = await patch(`/accounting/admin/projects/${project.reference}`, admin)
        .send({ name: 'Renamed project', location: 'Denver, CO' })
        .expect(200);
      expect(updated.body.data.name).toBe('Renamed project');
      expect(updated.body.data.location).toBe('Denver, CO');

      // DRAFT cannot jump straight to COMPLETED.
      await post(`/accounting/admin/projects/${project.reference}/status`, admin)
        .send({ status: 'COMPLETED' })
        .expect(409);

      const activated = await post(`/accounting/admin/projects/${project.reference}/status`, admin)
        .send({ status: 'ACTIVE', reason: 'Open for investment' })
        .expect(200);
      expect(activated.body.data.status).toBe('ACTIVE');
      expect(activated.body.data.statusHistory).toHaveLength(2);

      const paused = await post(`/accounting/admin/projects/${project.reference}/status`, admin)
        .send({ status: 'PAUSED' })
        .expect(200);
      expect(paused.body.data.status).toBe('PAUSED');
      await post(`/accounting/admin/projects/${project.reference}/status`, admin)
        .send({ status: 'ACTIVE' })
        .expect(200);
      await post(`/accounting/admin/projects/${project.reference}/status`, admin)
        .send({ status: 'CLOSED', reason: 'Project wound down' })
        .expect(200);
      // CLOSED is terminal.
      await post(`/accounting/admin/projects/${project.reference}/status`, admin)
        .send({ status: 'ACTIVE' })
        .expect(409);
    });
  });

  describe('allocations', () => {
    const setup = async (): Promise<{
      admin: string;
      cycleId: string;
      projectReference: string;
      holder: { actor: Actor; investment: InvestmentFacts };
    }> => {
      const admin = await seedStaff(MemberRole.Admin);
      const cycleId = `IC-ALLOC-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      await createCycle(admin, cycleId);
      await createActiveRule(admin, `CR-${cycleId}`);
      const project = await createProject(admin);
      await activateProject(admin, project.reference);
      const holder = await createApprovedInvestment(admin, cycleId);
      return { admin, cycleId, projectReference: project.reference, holder };
    };

    it('allocates a full approved investment to an ACTIVE project of matching currency', async () => {
      const { admin, projectReference, holder } = await setup();
      const created = await post('/accounting/admin/allocations', admin)
        .send({
          investmentReference: holder.investment.reference,
          projectReference,
          allocationDate: '2026-01-15T00:00:00.000Z',
          idempotencyKey: 'alloc-1',
        })
        .expect(201);
      expect(created.body.data.status).toBe('ACTIVE');
      expect(created.body.data.amountMinor).toBe(holder.investment.amountMinor);
      expect(created.body.data.currency).toBe('USD');
      expect(created.body.data.memberId).toBe(holder.actor.memberId);
      expect(created.body.data.investmentApprovalReference).toBeTruthy();
      expect(created.body.data.reference).toMatch(/^IA[A-HJ-NP-Z2-9]{24}$/);

      // Idempotent replay returns the same allocation.
      const replay = await post('/accounting/admin/allocations', admin)
        .send({
          investmentReference: holder.investment.reference,
          projectReference,
          allocationDate: '2026-01-15T00:00:00.000Z',
          idempotencyKey: 'alloc-1',
        })
        .expect(201);
      expect(replay.body.data.reference).toBe(created.body.data.reference);
      expect(await allocationModel.countDocuments({ investmentReference: holder.investment.reference })).toBe(1);

      const list = await get(`/accounting/admin/allocations?project=${projectReference}`, admin).expect(200);
      expect(list.body.data.total).toBe(1);
      const history = await get(
        `/accounting/admin/allocations/investment/${holder.investment.reference}/history`,
        admin,
      ).expect(200);
      expect(history.body.data.total).toBe(1);
      await get(`/accounting/admin/allocations/${created.body.data.reference}`, admin).expect(200);
    });

    it('rejects duplicate, partial, closed-project, mismatched-currency and unapproved allocations', async () => {
      const { admin, projectReference, holder } = await setup();
      await post('/accounting/admin/allocations', admin)
        .send({
          investmentReference: holder.investment.reference,
          projectReference,
          allocationDate: '2026-01-15T00:00:00.000Z',
        })
        .expect(201);
      await post('/accounting/admin/allocations', admin)
        .send({
          investmentReference: holder.investment.reference,
          projectReference,
          allocationDate: '2026-01-16T00:00:00.000Z',
        })
        .expect(409);

      // Partial allocations are not permitted without an approved policy.
      const secondInvestor = await createInvestor();
      const partialCycle = `IC-PART-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      await createCycle(admin, partialCycle);
      const partialHolder = await createApprovedInvestment(admin, partialCycle, secondInvestor);
      const partial = await post('/accounting/admin/allocations', admin)
        .send({
          investmentReference: partialHolder.investment.reference,
          projectReference,
          allocationDate: '2026-01-15T00:00:00.000Z',
          amountMinor: 100,
        })
        .expect(409);
      expect(partial.body.error.code).toBe('PARTIAL_ALLOCATION_NOT_PERMITTED');

      // Closed project rejects allocations.
      const closed = await createProject(admin);
      await activateProject(admin, closed.reference);
      await post(`/accounting/admin/projects/${closed.reference}/status`, admin)
        .send({ status: 'CLOSED' })
        .expect(200);
      const closeCycle = `IC-CLS-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      await createCycle(admin, closeCycle);
      const fresh = await createApprovedInvestment(admin, closeCycle);
      await post('/accounting/admin/allocations', admin)
        .send({
          investmentReference: fresh.investment.reference,
          projectReference: closed.reference,
          allocationDate: '2026-01-15T00:00:00.000Z',
        })
        .expect(409);

      // Currency mismatch.
      const eurProject = await createProject(admin, { currency: 'EUR' });
      await activateProject(admin, eurProject.reference);
      await post('/accounting/admin/allocations', admin)
        .send({
          investmentReference: fresh.investment.reference,
          projectReference: eurProject.reference,
          allocationDate: '2026-01-15T00:00:00.000Z',
        })
        .expect(409);

      // Investment without an investment-cycle approval cannot be allocated.
      const unapprovedInvestor = await createInvestor();
      const unapproved = await createActiveInvestment(unapprovedInvestor);
      const response = await post('/accounting/admin/allocations', admin)
        .send({
          investmentReference: unapproved.reference,
          projectReference,
          allocationDate: '2026-01-15T00:00:00.000Z',
        })
        .expect(409);
      expect(response.body.error.code).toBe('INVESTMENT_NOT_APPROVED');
    });
  });

  describe('periods and the project financial ledger', () => {
    const setup = async (): Promise<{
      admin: string;
      projectReference: string;
      periodReference: string;
    }> => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await createProject(admin);
      await activateProject(admin, project.reference);
      const periodReference = await createPeriod(admin, 2026, 1);
      return { admin, projectReference: project.reference, periodReference };
    };

    it('creates non-overlapping quarterly periods and enforces the lifecycle', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const draft = await post('/accounting/admin/periods', admin).send({ year: 2026, quarter: 1 }).expect(201);
      expect(draft.body.data.reference).toBe('PD-2026-Q1');
      expect(draft.body.data.status).toBe('DRAFT');
      expect(draft.body.data.startDate).toBe('2026-01-01T00:00:00.000Z');
      expect(draft.body.data.endDate).toBe('2026-03-31T23:59:59.999Z');

      // Duplicate quarter.
      await post('/accounting/admin/periods', admin).send({ year: 2026, quarter: 1 }).expect(409);
      // Invalid quarter.
      await post('/accounting/admin/periods', admin).send({ year: 2026, quarter: 5 }).expect(400);

      // DRAFT cannot be closed without being opened and reviewed.
      await post('/accounting/admin/periods/PD-2026-Q1/close', admin).expect(409);
      await post('/accounting/admin/periods/PD-2026-Q1/open', admin).expect(200);
      await post('/accounting/admin/periods/PD-2026-Q1/submit', admin).expect(200);
      await post('/accounting/admin/periods/PD-2026-Q1/close', admin).expect(200);
      // CLOSED is terminal.
      await post('/accounting/admin/periods/PD-2026-Q1/open', admin).expect(409);
      // Re-open from review is allowed before closing.
      await post('/accounting/admin/periods', admin).send({ year: 2026, quarter: 2 }).expect(201);
      await post('/accounting/admin/periods/PD-2026-Q2/open', admin).expect(200);
      await post('/accounting/admin/periods/PD-2026-Q2/submit', admin).expect(200);
      await post('/accounting/admin/periods/PD-2026-Q2/open', admin).expect(200);

      const list = await get('/accounting/admin/periods?year=2026', admin).expect(200);
      expect(list.body.data.total).toBe(2);
      await get('/accounting/admin/periods/PD-2026-Q1', admin).expect(200);
      await get('/accounting/admin/periods/PD-2099-Q1', admin).expect(404);
    });

    it('records PENDING entries, requires approval before they count, and is immutable', async () => {
      const { admin, projectReference, periodReference } = await setup();
      const entry = await recordEntry(admin, projectReference, periodReference, { amountMinor: 100_000 });
      expect(entry.status).toBe('PENDING');
      expect(entry.direction).toBe('CREDIT');
      expect(entry.reference).toMatch(/^FE[A-HJ-NP-Z2-9]{24}$/);
      expect(await entryModel.countDocuments({ reference: entry.reference })).toBe(1);

      // Duplicate source transaction for the same project and type is rejected.
      await post('/accounting/admin/entries', admin)
        .send({
          projectReference,
          periodReference,
          entryType: 'REALIZED_INCOME',
          amountMinor: 100_000,
          transactionDate: '2026-02-10T00:00:00.000Z',
          sourceReference: (
            await entryModel.findOne({ reference: entry.reference }).lean().exec()
          )?.sourceReference as string,
          description: 'Duplicate rental income',
        })
        .expect(409);

      // Invalid amounts and bad entry types are rejected.
      await post('/accounting/admin/entries', admin)
        .send({
          projectReference,
          periodReference,
          entryType: 'REALIZED_INCOME',
          amountMinor: 0,
          transactionDate: '2026-02-10T00:00:00.000Z',
          sourceReference: 'SRC-ZERO',
          description: 'Zero amount',
        })
        .expect(400);
      await post('/accounting/admin/entries', admin)
        .send({
          projectReference,
          periodReference,
          entryType: 'INVESTMENT_CONTRIBUTION',
          amountMinor: 100,
          transactionDate: '2026-02-10T00:00:00.000Z',
          sourceReference: 'SRC-TYPE',
          description: 'Unsupported entry type',
        })
        .expect(400);

      // ADJUSTMENT requires a direction and a reason.
      await post('/accounting/admin/entries', admin)
        .send({
          projectReference,
          periodReference,
          entryType: 'ADJUSTMENT',
          amountMinor: 100,
          transactionDate: '2026-02-10T00:00:00.000Z',
          sourceReference: 'SRC-ADJ',
          description: 'Adjustment without direction',
        })
        .expect(400);

      // PENDING entries never count toward a performance snapshot.
      const snapshot = await calculatePerformance(admin, projectReference, periodReference);
      expect(snapshot.netRealizedResultMinor).toBe(0);
      expect(snapshot.realizedIncomeMinor).toBe(0);

      const approved = await post(`/accounting/admin/entries/${entry.reference}/approve`, admin).expect(200);
      expect(approved.body.data.status).toBe('APPROVED');
      // Approving twice is idempotent.
      await post(`/accounting/admin/entries/${entry.reference}/approve`, admin).expect(200);
      expect(await entryModel.countDocuments({ reference: entry.reference, status: 'APPROVED' })).toBe(1);

      const afterApproval = await calculatePerformance(admin, projectReference, periodReference);
      expect(afterApproval.netRealizedResultMinor).toBe(100_000);
      expect(afterApproval.version).toBe(2);

      const list = await get(`/accounting/admin/entries?project=${projectReference}`, admin).expect(200);
      expect(list.body.data.total).toBe(1);
      const stored = await entryModel.findOne({ reference: entry.reference }).lean().exec();
      expect(stored?.approvedBy).toBeTruthy();
      expect(stored?.approvedAt).toBeInstanceOf(Date);
    });

    it('rejects entries where the period is closed or the project is closed', async () => {
      const { admin, projectReference, periodReference } = await setup();
      await post(`/accounting/admin/periods/${periodReference}/submit`, admin).expect(200);
      await post(`/accounting/admin/periods/${periodReference}/close`, admin).expect(200);
      await post('/accounting/admin/entries', admin)
        .send({
          projectReference,
          periodReference,
          entryType: 'REALIZED_INCOME',
          amountMinor: 100,
          transactionDate: '2026-02-10T00:00:00.000Z',
          sourceReference: 'SRC-CLOSED-PERIOD',
          description: 'Entry into a closed period',
        })
        .expect(409);

      const q2 = await createPeriod(admin, 2026, 2);
      await post(`/accounting/admin/projects/${projectReference}/status`, admin)
        .send({ status: 'CLOSED', reason: 'Project closed' })
        .expect(200);
      await post('/accounting/admin/entries', admin)
        .send({
          projectReference,
          periodReference: q2,
          entryType: 'REALIZED_INCOME',
          amountMinor: 100,
          transactionDate: '2026-05-10T00:00:00.000Z',
          sourceReference: 'SRC-CLOSED-PROJECT',
          description: 'Entry for a closed project',
        })
        .expect(409);
    });

    it('rejects a PENDING entry and requires a compensating ADJUSTMENT for corrections', async () => {
      const { admin, projectReference, periodReference } = await setup();
      const entry = await recordEntry(admin, projectReference, periodReference, { amountMinor: 50_000 });
      const rejected = await post(`/accounting/admin/entries/${entry.reference}/reject`, admin)
        .send({ reason: 'Supporting statement missing' })
        .expect(200);
      expect(rejected.body.data.status).toBe('REJECTED');
      expect(rejected.body.data.rejectionReason).toBe('Supporting statement missing');
      // Rejected entries can never be approved.
      await post(`/accounting/admin/entries/${entry.reference}/approve`, admin).expect(409);

      const approvedEntry = await recordEntry(admin, projectReference, periodReference, { amountMinor: 120_000 });
      await approveEntry(admin, approvedEntry.reference);

      // A closed period cannot be changed; the compensating entry needs an open one.
      const q2 = await createPeriod(admin, 2026, 2);
      const compensated = await post(`/accounting/admin/entries/${approvedEntry.reference}/compensate`, admin)
        .send({
          reason: 'Double-booked rental income',
          periodReference: q2,
          transactionDate: '2026-05-01T00:00:00.000Z',
        })
        .expect(201);
      expect(compensated.body.data.entryType).toBe('ADJUSTMENT');
      expect(compensated.body.data.direction).toBe('DEBIT');
      expect(compensated.body.data.amountMinor).toBe(120_000);
      expect(compensated.body.data.compensatingForReference).toBe(approvedEntry.reference);
      expect(compensated.body.data.status).toBe('PENDING');

      // The compensating entry cannot exceed the original amount.
      await post(`/accounting/admin/entries/${approvedEntry.reference}/compensate`, admin)
        .send({
          reason: 'Too large',
          periodReference: q2,
          transactionDate: '2026-05-01T00:00:00.000Z',
          amountMinor: 130_000,
        })
        .expect(400);
    });
  });

  describe('performance snapshots', () => {
    it('never overwrites history: corrections append a new version and comparisons work', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await createProject(admin);
      await activateProject(admin, project.reference);
      const periodReference = await createPeriod(admin, 2026, 1);
      const income = await recordEntry(admin, project.reference, periodReference, { amountMinor: 90_000 });
      await approveEntry(admin, income.reference);
      const first = await calculatePerformance(admin, project.reference, periodReference);
      expect(first.version).toBe(1);
      expect(first.netRealizedResultMinor).toBe(90_000);
      expect(first.calculationVersion).toBe('PERF-1.0');

      // A new approved entry changes the result: a new snapshot version is appended.
      const expense = await recordEntry(admin, project.reference, periodReference, {
        entryType: 'OPERATING_EXPENSE',
        amountMinor: 30_000,
        sourceReference: `EXP-${Math.random().toString(36).slice(2, 12)}`,
        description: 'Property tax',
      });
      await approveEntry(admin, expense.reference);
      const second = await calculatePerformance(admin, project.reference, periodReference);
      expect(second.version).toBe(2);
      expect(second.netRealizedResultMinor).toBe(60_000);
      expect(second.reference).not.toBe(first.reference);

      // Historical snapshots remain unchanged and readable.
      const storedFirst = await get(`/accounting/admin/performance/${first.reference as string}`, admin).expect(200);
      expect(storedFirst.body.data.netRealizedResultMinor).toBe(90_000);
      expect(await snapshotModel.countDocuments({ projectReference: project.reference })).toBe(2);

      const list = await get(`/accounting/admin/performance?project=${project.reference}`, admin).expect(200);
      expect(list.body.data.total).toBe(2);

      const comparison = await get(
        `/accounting/admin/performance/compare?from=${first.reference as string}&to=${second.reference as string}`,
        admin,
      ).expect(200);
      expect(comparison.body.data.differences).toBeDefined();
    });
  });

  describe('distribution policies', () => {
    it('validates policy inputs and requires approval before activation', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      await post('/accounting/admin/policies', admin)
        .send({
          currency: 'USD',
          eligibleProjectCategories: ['OTHER'],
          allocationMethod: 'NOT_A_METHOD',
          reserveBps: 0,
          deductionBps: 0,
          walletCreditTiming: 'ON_APPROVAL',
          effectiveDate: '2026-01-01T00:00:00.000Z',
        })
        .expect(400);

      // An unsupported allocation method is rejected at approval, not silently defaulted.
      const weighted = await post('/accounting/admin/policies', admin)
        .send({
          currency: 'USD',
          eligibleProjectCategories: ['OTHER'],
          allocationMethod: 'TIME_WEIGHTED_CAPITAL',
          reserveBps: 0,
          deductionBps: 0,
          walletCreditTiming: 'ON_APPROVAL',
          effectiveDate: '2026-01-01T00:00:00.000Z',
        })
        .expect(201);
      const weightedApproval = await post(
        `/accounting/admin/policies/${weighted.body.data.version as string}/approve`,
        admin,
      ).expect(409);
      expect(weightedApproval.body.error.code).toBe('POLICY_METHOD_NOT_SUPPORTED');

      // A policy must explicitly target projects or categories.
      const unscoped = await post('/accounting/admin/policies', admin)
        .send({
          currency: 'USD',
          allocationMethod: 'PRO_RATA_ORIGINAL_AMOUNT',
          reserveBps: 0,
          deductionBps: 0,
          walletCreditTiming: 'ON_APPROVAL',
          effectiveDate: '2026-01-01T00:00:00.000Z',
        })
        .expect(201);
      const unscopedApproval = await post(
        `/accounting/admin/policies/${unscoped.body.data.version as string}/approve`,
        admin,
      ).expect(400);
      expect(unscopedApproval.body.error.code).toBe('POLICY_SCOPE_REQUIRED');

      await post('/accounting/admin/policies', admin)
        .send({
          currency: 'USD',
          eligibleProjectCategories: ['OTHER'],
          allocationMethod: 'PRO_RATA_ORIGINAL_AMOUNT',
          reserveBps: 10_001,
          deductionBps: 0,
          walletCreditTiming: 'ON_APPROVAL',
          effectiveDate: '2026-01-01T00:00:00.000Z',
        })
        .expect(400);

      const created = await post('/accounting/admin/policies', admin)
        .send({
          currency: 'USD',
          eligibleProjectCategories: ['OTHER'],
          allocationMethod: 'PRO_RATA_ORIGINAL_AMOUNT',
          reserveBps: 0,
          deductionBps: 0,
          walletCreditTiming: 'ON_APPROVAL',
          effectiveDate: '2026-01-01T00:00:00.000Z',
        })
        .expect(201);
      const version = created.body.data.version as string;
      expect(created.body.data.status).toBe('DRAFT');
      expect(version).toMatch(/^DP[A-HJ-NP-Z2-9]{24}$/);

      // A DRAFT policy cannot be activated directly.
      await post(`/accounting/admin/policies/${version}/activate`, admin).expect(409);
      await post(`/accounting/admin/policies/${version}/approve`, admin).expect(200);
      const activated = await post(`/accounting/admin/policies/${version}/activate`, admin).expect(200);
      expect(activated.body.data.status).toBe('ACTIVE');

      // One active policy per currency.
      const second = await post('/accounting/admin/policies', admin)
        .send({
          currency: 'USD',
          eligibleProjectCategories: ['OTHER'],
          allocationMethod: 'PRO_RATA_ORIGINAL_AMOUNT',
          reserveBps: 0,
          deductionBps: 0,
          walletCreditTiming: 'MANUAL_ADMIN_CREDIT',
          effectiveDate: '2026-01-01T00:00:00.000Z',
        })
        .expect(201);
      await post(`/accounting/admin/policies/${second.body.data.version}/approve`, admin).expect(200);
      await post(`/accounting/admin/policies/${second.body.data.version}/activate`, admin).expect(409);

      await get(`/accounting/admin/policies/${version}`, admin).expect(200);
      await get('/accounting/admin/policies', admin).expect(200);
      const deactivated = await post(`/accounting/admin/policies/${version}/deactivate`, admin).expect(200);
      expect(deactivated.body.data.status).toBe('INACTIVE');
      // INACTIVE is terminal.
      await post(`/accounting/admin/policies/${version}/activate`, admin).expect(409);
    });
  });

  describe('distribution batches, entitlements and wallet credits', () => {
    it('refuses to calculate without an active applicable policy', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await createProject(admin);
      await activateProject(admin, project.reference);
      const periodReference = await createPeriod(admin, 2026, 1);
      const income = await recordEntry(admin, project.reference, periodReference, { amountMinor: 50_000 });
      await approveEntry(admin, income.reference);
      const snapshot = await calculatePerformance(admin, project.reference, periodReference);
      const policy = await post('/accounting/admin/policies', admin)
        .send({
          currency: 'USD',
          eligibleProjectCategories: ['RENTAL_PROPERTY'],
          allocationMethod: 'PRO_RATA_ORIGINAL_AMOUNT',
          reserveBps: 0,
          deductionBps: 0,
          walletCreditTiming: 'ON_APPROVAL',
          effectiveDate: '2026-01-01T00:00:00.000Z',
        })
        .expect(201);
      const batch = await post('/accounting/admin/batches', admin)
        .send({
          projectReference: project.reference,
          periodReference,
          performanceSnapshotReference: snapshot.reference as string,
          policyVersion: policy.body.data.version as string,
        })
        .expect(201);
      const batchReference = batch.body.data.reference as string;
      expect(batch.body.data.status).toBe('DRAFT');
      await post(`/accounting/admin/batches/${batchReference}/calculate`, admin).expect(409);
      expect(await entitlementModel.countDocuments({ batchReference })).toBe(0);
      expect(await batchModel.countDocuments({ reference: batchReference, status: 'DRAFT' })).toBe(1);
    });

    it('calculates a pro-rata plan, approves idempotently and credits each member wallet once', async () => {
      const { admin, batchReference, investors, distributable, projectReference, periodReference, policyVersion } =
        await createCalculatedBatch();

      const batch = await get(`/accounting/admin/batches/${batchReference}`, admin).expect(200);
      expect(batch.body.data.status).toBe('CALCULATED');
      expect(batch.body.data.totalDistributableAmountMinor).toBe(distributable);
      expect(batch.body.data.totalAllocatedMinor).toBe(distributable);
      expect(batch.body.data.eligibleInvestmentCount).toBe(2);
      expect(batch.body.data.allocationPlan).toHaveLength(2);
      // No entitlements exist before approval.
      expect(await entitlementModel.countDocuments({ batchReference })).toBe(0);
      const beforeApproval = await get(`/accounting/admin/batches/${batchReference}/entitlements`, admin).expect(200);
      expect(beforeApproval.body.data.total).toBe(0);

      // DRAFT/CALCULATED batches cannot be approved directly.
      await post(`/accounting/admin/batches/${batchReference}/approve`, admin).expect(409);
      await post(`/accounting/admin/batches/${batchReference}/submit`, admin).expect(200);
      const approved = await post(`/accounting/admin/batches/${batchReference}/approve`, admin).expect(200);
      expect(approved.body.data.status).toBe('APPROVED');
      expect(approved.body.data.entitlementCount).toBe(2);

      // Approval is idempotent: no duplicate entitlements or wallet credits.
      await post(`/accounting/admin/batches/${batchReference}/approve`, admin).expect(200);
      const entitlements = await get(
        `/accounting/admin/batches/${batchReference}/entitlements`,
        admin,
      ).expect(200);
      expect(entitlements.body.data.total).toBe(2);
      const total = (entitlements.body.data.items as Array<{ amountMinor: number }>).reduce(
        (sum, item) => sum + item.amountMinor,
        0,
      );
      expect(total).toBe(distributable);
      expect(await entitlementModel.countDocuments({ batchReference })).toBe(2);

      // Each entitled member received exactly one distribution wallet credit.
      for (const holder of investors) {
        const credited = (entitlements.body.data.items as Array<{
          memberId: string;
          status: string;
          amountMinor: number;
          walletTransactionReference: string | null;
        }>).filter((item) => item.memberId === holder.actor.memberId);
        expect(credited).toHaveLength(1);
        expect(credited[0].status).toBe('CREDITED');
        expect(credited[0].amountMinor).toBe(distributable / 2);
        expect(credited[0].walletTransactionReference).toBeTruthy();
        const wallet = await walletModel.findOne({ memberId: holder.actor.memberId }).lean().exec();
        expect(wallet?.availableMinor).toBe(distributable / 2);
        expect(wallet?.totalCreditedMinor).toBe(distributable / 2);
        const transactions = await walletTransactionModel
          .find({ memberId: holder.actor.memberId, type: WalletTransactionType.InvestmentDistributionCredit })
          .lean()
          .exec();
        expect(transactions).toHaveLength(1);
      }

      // Member-facing read-only access, scoped to own entitlements.
      const own = await get('/distributions/me/entitlements', investors[0].actor.token).expect(200);
      expect(own.body.data.total).toBe(1);
      expect(own.body.data.items[0].memberId).toBe(investors[0].actor.memberId);
      const byPeriod = await get(
        `/distributions/me/entitlements/period/${periodReference}`,
        investors[0].actor.token,
      ).expect(200);
      expect(byPeriod.body.data.total).toBe(1);
      const byProject = await get(
        `/distributions/me/entitlements/project/${projectReference}`,
        investors[0].actor.token,
      ).expect(200);
      expect(byProject.body.data.total).toBe(1);
      const reference = own.body.data.items[0].reference as string;
      await get(`/distributions/me/entitlements/${reference}`, investors[0].actor.token).expect(200);
      // Another member can never read someone else's entitlement.
      await get(`/distributions/me/entitlements/${reference}`, investors[1].actor.token).expect(404);
      await get('/distributions/me/entitlements').expect(401);

      // Entitlements are immutable from the member side: no write endpoints exist.
      await post(`/distributions/me/entitlements/${reference}/adjust`, investors[0].actor.token).expect(404);
      await post(`/distributions/me/entitlements/${reference}/credit`, investors[0].actor.token).expect(404);

      // Admin filters by member, project, period, batch, status and currency.
      const filtered = await get(
        `/accounting/admin/entitlements?batch=${batchReference}&status=CREDITED&currency=USD`,
        admin,
      ).expect(200);
      expect(filtered.body.data.total).toBe(2);
      await get(`/accounting/admin/entitlements/${reference}`, admin).expect(200);

      // Credits are idempotent: a re-credit leaves the wallet balance unchanged.
      await post(`/accounting/admin/entitlements/${reference}/credit`, admin).expect(200);
      expect(await walletTransactionModel.countDocuments({ type: WalletTransactionType.InvestmentDistributionCredit })).toBe(2);
      const batchAfter = await get(`/accounting/admin/batches/${batchReference}`, admin).expect(200);
      expect(batchAfter.body.data.status).toBe('APPROVED');
      expect(batchAfter.body.data.policyVersion).toBe(policyVersion);
    });

    it('credits only on explicit admin action for MANUAL_ADMIN_CREDIT policies', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const cycleId = `IC-MAN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      await createCycle(admin, cycleId);
      await createActiveRule(admin, `CR-${cycleId}`);
      const project = await createProject(admin);
      await activateProject(admin, project.reference);
      const periodReference = await createPeriod(admin, 2026, 1);
      const holder = await createApprovedInvestment(admin, cycleId);
      await post('/accounting/admin/allocations', admin)
        .send({
          investmentReference: holder.investment.reference,
          projectReference: project.reference,
          allocationDate: '2026-01-15T00:00:00.000Z',
        })
        .expect(201);
      const income = await recordEntry(admin, project.reference, periodReference, { amountMinor: 40_000 });
      await approveEntry(admin, income.reference);
      const snapshot = await calculatePerformance(admin, project.reference, periodReference);
      const policy = await createActivePolicy(admin, { walletCreditTiming: 'MANUAL_ADMIN_CREDIT' });
      const batch = await post('/accounting/admin/batches', admin)
        .send({
          projectReference: project.reference,
          periodReference,
          performanceSnapshotReference: snapshot.reference as string,
          policyVersion: policy.version,
        })
        .expect(201);
      const batchReference = batch.body.data.reference as string;
      await post(`/accounting/admin/batches/${batchReference}/calculate`, admin).expect(200);
      await post(`/accounting/admin/batches/${batchReference}/submit`, admin).expect(200);
      await post(`/accounting/admin/batches/${batchReference}/approve`, admin).expect(200);

      const entitlements = await get(`/accounting/admin/batches/${batchReference}/entitlements`, admin).expect(200);
      expect(entitlements.body.data.total).toBe(1);
      const entitlement = entitlements.body.data.items[0] as {
        reference: string;
        status: string;
        amountMinor: number;
      };
      expect(entitlement.status).toBe('APPROVED');
      expect(await walletTransactionModel.countDocuments({ type: WalletTransactionType.InvestmentDistributionCredit })).toBe(0);

      const credited = await post(`/accounting/admin/entitlements/${entitlement.reference}/credit`, admin).expect(200);
      expect(credited.body.data.status).toBe('CREDITED');
      expect(credited.body.data.walletTransactionReference).toBeTruthy();
      const wallet = await walletModel.findOne({ memberId: holder.actor.memberId }).lean().exec();
      expect(wallet?.availableMinor).toBe(entitlement.amountMinor);
    });

    it('cancels an unapproved batch with a mandatory reason and never creates entitlements', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const cycleId = `IC-CAN-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      await createCycle(admin, cycleId);
      await createActiveRule(admin, `CR-${cycleId}`);
      const project = await createProject(admin);
      await activateProject(admin, project.reference);
      const periodReference = await createPeriod(admin, 2026, 1);
      const holder = await createApprovedInvestment(admin, cycleId);
      await post('/accounting/admin/allocations', admin)
        .send({
          investmentReference: holder.investment.reference,
          projectReference: project.reference,
          allocationDate: '2026-01-15T00:00:00.000Z',
        })
        .expect(201);
      const income = await recordEntry(admin, project.reference, periodReference, { amountMinor: 25_000 });
      await approveEntry(admin, income.reference);
      const snapshot = await calculatePerformance(admin, project.reference, periodReference);
      const policy = await createActivePolicy(admin);
      const batch = await post('/accounting/admin/batches', admin)
        .send({
          projectReference: project.reference,
          periodReference,
          performanceSnapshotReference: snapshot.reference as string,
          policyVersion: policy.version,
        })
        .expect(201);
      const batchReference = batch.body.data.reference as string;
      await post(`/accounting/admin/batches/${batchReference}/cancel`, admin).send({}).expect(400);
      const cancelled = await post(`/accounting/admin/batches/${batchReference}/cancel`, admin)
        .send({ reason: 'Superseded by corrected snapshot' })
        .expect(200);
      expect(cancelled.body.data.status).toBe('CANCELLED');
      expect(cancelled.body.data.cancellationReason).toBe('Superseded by corrected snapshot');
      // CANCELLED is terminal and yields no entitlements.
      await post(`/accounting/admin/batches/${batchReference}/calculate`, admin).expect(409);
      expect(await entitlementModel.countDocuments({ batchReference })).toBe(0);
    });
  });

  describe('reconciliation, wallet settlement and member isolation', () => {
    it('reports clean project, period, distribution and wallet reconciliations after approval', async () => {
      const { admin, projectReference, periodReference, batchReference } = await createCalculatedBatch();
      await post(`/accounting/admin/batches/${batchReference}/submit`, admin).expect(200);
      await post(`/accounting/admin/batches/${batchReference}/approve`, admin).expect(200);

      const project = await get(
        `/accounting/admin/reconciliation/project?project=${projectReference}`,
        admin,
      ).expect(200);
      expect(project.body.data.ok).toBe(true);
      expect(project.body.data.issues).toEqual([]);
      const period = await get(`/accounting/admin/reconciliation/period?period=${periodReference}`, admin).expect(200);
      expect(period.body.data.ok).toBe(true);
      const distribution = await get('/accounting/admin/reconciliation/distribution', admin).expect(200);
      expect(distribution.body.data.ok).toBe(true);
      const wallet = await get('/accounting/admin/reconciliation/wallet', admin).expect(200);
      expect(wallet.body.data.ok).toBe(true);
      expect(wallet.body.data.issues).toEqual([]);
      // Reconciliation reports are read-only and never mutate balances.
      const before = await walletTransactionModel.countDocuments({});
      await get('/accounting/admin/reconciliation/wallet', admin).expect(200);
      expect(await walletTransactionModel.countDocuments({})).toBe(before);
      expect(auditEvents.some((event) => event.action === 'accounting.reconciliation.reported')).toBe(true);
    });

    it('settles a credited entitlement with an external payout exactly once', async () => {
      const { admin, investors, batchReference } = await createCalculatedBatch();
      await post(`/accounting/admin/batches/${batchReference}/submit`, admin).expect(200);
      await post(`/accounting/admin/batches/${batchReference}/approve`, admin).expect(200);
      const entitlements = await get(`/accounting/admin/batches/${batchReference}/entitlements`, admin).expect(200);
      const entitlement = entitlements.body.data.items[0] as {
        reference: string;
        memberId: string;
        amountMinor: number;
      };

      const payout = await post('/wallets/admin/payouts', admin)
        .send({
          memberId: entitlement.memberId,
          amountMinor: entitlement.amountMinor,
          currency: 'USD',
          settlementReference: `BANK-ACC-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
          settlementDate: '2026-04-01T00:00:00.000Z',
          distributionEntitlementReferences: [entitlement.reference],
          description: 'Quarterly distribution bank transfer',
        })
        .expect(201);
      expect(payout.body.data.status).toBe('SETTLED');

      const settled = await get(`/accounting/admin/entitlements/${entitlement.reference}`, admin).expect(200);
      expect(settled.body.data.status).toBe('SETTLED');
      expect(settled.body.data.payoutReference).toBe(payout.body.data.reference);

      // A second payout for the same entitlement is rejected.
      await post('/wallets/admin/payouts', admin)
        .send({
          memberId: entitlement.memberId,
          amountMinor: entitlement.amountMinor,
          currency: 'USD',
          settlementReference: `BANK-ACC-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
          settlementDate: '2026-04-02T00:00:00.000Z',
          distributionEntitlementReferences: [entitlement.reference],
        })
        .expect(409);

      const wallet = await get('/accounting/admin/reconciliation/wallet', admin).expect(200);
      expect(wallet.body.data.ok).toBe(true);
      // The other investor's entitlement remains CREDITED and untouched.
      const others = await get(
        `/accounting/admin/entitlements?batch=${batchReference}&status=CREDITED`,
        admin,
      ).expect(200);
      expect(others.body.data.total).toBe(1);
      expect(others.body.data.items[0].memberId).not.toBe(entitlement.memberId);
      const otherActor = investors.find((holder) => holder.actor.memberId !== entitlement.memberId);
      const ownOther = await get('/distributions/me/entitlements', otherActor?.actor.token).expect(200);
      expect(ownOther.body.data.total).toBe(1);
    });

    it('rejects entitlement settlement for another member or wrong amount', async () => {
      const { admin, batchReference } = await createCalculatedBatch();
      await post(`/accounting/admin/batches/${batchReference}/submit`, admin).expect(200);
      await post(`/accounting/admin/batches/${batchReference}/approve`, admin).expect(200);
      const entitlements = await get(`/accounting/admin/batches/${batchReference}/entitlements`, admin).expect(200);
      const first = entitlements.body.data.items[0] as { reference: string; memberId: string; amountMinor: number };
      const second = entitlements.body.data.items[1] as { reference: string; memberId: string; amountMinor: number };

      // Wrong member.
      await post('/wallets/admin/payouts', admin)
        .send({
          memberId: second.memberId,
          amountMinor: first.amountMinor,
          currency: 'USD',
          settlementReference: `BANK-BAD-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
          settlementDate: '2026-04-01T00:00:00.000Z',
          distributionEntitlementReferences: [first.reference],
        })
        .expect(409);

      // Amount does not cover the entitlement.
      await post('/wallets/admin/payouts', admin)
        .send({
          memberId: first.memberId,
          amountMinor: first.amountMinor - 1,
          currency: 'USD',
          settlementReference: `BANK-SHORT-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
          settlementDate: '2026-04-01T00:00:00.000Z',
          distributionEntitlementReferences: [first.reference],
        })
        .expect(409);

      const stillCredited = await get(`/accounting/admin/entitlements/${first.reference}`, admin).expect(200);
      expect(stillCredited.body.data.status).toBe('CREDITED');
      expect(stillCredited.body.data.payoutReference).toBeNull();
    });
  });
});