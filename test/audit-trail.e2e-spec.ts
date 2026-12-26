import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { getStorageToken } from '@nestjs/throttler';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { AuditService } from '../src/audit/audit.service';
import { AuditQueryService } from '../src/audit/audit-query.service';
import { PasswordService } from '../src/auth/password.service';
import { AccountStatus } from '../src/common/enums/account-status.enum';
import { MemberRole } from '../src/common/enums/member-role.enum';
import { InvestmentPackagesSeeder } from '../src/investments/investment-packages.seeder';
import { MembershipPaymentStatus } from '../src/payments/enums/membership-payment-status.enum';
import { PAYMENT_PROVIDER } from '../src/payments/interfaces/payment-provider.interface';
import { FakePaymentProvider } from './support/fake-payment-provider';

jest.setTimeout(180_000);

const PASSWORD = 'Str0ng!Passw0rd#2026';
const API = '/api/v1';
const PKG_250 = 'PKG-USD-250';

/**
 * Phase 10.2 — persistent financial audit trail, append-only schema-level
 * immutability and the read-only admin audit query surface.
 */
describe('Financial audit trail (e2e)', () => {
  let app: INestApplication;
  let mongo: MongoMemoryReplSet;
  let memberModel: mongoose.Model<Record<string, unknown>>;
  let sessionModel: mongoose.Model<Record<string, unknown>>;
  let paymentModel: mongoose.Model<Record<string, unknown>>;
  let investmentModel: mongoose.Model<Record<string, unknown>>;
  let walletModel: mongoose.Model<Record<string, unknown>>;
  let walletTransactionModel: mongoose.Model<Record<string, unknown>>;
  let auditEventModel: mongoose.Model<Record<string, unknown>>;
  let entryModel: mongoose.Model<Record<string, unknown>>;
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

  interface Actor {
    memberId: string;
    email: string;
    token: string;
  }

  const register = async (): Promise<{ memberId: string; email: string; paymentReference: string }> => {
    const email = nextEmail();
    const response = await http()
      .post(`${API}/auth/register`)
      .send({ firstName: 'Test', lastName: 'Member', email, password: PASSWORD })
      .expect(201);
    return {
      memberId: response.body.data.member.memberId as string,
      email,
      paymentReference: response.body.data.payment.payment.reference as string,
    };
  };

  const login = async (email: string): Promise<string> => {
    const response = await http().post(`${API}/auth/login`).send({ email, password: PASSWORD }).expect(200);
    return response.body.data.tokens.accessToken as string;
  };

  const createInvestor = async (): Promise<Actor> => {
    const member = await register();
    const stored = await paymentModel.findOne({ reference: member.paymentReference }).lean().exec();
    provider.verification = provider.successSnapshot({
      memberId: member.memberId,
      providerTransactionReference: String(stored?.providerTransactionReference ?? ''),
    });
    const token = await login(member.email);
    await post(`/payments/me/${member.paymentReference}/verify`, token).expect(200);
    return { memberId: member.memberId, email: member.email, token };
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

  const startInvestment = async (investor: Actor): Promise<string> => {
    const created = await post('/investments/me', investor.token)
      .send({ packageId: PKG_250, idempotencyKey: `k-${Math.random().toString(36).slice(2, 12)}` })
      .expect(201);
    const paymentReference = created.body.data.payment.reference as string;
    const stored = await paymentModel.findOne({ reference: paymentReference }).lean().exec();
    provider.verification = provider.successSnapshot({
      memberId: String(stored?.memberPublicId ?? investor.memberId),
      providerTransactionReference: String(stored?.providerTransactionReference ?? ''),
      amountMinor: Number(stored?.amountMinor ?? 0),
      currency: String(stored?.currency ?? 'USD'),
    });
    await post(`/payments/me/${paymentReference}/verify`, investor.token).send().expect(200);
    return created.body.data.investment.reference as string;
  };

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    process.env.MONGODB_URI = mongo.getUri('richkris_audit_test');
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
    investmentModel = app.get(getModelToken('Investment'));
    walletModel = app.get(getModelToken('Wallet'));
    walletTransactionModel = app.get(getModelToken('WalletTransaction'));
    auditEventModel = app.get(getModelToken('FinancialAuditEvent'));
    entryModel = app.get(getModelToken('ProjectFinancialEntry'));

    await Promise.all([
      memberModel.syncIndexes(),
      sessionModel.syncIndexes(),
      paymentModel.syncIndexes(),
      investmentModel.syncIndexes(),
      walletModel.syncIndexes(),
      walletTransactionModel.syncIndexes(),
      auditEventModel.syncIndexes(),
      entryModel.syncIndexes(),
    ]);
    await app.get(InvestmentPackagesSeeder).seed();
  });

  afterAll(async () => {
    await app.close();
    await mongoose.disconnect();
    await mongo.stop();
  });

  beforeEach(() => {
    provider.verification = null;
    provider.verificationFails = false;
  });

  it('persists a financial audit event for wallet adjustments with a correlation id', async () => {
    const admin = await seedStaff(MemberRole.Admin);
    const investor = await createInvestor();

    const response = await http()
      .post(`${API}/wallets/admin/members/${investor.memberId}/adjust`)
      .set('Authorization', `Bearer ${admin}`)
      .set('x-request-id', 'corr-adjust-1')
      .send({ type: 'ADMIN_CREDIT', amountMinor: 5_000, reason: 'Goodwill credit' })
      .expect(200);

    const stored = await auditEventModel
      .findOne({ entityType: 'WALLET', eventType: 'wallet.adjusted' })
      .lean()
      .exec();
    expect(stored).not.toBeNull();
    expect(stored?.outcome).toBe('SUCCESS');
    expect(stored?.actorMemberId).toBeTruthy();
    expect(stored?.correlationId).toBe('corr-adjust-1');
    expect(stored?.newState).toMatchObject({ availableMinor: 5_000 });
    expect(response.body.data.availableMinor).toBe(5_000);

    // The ledger entry append is also audited, inside the same transaction.
    const ledgerAudit = await auditEventModel
      .findOne({ entityType: 'WALLET_TRANSACTION' })
      .lean()
      .exec();
    expect(ledgerAudit).not.toBeNull();
    expect(ledgerAudit?.eventType).toContain('wallet.transaction.');
  });

  it('records audit events for payment lifecycle and reversal verification', async () => {
    const investigator = await createInvestor();
    const investmentReference = await startInvestment(investigator);

    const paymentAudit = await auditEventModel
      .find({ module: 'payments' })
      .lean()
      .exec();
    expect(paymentAudit.length).toBeGreaterThan(0);
    expect(paymentAudit.every((event) => event.entityType === 'PAYMENT')).toBe(true);
    expect(paymentAudit.some((event) => event.entityReference === investmentReference)).toBe(false);

    const body = await get('/audit/admin/events?module=payments', await seedStaff(MemberRole.Support))
      .expect(200);
    expect(body.body.data.total).toBeGreaterThan(0);
    expect(body.body.data.items[0]).toHaveProperty('reference');
    expect(body.body.data.items[0].module).toBe('payments');
  });

  it('rejects mutations and deletes at the schema level on append-only collections', async () => {
    const investor = await createInvestor();
    await startInvestment(investor);
    const entry = await walletTransactionModel.findOne({}).lean().exec();
    expect(entry).not.toBeNull();

    await expect(
      walletTransactionModel.updateOne({ _id: entry?._id }, { $set: { amountMinor: 1 } }).exec(),
    ).rejects.toThrow(/IMMUTABLE_RECORD/);
    await expect(
      walletTransactionModel.findOneAndUpdate({ _id: entry?._id }, { $inc: { amountMinor: 1 } }).exec(),
    ).rejects.toThrow(/IMMUTABLE_RECORD/);

    const audit = await auditEventModel.findOne({}).lean().exec();
    expect(audit).not.toBeNull();
    await expect(
      auditEventModel.updateOne({ _id: audit?._id }, { $set: { outcome: 'FAILURE' } }).exec(),
    ).rejects.toThrow(/IMMUTABLE_RECORD/);
  });

  it('requires an administrative role for the audit query endpoints', async () => {
    const investor = await createInvestor();
    await get('/audit/admin/events', investor.token).expect(403);
    await get('/audit/admin/events').expect(401);
  });

  it('validates audit query filters and paginates newest-first', async () => {
    const admin = await seedStaff(MemberRole.Admin);
    const target = await createInvestor();
    await http()
      .post(`${API}/wallets/admin/members/${target.memberId}/adjust`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ type: 'ADMIN_CREDIT', amountMinor: 100, reason: 'First' })
      .expect(200);
    await http()
      .post(`${API}/wallets/admin/members/${target.memberId}/adjust`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ type: 'ADMIN_CREDIT', amountMinor: 200, reason: 'Second' })
      .expect(200);

    const page = await get('/audit/admin/events?module=wallets&limit=1&page=1', admin).expect(200);
    expect(page.body.data.limit).toBe(1);
    expect(page.body.data.items).toHaveLength(1);
    expect(page.body.data.pages).toBeGreaterThanOrEqual(1);

    await get('/audit/admin/events?outcome=unknown', admin).expect(400);
    await get('/audit/admin/events?from=2026-01-01T00:00:00.000Z&to=2024-01-01T00:00:00.000Z', admin)
      .expect(400);
    await get('/audit/admin/events?from=2020-01-01T00:00:00.000Z&to=2026-01-01T00:00:00.000Z', admin)
      .expect(400);
    await get('/audit/admin/events?module=../../etc', admin).expect(400);
  });

  it('exposes the entity timeline with compensating-event verification', async () => {
    const admin = await seedStaff(MemberRole.Admin);
    const target = await createInvestor();
    await http()
      .post(`${API}/wallets/admin/members/${target.memberId}/adjust`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ type: 'ADMIN_CREDIT', amountMinor: 250, reason: 'Compensation test' })
      .expect(200);

    const audit = await auditEventModel.findOne({ entityType: 'WALLET' }).lean().exec();
    expect(audit).not.toBeNull();
    const entityReference = String(audit?.entityReference);

    const timeline = await get(
      `/audit/admin/entities/WALLET/${entityReference}`,
      admin,
    ).expect(200);
    expect(timeline.body.data.entityType).toBe('WALLET');
    expect(timeline.body.data.eventCount).toBeGreaterThan(0);
    expect(timeline.body.data.hasCompensatingEvent).toBe(true);
    expect(timeline.body.data.timeline[0].eventType).toBe('wallet.adjusted');

    await get('/audit/admin/entities/WALLET/WT_UNKNOWN_REFERENCE', admin).expect(404);
  });

  it('never persists credentials even if a caller passes them in metadata', async () => {
    const service = app.get(AuditService);
    await service.recordFinancial({
      module: 'wallets',
      entityType: 'WALLET',
      entityReference: 'WT_REDACTION_PROBE',
      eventType: 'wallet.redaction.probe',
      outcome: 'success',
      actorMemberId: 'RKPROBE',
      actorRole: 'ADMIN',
      metadata: { password: 'hunter2', tokenHash: 'deadbeef', amountMinor: 10 },
    });

    const stored = await auditEventModel
      .findOne({ entityReference: 'WT_REDACTION_PROBE' })
      .lean()
      .exec();
    expect(stored).not.toBeNull();
    expect(JSON.stringify(stored)).not.toContain('hunter2');
    expect(JSON.stringify(stored)).not.toContain('deadbeef');
    expect(stored?.metadata).toMatchObject({ password: '[redacted]', tokenHash: '[redacted]', amountMinor: 10 });
  });

  it('isolates an audit persistence failure from an already-committed business operation', async () => {
    const service = app.get(AuditService);
    const spy = jest
      .spyOn(auditEventModel, 'create')
      .mockRejectedValueOnce(new Error('simulated audit write failure'));

    // Outside a transaction the failure is logged and swallowed: the call
    // resolves with null instead of throwing.
    await expect(
      service.recordFinancial({
        module: 'wallets',
        entityType: 'WALLET',
        entityReference: 'WT_FAILURE_ISOLATION',
        eventType: 'wallet.failure.isolation',
        outcome: 'success',
      }),
    ).resolves.toBeNull();

    spy.mockRestore();

    // The query service still works and reports the empty result.
    const query = app.get(AuditQueryService);
    const listed = await query.listEvents({ entityReference: 'WT_FAILURE_ISOLATION' });
    expect(listed.total).toBe(0);
  });
});