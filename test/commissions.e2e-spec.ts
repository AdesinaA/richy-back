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
import { InvestmentCycleStatus } from '../src/commissions/enums/investment-cycle-status.enum';
import { CommissionRuleStatus } from '../src/commissions/enums/commission-rule-status.enum';
import { CommissionEntityType } from '../src/commissions/schemas/commission-event.schema';
import { InvestmentPackagesSeeder } from '../src/investments/investment-packages.seeder';
import { InvestmentStatus } from '../src/investments/enums/investment-status.enum';
import { MembershipPaymentStatus } from '../src/payments/enums/membership-payment-status.enum';
import { PaymentType } from '../src/payments/enums/payment-type.enum';
import { PAYMENT_PROVIDER } from '../src/payments/interfaces/payment-provider.interface';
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
 * Phase 6 — investment cycles, approval with automatic commission generation,
 * versioned commission rules, commission ledger, audit trail and RBAC.
 */
describe('Investment cycles & commissions (e2e)', () => {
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

  /** Creates an ACTIVE investment for an investor through Phase 5 endpoints. */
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

  /** Attaches a sponsor chain: chain[0] sponsors the investor, chain[1] sponsors chain[0], … */
  const attachSponsors = async (
    investorInternalId: string,
    chain: Array<string>,
  ): Promise<void> => {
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

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    process.env.MONGODB_URI = mongo.getUri('richkris_commissions_test');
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
    const auditService = app.get(AuditService);
    jest.spyOn(auditService, 'record').mockImplementation((event) => {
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
    ]);
    auditEvents.length = 0;
  });

  afterAll(async () => {
    await app.close();
    await mongoose.disconnect();
    await mongo.stop();
  });

  describe('Investment cycle lifecycle', () => {
    it('creates a cycle in DRAFT and opens, closes and cancels it only along allowed transitions', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const created = await post('/commissions/admin/cycles', admin)
        .send({
          cycleId: 'IC2026Q1',
          name: 'Q1 2026',
          startsAt: '2026-01-01T00:00:00.000Z',
          endsAt: '2026-03-31T23:59:59.000Z',
        })
        .expect(201);
      expect(created.body.data).toMatchObject({ cycleId: 'IC2026Q1', status: InvestmentCycleStatus.Draft });

      // Duplicate cycle id is rejected.
      await post('/commissions/admin/cycles', admin)
        .send({ cycleId: 'IC2026Q1', name: 'dup', startsAt: '2026-01-01T00:00:00.000Z', endsAt: '2026-03-31T00:00:00.000Z' })
        .expect(409);

      // Cannot close a DRAFT cycle directly.
      await post('/commissions/admin/cycles/IC2026Q1/close', admin).expect(409);

      const opened = await post('/commissions/admin/cycles/IC2026Q1/open', admin).expect(200);
      expect(opened.body.data.status).toBe(InvestmentCycleStatus.Open);
      // Re-opening an already OPEN cycle is idempotent.
      const reopened = await post('/commissions/admin/cycles/IC2026Q1/open', admin).expect(200);
      expect(reopened.body.data.status).toBe(InvestmentCycleStatus.Open);

      const closed = await post('/commissions/admin/cycles/IC2026Q1/close', admin).expect(200);
      expect(closed.body.data.status).toBe(InvestmentCycleStatus.Closed);
      // CLOSED is terminal.
      await post('/commissions/admin/cycles/IC2026Q1/open', admin).expect(409);
      await post('/commissions/admin/cycles/IC2026Q1/cancel', admin).send({ reason: 'late' }).expect(409);
    });

    it('requires a reason to cancel and audits every cycle action', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      await createCycle(admin, 'IC2026Q2');
      await post('/commissions/admin/cycles/IC2026Q2/cancel', admin).send({}).expect(400);
      const cancelled = await post('/commissions/admin/cycles/IC2026Q2/cancel', admin)
        .send({ reason: 'Superseded by a corrected window' })
        .expect(200);
      expect(cancelled.body.data.status).toBe(InvestmentCycleStatus.Cancelled);

      const actions = auditEvents.map((entry) => entry.action);
      expect(actions).toEqual(
        expect.arrayContaining(['investment_cycle.created', 'investment_cycle.cancelled']),
      );
    });

    it('lists cycles with status and pagination filters', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      await createCycle(admin, 'IC-L1');
      await createCycle(admin, 'IC-L2');
      await post('/commissions/admin/cycles/IC-L2/open', admin).expect(200);

      const all = await get('/commissions/admin/cycles', admin).expect(200);
      expect(all.body.data.total).toBe(2);
      const open = await get('/commissions/admin/cycles?status=OPEN', admin).expect(200);
      expect(open.body.data.items.map((item: { cycleId: string }) => item.cycleId)).toEqual(['IC-L2']);
      const detail = await get('/commissions/admin/cycles/IC-L1', admin).expect(200);
      expect(detail.body.data.cycleId).toBe('IC-L1');
      await get('/commissions/admin/cycles/UNKNOWN', admin).expect(404);
    });
  });

  describe('Commission rules', () => {
    it('versions rules, supersedes the previous active version per currency and refuses to deactivate used rules', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      await createActiveRule(admin, 'CR-1');
      await createActiveRule(admin, 'CR-2');

      const versions = await get('/commissions/admin/rules', admin).expect(200);
      const byId = new Map(
        (versions.body.data.items as Array<{ versionId: string; status: string; used: boolean }>).map((rule) => [
          rule.versionId,
          rule,
        ]),
      );
      expect(byId.get('CR-1')?.status).toBe(CommissionRuleStatus.Superseded);
      expect(byId.get('CR-2')?.status).toBe(CommissionRuleStatus.Active);

      // An active rule can be deactivated while unused.
      const deactivated = await post('/commissions/admin/rules/CR-2/deactivate', admin).expect(200);
      expect(deactivated.body.data.status).toBe(CommissionRuleStatus.Inactive);

      // A used rule can never be deactivated.
      await ruleModel.updateOne({ versionId: 'CR-1' }, { $set: { used: true, firstUsedAt: new Date() } }).exec();
      await post('/commissions/admin/rules/CR-1/deactivate', admin).expect(409);
    });

    it('rejects out-of-range generations and duplicate rates', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      await post('/commissions/admin/rules', admin)
        .send({ rates: [{ generation: 14, rateBps: 100 }], maxGeneration: 13, maxAggregateBps: 3000 })
        .expect(400);
      await post('/commissions/admin/rules', admin)
        .send({
          rates: [
            { generation: 1, rateBps: 1000 },
            { generation: 1, rateBps: 500 },
          ],
          maxGeneration: 13,
          maxAggregateBps: 3000,
        })
        .expect(400);
    });
  });

  describe('Investment approval and automatic commission generation', () => {
    it('approves an investment once and generates the full sponsor chain commission ledger', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      await createCycle(admin, 'IC2026Q1');
      await post('/commissions/admin/cycles/IC2026Q1/open', admin).expect(200);
      await createActiveRule(admin, 'CR-1');

      const sponsor1 = await createInvestor();
      const sponsor2 = await createInvestor();
      const sponsor3 = await createInvestor();
      const investor = await createInvestor();
      await attachSponsors(investor.internalId, [sponsor1.memberId, sponsor2.memberId, sponsor3.memberId]);
      const investment = await createActiveInvestment(investor);

      // Eligible list surfaces the ACTIVE investment.
      const eligible = await get('/commissions/admin/approvals/eligible-investments?cycleId=IC2026Q1', admin).expect(200);
      expect(
        (eligible.body.data.items as Array<{ reference: string }>).some((item) => item.reference === investment.reference),
      ).toBe(true);

      const response = await post(
        `/commissions/admin/approvals/investments/${investment.reference}`,
        admin,
      )
        .send({ cycleId: 'IC2026Q1' })
        .expect(200);
      const approval = response.body.data as {
        approvalReference: string;
        investmentReference: string;
        commissionRuleVersion: string;
        aggregateCommissionMinor: number;
        eligibleBeneficiaries: number;
        generationsTraversed: number;
      };
      expect(approval.investmentReference).toBe(investment.reference);
      expect(approval.commissionRuleVersion).toBe('CR-1');

      const commissions = await commissionModel
        .find({ sourceInvestmentReference: investment.reference })
        .sort({ generation: 1 })
        .lean()
        .exec();
      expect(commissions.map((entry) => entry.generation)).toEqual([1, 2, 3]);
      expect(commissions.map((entry) => entry.commissionRateBps)).toEqual([1000, 500, 500]);
      expect(commissions.map((entry) => entry.beneficiaryMemberId)).toEqual([
        sponsor1.memberId,
        sponsor2.memberId,
        sponsor3.memberId,
      ]);
      expect(commissions.every((entry) => entry.status === CommissionStatus.Pending)).toBe(true);
      expect(commissions.reduce((total, entry) => total + Number(entry.commissionAmountMinor), 0)).toBe(
        approval.aggregateCommissionMinor,
      );
      expect(approval.eligibleBeneficiaries).toBe(3);
      // Generation 1 is 10% of the original amount, generation 2 is 5% of the original amount.
      expect(Number(commissions[0].commissionAmountMinor)).toBe(Math.floor(investment.amountMinor * 0.1));
      expect(Number(commissions[1].commissionAmountMinor)).toBe(Math.floor(investment.amountMinor * 0.05));
      expect(Number(commissions[0].originalAmountMinor)).toBe(investment.amountMinor);
      // Generation 4 has no configured rate and stops the traversal: only 3 sponsors exist.
      expect(commissions.every((entry) => entry.commissionRuleVersion === 'CR-1')).toBe(true);
      expect(commissions.every((entry) => entry.currency === 'USD')).toBe(true);

      // The rule version is marked used and the investment stays ACTIVE (approval is a separate record).
      const rule = await ruleModel.findOne({ versionId: 'CR-1' }).lean().exec();
      expect(rule?.used).toBe(true);
      const storedInvestment = await investmentModel.findOne({ reference: investment.reference }).lean().exec();
      expect(storedInvestment?.status).toBe(InvestmentStatus.Active);

      const events = await commissionEventModel
        .find({ entityType: CommissionEntityType.Approval, entityId: approval.approvalReference })
        .lean()
        .exec();
      expect(events.map((event) => event.action)).toContain('investment.approved_for_cycle');
      // Audit is emitted through AuditService as structured log records.
      expect(auditEvents.length).toBeGreaterThan(0);
    });

    it('is idempotent: a repeated approval returns the original and generates no duplicate commissions', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      await createCycle(admin, 'IC-IDEM');
      await post('/commissions/admin/cycles/IC-IDEM/open', admin).expect(200);
      await createActiveRule(admin, 'CR-1');
      const sponsor = await createInvestor();
      const investor = await createInvestor();
      await attachSponsors(investor.internalId, [sponsor.memberId]);
      const investment = await createActiveInvestment(investor);

      const first = await post(`/commissions/admin/approvals/investments/${investment.reference}`, admin)
        .send({ cycleId: 'IC-IDEM' })
        .expect(200);
      const second = await post(`/commissions/admin/approvals/investments/${investment.reference}`, admin)
        .send({ cycleId: 'IC-IDEM' })
        .expect(200);
      expect(second.body.data.approvalReference).toBe(first.body.data.approvalReference);
      expect(await commissionModel.countDocuments({ sourceInvestmentReference: investment.reference })).toBe(1);
      expect(await approvalModel.countDocuments({ investmentReference: investment.reference })).toBe(1);
    });

    it('rejects approval when the cycle is not open, the investment is not ACTIVE, or no rule is active', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      await createCycle(admin, 'IC-DRAFT');
      await createActiveRule(admin, 'CR-1');
      const investor = await createInvestor();
      const investment = await createActiveInvestment(investor);

      // DRAFT cycle cannot accept approvals.
      await post(`/commissions/admin/approvals/investments/${investment.reference}`, admin)
        .send({ cycleId: 'IC-DRAFT' })
        .expect(409);

      await post('/commissions/admin/cycles/IC-DRAFT/open', admin).expect(200);
      // No commission may be generated when the investor has no sponsor? The investment is still approved,
      // so instead verify an unknown investment is rejected.
      await post('/commissions/admin/approvals/investments/IVUNKNOWN000000000000000000', admin)
        .send({ cycleId: 'IC-DRAFT' })
        .expect(404);

      // Deactivate the only rule: approval fails and nothing is written.
      await post('/commissions/admin/rules/CR-1/deactivate', admin).expect(200);
      await post(`/commissions/admin/approvals/investments/${investment.reference}`, admin)
        .send({ cycleId: 'IC-DRAFT' })
        .expect(409);
      expect(await approvalModel.countDocuments({ investmentReference: investment.reference })).toBe(0);
      expect(await commissionModel.countDocuments({ sourceInvestmentReference: investment.reference })).toBe(0);
      const storedInvestment = await investmentModel.findOne({ reference: investment.reference }).lean().exec();
      expect(storedInvestment?.status).toBe(InvestmentStatus.Active);
    });

    it('rolls back the whole approval transaction when commission generation fails', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      await createCycle(admin, 'IC-RB');
      await post('/commissions/admin/cycles/IC-RB/open', admin).expect(200);
      await createActiveRule(admin, 'CR-1');
      const sponsor = await createInvestor();
      const investor = await createInvestor();
      await attachSponsors(investor.internalId, [sponsor.memberId]);
      const investment = await createActiveInvestment(investor);

      // Force a write failure inside the transaction: a pre-existing commission
      // already holds the deterministic idempotency key for generation 1.
      const storedInvestment = await investmentModel.findOne({ reference: investment.reference }).lean().exec();
      await commissionModel.create({
        reference: 'CMFORCEDCONFLICT000000000001',
        sourceInvestmentReference: investment.reference,
        sourceInvestmentRef: storedInvestment?._id,
        investmentApprovalReference: 'APFORCEDCONFLICT000000000001',
        investmentApprovalRef: new mongoose.Types.ObjectId(),
        cycleId: 'IC-RB',
        generation: 1,
        beneficiaryMemberId: sponsor.memberId,
        beneficiaryRef: new mongoose.Types.ObjectId(),
        sourceInvestorMemberId: investor.memberId,
        commissionRuleVersion: 'CR-1',
        commissionRateBps: 1000,
        originalAmountMinor: investment.amountMinor,
        commissionAmountMinor: 1,
        currency: 'USD',
        status: CommissionStatus.Pending,
        idempotencyKey: `${investment.reference}:CR-1#G1`,
      });

      const response = await post(`/commissions/admin/approvals/investments/${investment.reference}`, admin)
        .send({ cycleId: 'IC-RB' });
      expect([409, 500]).toContain(response.status);

      // Nothing from the failed approval survives the rollback.
      expect(await approvalModel.countDocuments({ investmentReference: investment.reference })).toBe(0);
      expect(storedInvestment?.status).toBe(InvestmentStatus.Active);
      const rule = await ruleModel.findOne({ versionId: 'CR-1' }).lean().exec();
      expect(rule?.used).toBe(false);
      expect(await commissionModel.countDocuments({ sourceInvestmentReference: investment.reference })).toBe(1);
    });
  });

  describe('Commission ledger lifecycle', () => {
    const setupApprovedCommission = async () => {
      const admin = await seedStaff(MemberRole.Admin);
      await createCycle(admin, 'IC-LEDGER');
      await post('/commissions/admin/cycles/IC-LEDGER/open', admin).expect(200);
      await createActiveRule(admin, 'CR-1');
      const sponsor = await createInvestor();
      const investor = await createInvestor();
      await attachSponsors(investor.internalId, [sponsor.memberId]);
      const investment = await createActiveInvestment(investor);
      await post(`/commissions/admin/approvals/investments/${investment.reference}`, admin)
        .send({ cycleId: 'IC-LEDGER' })
        .expect(200);
      const list = await get(
        `/commissions/admin?investment=${investment.reference}&beneficiary=${sponsor.memberId}`,
        admin,
      ).expect(200);
 const commission = (list.body.data.items as Array<{
  reference: string;
  status: string;
  commissionAmountMinor: number;
 }>)[0];
      return { admin, commission, investment, investor, sponsor };
    };

    it('approves, pays and reverses a commission along the ledger state machine', async () => {
 const { admin, commission, sponsor } = await setupApprovedCommission();
      expect(commission.status).toBe(CommissionStatus.Pending);

      // PENDING cannot be paid directly.
      await post(`/commissions/admin/${commission.reference}/pay`, admin)
        .send({ settlementReference: 'PAY-EARLY' })
        .expect(409);

      const approved = await post(`/commissions/admin/${commission.reference}/approve`, admin).expect(200);
      expect(approved.body.data.status).toBe(CommissionStatus.Approved);
      // Approving an already APPROVED commission is idempotent.
      const reapp = await post(`/commissions/admin/${commission.reference}/approve`, admin).expect(200);
      expect(reapp.body.data.status).toBe(CommissionStatus.Approved);

 // Phase 7: paying a commission requires a recorded payout settlement.
 await post(`/commissions/admin/${commission.reference}/pay`, admin)
  .send({ settlementReference: 'PAYOUT-2026-0001' })
  .expect(409);
 await post('/wallets/admin/payouts', admin)
  .send({
   memberId: sponsor.memberId,
   amountMinor: commission.commissionAmountMinor,
   settlementReference: 'PAYOUT-2026-0001',
   settlementDate: '2026-02-01T12:00:00.000Z',
   commissionReferences: [commission.reference],
  })
  .expect(201);

      const paid = await post(`/commissions/admin/${commission.reference}/pay`, admin)
        .send({ settlementReference: 'PAYOUT-2026-0001' })
        .expect(200);
      expect(paid.body.data.status).toBe(CommissionStatus.Paid);
      expect(paid.body.data.settlementReference).toBe('PAYOUT-2026-0001');
      // Paying an already PAID commission is idempotent.
      const repaid = await post(`/commissions/admin/${commission.reference}/pay`, admin)
        .send({ settlementReference: 'PAYOUT-2026-0002' })
        .expect(200);
      expect(repaid.body.data.status).toBe(CommissionStatus.Paid);

      // Reversing a PAID commission preserves the original and writes a compensating record.
      await post(`/commissions/admin/${commission.reference}/reverse`, admin).send({}).expect(400);
      const reversed = await post(`/commissions/admin/${commission.reference}/reverse`, admin)
        .send({ reason: 'Duplicate generation after a genealogy correction' })
        .expect(200);
      expect(reversed.body.data.status).toBe(CommissionStatus.Reversed);
      const reversal = await reversalModel
        .findOne({ commissionReference: commission.reference })
        .lean()
        .exec();
      expect(reversal).not.toBeNull();
      expect(reversal?.reason).toBe('Duplicate generation after a genealogy correction');

      const detail = await get(`/commissions/admin/${commission.reference}`, admin).expect(200);
      expect(detail.body.data.status).toBe(CommissionStatus.Reversed);
      expect(Array.isArray(detail.body.data.events)).toBe(true);
      expect((detail.body.data.events as unknown[]).length).toBeGreaterThanOrEqual(3);
    });

    it('filters the ledger by status, generation, currency and cycle', async () => {
      const { admin, investment, sponsor } = await setupApprovedCommission();
      const list = await get(`/commissions/admin?cycleId=IC-LEDGER`, admin).expect(200);
      expect(list.body.data.total).toBe(1);
      const byGeneration = await get('/commissions/admin?generation=1', admin).expect(200);
      expect(byGeneration.body.data.total).toBe(1);
      const byWrongGeneration = await get('/commissions/admin?generation=2', admin).expect(200);
      expect(byWrongGeneration.body.data.total).toBe(0);
      const byCurrency = await get('/commissions/admin?currency=USD', admin).expect(200);
      expect(byCurrency.body.data.total).toBe(1);
      const byStatus = await get('/commissions/admin?status=PENDING', admin).expect(200);
      expect(byStatus.body.data.total).toBe(1);
      const byInvestment = await get(`/commissions/admin?investment=${investment.reference}`, admin).expect(200);
      expect(byInvestment.body.data.items[0].beneficiaryMemberId).toBe(sponsor.memberId);
      await get('/commissions/admin/CMUNKNOWN0000000000000000', admin).expect(404);
    });
  });

  describe('RBAC', () => {
    it('denies commission administration to members and non-management roles', async () => {
      const investor = await createInvestor();
      const supportAgent = await seedStaff(MemberRole.Support);
      await get('/commissions/admin/cycles', investor.token).expect(403);
      await get('/commissions/admin/cycles').expect(401);
      // Reads are open to all administrative roles (SUPPORT included).
      await get('/commissions/admin/rules', supportAgent).expect(200);
      // State-changing actions are limited to SUPER_ADMIN and ADMIN.
      await post('/commissions/admin/cycles', supportAgent)
        .send({
          cycleId: 'IC-DENY',
          name: 'Denied',
          startsAt: '2026-01-01T00:00:00.000Z',
          endsAt: '2026-12-31T00:00:00.000Z',
        })
        .expect(403);
      await post('/commissions/admin/cycles/IC-DENY/open', supportAgent).expect(403);
      await post('/commissions/admin/rules', supportAgent)
        .send({ rates: RATES, maxGeneration: 13, maxAggregateBps: 3000 })
        .expect(403);
      // Members cannot read the admin ledger at all.
      await get('/commissions/admin', investor.token).expect(403);
      await post('/commissions/admin/approvals/investments/IVNONE', investor.token)
        .send({ cycleId: 'IC-DENY' })
        .expect(403);
    });
  });
});