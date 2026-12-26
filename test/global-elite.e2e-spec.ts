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
import { MembershipPaymentStatus } from '../src/payments/enums/membership-payment-status.enum';
import { PAYMENT_PROVIDER } from '../src/payments/interfaces/payment-provider.interface';
import { FakePaymentProvider } from './support/fake-payment-provider';

jest.setTimeout(180_000);

const PASSWORD = 'Str0ng!Passw0rd#2026';
const API = '/api/v1';

interface Actor {
  memberId: string;
  email: string;
  token: string;
}

/**
 * Phase 9 — Richkris Global Elite: projects, investor applications, document
 * metadata, progress reports, RBAC, member isolation and proof that Global
 * Elite never modifies Property/Land Network, Phase 8 accounting, commissions
 * or wallets.
 */
describe('Richkris Global Elite (e2e)', () => {
  let app: INestApplication;
  let mongo: MongoMemoryReplSet;
  let memberModel: mongoose.Model<Record<string, unknown>>;
  let walletModel: mongoose.Model<Record<string, unknown>>;
  let walletTransactionModel: mongoose.Model<Record<string, unknown>>;
  let commissionModel: mongoose.Model<Record<string, unknown>>;
  let sponsorLinkModel: mongoose.Model<Record<string, unknown>>;
  let projectModel: mongoose.Model<Record<string, unknown>>;
  let applicationModel: mongoose.Model<Record<string, unknown>>;
  let documentModel: mongoose.Model<Record<string, unknown>>;
  let reportModel: mongoose.Model<Record<string, unknown>>;
  const auditEvents: Array<{ action: string; outcome: string; metadata?: Record<string, unknown> }> = [];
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
  const nextEmail = (prefix = 'ge'): string => {
    emailCounter += 1;
    return `${prefix}${emailCounter}@example.com`;
  };

  const login = async (email: string): Promise<string> => {
    const response = await http().post(`${API}/auth/login`).send({ email, password: PASSWORD }).expect(200);
    return response.body.data.tokens.accessToken as string;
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

  const createMember = async (): Promise<Actor> => {
    const email = nextEmail();
    const response = await http()
      .post(`${API}/auth/register`)
      .send({ firstName: 'Test', lastName: 'Member', email, password: PASSWORD })
      .expect(201);
    const publicId = response.body.data.member.memberId as string;
    await memberModel
      .updateOne(
        { memberId: publicId },
        {
          $set: {
            status: AccountStatus.Active,
            membershipPaymentStatus: MembershipPaymentStatus.Paid,
            emailVerified: true,
          },
        },
      )
      .exec();
    return { memberId: publicId, email, token: await login(email) };
  };

  const createProject = async (
    adminToken: string,
    overrides: Record<string, unknown> = {},
  ): Promise<{ reference: string; status: string; published: boolean }> => {
    const response = await post('/global-elite/admin/projects', adminToken)
      .send({
        name: `Elite Tower ${Math.random().toString(36).slice(2, 8)}`,
        description: 'Mixed-use tower construction offering',
        investmentOverview: 'Construction of a 24-storey mixed-use tower.',
        constructionCategory: 'COMMERCIAL',
        location: 'Nairobi, Kenya',
        internalNotes: 'Internal: confirm contractor before opening',
        ...overrides,
      });
    // eslint-disable-next-line no-console
    if (response.status !== 201) console.error('DBG', response.status, JSON.stringify(response.body));
    expect(response.status).toBe(201);
    return response.body.data as { reference: string; status: string; published: boolean };
  };

  /** Drives a project through the lifecycle to OPEN_FOR_APPLICATIONS and published. */
  const openProject = async (adminToken: string): Promise<{ reference: string }> => {
    const project = await createProject(adminToken);
    for (const status of ['UNDER_REVIEW', 'APPROVED', 'OPEN_FOR_APPLICATIONS']) {
      await post(`/global-elite/admin/projects/${project.reference}/status`, adminToken)
        .send({ status, reason: `Transition to ${status}` })
        .expect(200);
    }
    await post(`/global-elite/admin/projects/${project.reference}/publication`, adminToken)
      .send({ published: true })
      .expect(200);
    return { reference: project.reference };
  };

  const submitApplication = async (
    member: Actor,
    projectReference: string,
    amountMajor = 25_000,
  ): Promise<{ reference: string; status: string; requestedAmountMinor: number }> => {
    const created = await post('/global-elite/applications', member.token)
      .send({ projectReference, amountMajor, currency: 'USD' })
      .expect(201);
    const reference = created.body.data.reference as string;
    await post(`/global-elite/applications/me/${reference}/submit`, member.token).expect(200);
    return created.body.data as { reference: string; status: string; requestedAmountMinor: number };
  };

  const approveApplication = async (adminToken: string, reference: string): Promise<void> => {
    await post(`/global-elite/admin/applications/${reference}/start-review`, adminToken).expect(200);
    await post(`/global-elite/admin/applications/${reference}/review`, adminToken)
      .send({ decision: 'APPROVED', reviewNotes: 'Meets criteria' })
      .expect(200);
  };

  const addDocument = async (
    adminToken: string,
    projectReference: string,
    overrides: Record<string, unknown> = {},
  ): Promise<{ reference: string; version: number }> => {
    const response = await post('/global-elite/admin/documents', adminToken)
      .send({
        projectReference,
        documentType: 'CONSTRUCTION_PLAN',
        title: 'Structural plan',
        storageReference: `s3://richkris-global-elite/plans/${Math.random().toString(36).slice(2, 10)}.pdf`,
        fileName: 'plan.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 2048,
        accessClassification: 'PUBLIC',
        ...overrides,
      })
      .expect(201);
    return response.body.data as { reference: string; version: number };
  };

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    process.env.MONGODB_URI = mongo.getUri('richkris_global_elite_test');
    process.env.MONGODB_RETRY_ATTEMPTS = '0';
    process.env.AUTH_ARGON2_MEMORY_KIB = '8192';
    process.env.AUTH_ARGON2_TIME_COST = '2';
    process.env.RATE_LIMIT_LIMIT = '10000';

    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_PROVIDER)
      .useValue(new FakePaymentProvider())
      .overrideProvider(getStorageToken())
      .useValue({
        increment: async () => ({ totalHits: 1, timeToExpire: 60, isBlocked: false, timeToBlockExpire: 0 }),
      })
      .compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    configureApp(app);
    await app.init();

    memberModel = app.get(getModelToken('Member'));
    walletModel = app.get(getModelToken('Wallet'));
    walletTransactionModel = app.get(getModelToken('WalletTransaction'));
    commissionModel = app.get(getModelToken('Commission'));
    sponsorLinkModel = app.get(getModelToken('SponsorLink'));
    projectModel = app.get(getModelToken('GlobalEliteProject'));
    applicationModel = app.get(getModelToken('GlobalEliteApplication'));
    documentModel = app.get(getModelToken('GlobalEliteDocument'));
    reportModel = app.get(getModelToken('GlobalEliteProgressReport'));
    const audit = app.get(AuditService);
    jest.spyOn(audit, 'record').mockImplementation((event) => {
      auditEvents.push({ action: event.action, outcome: event.outcome, metadata: event.metadata });
    });
    await Promise.all([
      memberModel.syncIndexes(),
      walletModel.syncIndexes(),
      walletTransactionModel.syncIndexes(),
      commissionModel.syncIndexes(),
      sponsorLinkModel.syncIndexes(),
      projectModel.syncIndexes(),
      applicationModel.syncIndexes(),
      documentModel.syncIndexes(),
      reportModel.syncIndexes(),
    ]);
  });

  afterEach(async () => {
    await Promise.all([
      memberModel.deleteMany({}),
      walletModel.deleteMany({}),
      walletTransactionModel.deleteMany({}),
      commissionModel.deleteMany({}),
      sponsorLinkModel.deleteMany({}),
      projectModel.deleteMany({}),
      applicationModel.deleteMany({}),
      documentModel.deleteMany({}),
      reportModel.deleteMany({}),
    ]);
    auditEvents.length = 0;
  });

  afterAll(async () => {
    await app.close();
    await mongoose.disconnect();
    await mongo.stop();
  });

  describe('projects', () => {
    it('requires authentication and restricts administration to privileged roles', async () => {
      await get('/global-elite/admin/projects').expect(401);
      const member = await createMember();
      await get('/global-elite/admin/projects', member.token).expect(403);
      await post('/global-elite/admin/projects', member.token).send({}).expect(403);
      await get('/global-elite/admin/applications', member.token).expect(403);
      await get('/global-elite/admin/documents', member.token).expect(403);
      await get('/global-elite/admin/progress-reports', member.token).expect(403);

      const support = await seedStaff(MemberRole.Support);
      await get('/global-elite/admin/projects', support).expect(200);
      await post('/global-elite/admin/projects', support)
        .send({ name: 'Support project', constructionCategory: 'OTHER' })
        .expect(403);
    });

    it('creates a DRAFT unpublished project and validates the payload', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await createProject(admin);
      expect(project.status).toBe('DRAFT');
      expect(project.published).toBe(false);
      expect(project.reference).toMatch(/^GEP[A-HJ-NP-Z2-9]{24}$/);

      const fetched = await get(`/global-elite/admin/projects/${project.reference}`, admin).expect(200);
      expect(fetched.body.data.statusHistory).toHaveLength(1);
      expect(fetched.body.data.internalNotes).toContain('Internal');

      await post('/global-elite/admin/projects', admin).send({ name: 'Missing category' }).expect(400);
      await post('/global-elite/admin/projects', admin)
        .send({ name: 'Bad category', constructionCategory: 'SPACESHIP' })
        .expect(400);
      await post('/global-elite/admin/projects', admin)
        .send({ name: 'Bad image ref', constructionCategory: 'OTHER', imageReferences: ['../etc/passwd'] })
        .expect(400);
    });

    it('enforces explicit lifecycle transitions and never auto-opens applications on approval', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await createProject(admin);

      // DRAFT cannot jump straight to APPROVED or OPEN_FOR_APPLICATIONS.
      await post(`/global-elite/admin/projects/${project.reference}/status`, admin)
        .send({ status: 'APPROVED' })
        .expect(409);
      await post(`/global-elite/admin/projects/${project.reference}/status`, admin)
        .send({ status: 'OPEN_FOR_APPLICATIONS' })
        .expect(409);

      await post(`/global-elite/admin/projects/${project.reference}/status`, admin)
        .send({ status: 'UNDER_REVIEW' })
        .expect(200);
      const approved = await post(`/global-elite/admin/projects/${project.reference}/status`, admin)
        .send({ status: 'APPROVED', reason: 'Committee approved' })
        .expect(200);
      expect(approved.body.data.status).toBe('APPROVED');

      // APPROVED is NOT open for applications until the separate transition runs.
      const member = await createMember();
      await post('/global-elite/applications', member.token)
        .send({ projectReference: project.reference, amountMajor: 5000, currency: 'USD' })
        .expect(404);

      await post(`/global-elite/admin/projects/${project.reference}/status`, admin)
        .send({ status: 'CANCELLED', reason: 'Withdrawn from market' })
        .expect(200);
      // CANCELLED is terminal.
      await post(`/global-elite/admin/projects/${project.reference}/status`, admin)
        .send({ status: 'UNDER_REVIEW' })
        .expect(409);
    });

    it('hides unpublished and cancelled projects from member discovery', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const member = await createMember();
      const draft = await createProject(admin);

      await get(`/global-elite/projects/${draft.reference}`, member.token).expect(404);
      const list = await get('/global-elite/projects', member.token).expect(200);
      expect(list.body.data.total).toBe(0);

      await post(`/global-elite/admin/projects/${draft.reference}/publication`, admin)
        .send({ published: true })
        .expect(200);
      const visible = await get(`/global-elite/projects/${draft.reference}`, member.token).expect(200);
      expect(visible.body.data.internalNotes).toBeUndefined();
      expect(JSON.stringify(visible.body.data)).not.toContain('Internal:');

      const listed = await get('/global-elite/projects', member.token).expect(200);
      expect(listed.body.data.total).toBe(1);

      await post('/global-elite/admin/projects', member.token).send({}).expect(403);
      await post(`/global-elite/admin/projects/${draft.reference}/status`, admin)
        .send({ status: 'CANCELLED' })
        .expect(200);
      await get(`/global-elite/projects/${draft.reference}`, member.token).expect(404);
    });

    it('records an audit event for every administrative project action', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await createProject(admin);
      await patch(`/global-elite/admin/projects/${project.reference}`, admin)
        .send({ name: 'Renamed Elite Tower' })
        .expect(200);
      await post(`/global-elite/admin/projects/${project.reference}/status`, admin)
        .send({ status: 'UNDER_REVIEW' })
        .expect(200);
      const actions = auditEvents.map((event) => event.action);
      expect(actions).toContain('global_elite.project.created');
      expect(actions).toContain('global_elite.project.updated');
      expect(actions).toContain('global_elite.project.status.changed');
    });
  });

  describe('investor applications', () => {
    it('validates the $1,000–$100,000,000 USD range, currency and malformed input', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await openProject(admin);
      const member = await createMember();

      // Minimum boundary: $1,000 accepted.
      const min = await post('/global-elite/applications', member.token)
        .send({ projectReference: project.reference, amountMajor: 1000, currency: 'USD' })
        .expect(201);
      expect(min.body.data.requestedAmountMinor).toBe(100_000);
      expect(min.body.data.status).toBe('DRAFT');

      // Maximum boundary: $100,000,000 accepted.
      const max = await post('/global-elite/applications', member.token)
        .send({ projectReference: project.reference, amountMajor: 100_000_000, currency: 'USD' })
        .expect(201);
      expect(max.body.data.requestedAmountMinor).toBe(10_000_000_000);

      // Below minimum and above maximum rejected.
      const below = await post('/global-elite/applications', member.token)
        .send({ projectReference: project.reference, amountMajor: 999, currency: 'USD' })
        .expect(400);
      expect(below.body.error.code).toBe('GLOBAL_ELITE_AMOUNT_OUT_OF_RANGE');
      await post('/global-elite/applications', member.token)
        .send({ projectReference: project.reference, amountMajor: 100_000_001, currency: 'USD' })
        .expect(400);

      // Unsupported currency.
      const eur = await post('/global-elite/applications', member.token)
        .send({ projectReference: project.reference, amountMajor: 5000, currency: 'EUR' })
        .expect(400);
      expect(eur.body.error.code).toBe('GLOBAL_ELITE_CURRENCY_UNSUPPORTED');
      await post('/global-elite/applications', member.token)
        .send({ projectReference: project.reference, amountMajor: 5000, currency: 'US' })
        .expect(400);

      // Malformed input.
      await post('/global-elite/applications', member.token)
        .send({ projectReference: project.reference, amountMajor: 5000.5, currency: 'USD' })
        .expect(400);
      await post('/global-elite/applications', member.token)
        .send({ projectReference: project.reference, amountMajor: 5000, currency: 'USD', extra: true })
        .expect(400);
      await post('/global-elite/applications', member.token)
        .send({ amountMajor: 5000, currency: 'USD' })
        .expect(400);
    });

    it('runs the full submission and administrative review lifecycle', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await openProject(admin);
      const member = await createMember();

      const application = await submitApplication(member, project.reference, 10_000);
      expect(application.status).toBe('DRAFT');

      const submitted = await get(`/global-elite/applications/me/${application.reference}`, member.token).expect(200);
      expect(submitted.body.data.status).toBe('SUBMITTED');
      expect(submitted.body.data.submittedAt).toBeTruthy();

      // Submitted applications cannot be edited or re-submitted.
      await patch(`/global-elite/applications/me/${application.reference}`, member.token)
        .send({ amountMajor: 20_000 })
        .expect(409);
      await post(`/global-elite/applications/me/${application.reference}/submit`, member.token).expect(200);

      // Members cannot review.
      await post(`/global-elite/admin/applications/${application.reference}/review`, member.token)
        .send({ decision: 'APPROVED' })
        .expect(403);

      // Approval requires UNDER_REVIEW first.
      await post(`/global-elite/admin/applications/${application.reference}/review`, admin)
        .send({ decision: 'APPROVED' })
        .expect(409);

      await post(`/global-elite/admin/applications/${application.reference}/start-review`, admin).expect(200);
      const approved = await post(`/global-elite/admin/applications/${application.reference}/review`, admin)
        .send({ decision: 'APPROVED', reviewNotes: 'Approved by investment committee' })
        .expect(200);
      expect(approved.body.data.status).toBe('APPROVED');
      expect(approved.body.data.approvedAt).toBeTruthy();
      // An APPROVED application is terminal.
      await post(`/global-elite/admin/applications/${application.reference}/review`, admin)
        .send({ decision: 'REJECTED', rejectionReason: 'Too late' })
        .expect(409);

      const own = await get(`/global-elite/applications/me/${application.reference}`, member.token).expect(200);
      expect(own.body.data.reviewNotes).toBeUndefined();
      expect(own.body.data.statusHistory).toBeUndefined();

      const adminView = await get(`/global-elite/admin/applications/${application.reference}`, admin).expect(200);
      expect(adminView.body.data.reviewNotes).toBe('Approved by investment committee');
      expect(adminView.body.data.statusHistory.length).toBeGreaterThanOrEqual(3);

      const actions = auditEvents.map((event) => event.action);
      expect(actions).toContain('global_elite.application.created');
      expect(actions).toContain('global_elite.application.status.changed');
    });

    it('requires a rejection reason and records the decision', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await openProject(admin);
      const member = await createMember();
      const application = await submitApplication(member, project.reference, 15_000);

      await post(`/global-elite/admin/applications/${application.reference}/start-review`, admin).expect(200);
      const missing = await post(`/global-elite/admin/applications/${application.reference}/review`, admin)
        .send({ decision: 'REJECTED' })
        .expect(400);
      expect(missing.body.error.code).toBe('GLOBAL_ELITE_REJECTION_REASON_REQUIRED');

      const rejected = await post(`/global-elite/admin/applications/${application.reference}/review`, admin)
        .send({ decision: 'REJECTED', rejectionReason: 'Insufficient documentation' })
        .expect(200);
      expect(rejected.body.data.status).toBe('REJECTED');
      expect(rejected.body.data.rejectionReason).toBe('Insufficient documentation');
      expect(rejected.body.data.rejectedAt).toBeTruthy();

      const invalidDecision = await post(`/global-elite/admin/applications/${application.reference}/review`, admin)
        .send({ decision: 'WITHDRAWN' })
        .expect(400);
      expect(invalidDecision.body.error.code).toBe('GLOBAL_ELITE_APPLICATION_DECISION_INVALID');
    });

    it('supports draft editing, withdrawal and duplicate applications as distinct records', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await openProject(admin);
      const member = await createMember();

      const created = await post('/global-elite/applications', member.token)
        .send({ projectReference: project.reference, amountMajor: 5000, currency: 'USD' })
        .expect(201);
      const reference = created.body.data.reference as string;
      expect(reference).toMatch(/^GEA[A-HJ-NP-Z2-9]{24}$/);

      const edited = await patch(`/global-elite/applications/me/${reference}`, member.token)
        .send({ amountMajor: 7500, memberNotes: 'Updated amount' })
        .expect(200);
      expect(edited.body.data.requestedAmountMinor).toBe(750_000);

      const second = await post('/global-elite/applications', member.token)
        .send({ projectReference: project.reference, amountMajor: 5000, currency: 'USD' })
        .expect(201);
      expect(second.body.data.reference).not.toBe(reference);
      expect(await applicationModel.countDocuments({ memberId: member.memberId })).toBe(2);

      const withdrawn = await post(`/global-elite/applications/me/${reference}/withdraw`, member.token).expect(200);
      expect(withdrawn.body.data.status).toBe('WITHDRAWN');
      expect(withdrawn.body.data.withdrawnAt).toBeTruthy();
      await post(`/global-elite/applications/me/${reference}/submit`, member.token).expect(409);

      const list = await get('/global-elite/applications/me', member.token).expect(200);
      expect(list.body.data.total).toBe(2);
      await get('/global-elite/applications/me?project=' + project.reference, member.token).expect(200);
    });

    it('isolates members so they can only see their own applications', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await openProject(admin);
      const owner = await createMember();
      const other = await createMember();
      const application = await submitApplication(owner, project.reference, 12_000);

      await get(`/global-elite/applications/me/${application.reference}`, other.token).expect(404);
      await patch(`/global-elite/applications/me/${application.reference}`, other.token)
        .send({ amountMajor: 1000 })
        .expect(404);
      await post(`/global-elite/applications/me/${application.reference}/withdraw`, other.token).expect(404);

      const othersList = await get('/global-elite/applications/me', other.token).expect(200);
      expect(othersList.body.data.total).toBe(0);

      // Members cannot use the admin filters to widen their query.
      const widened = await get(`/global-elite/applications/me?member=${owner.memberId}`, other.token).expect(200);
      expect(widened.body.data.total).toBe(0);

      await get('/global-elite/applications/me').expect(401);
    });

    it('refuses applications to projects that are not published or not open', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const member = await createMember();
      const draft = await createProject(admin);
      await post('/global-elite/applications', member.token)
        .send({ projectReference: draft.reference, amountMajor: 5000, currency: 'USD' })
        .expect(404);

      const project = await createProject(admin);
      await post(`/global-elite/admin/projects/${project.reference}/publication`, admin)
        .send({ published: true })
        .expect(200);
      // Published but still DRAFT: not open for applications.
      await post('/global-elite/applications', member.token)
        .send({ projectReference: project.reference, amountMajor: 5000, currency: 'USD' })
        .expect(409);
    });
  });

  describe('project documentation', () => {
    it('stores metadata and storage references and never exposes admin-only documents', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await openProject(admin);
      const member = await createMember();

      const publicDoc = await addDocument(admin, project.reference, {
        documentType: 'PROJECT_DESCRIPTION',
        title: 'Project description',
        accessClassification: 'PUBLIC',
      });
      const investorDoc = await addDocument(admin, project.reference, {
        documentType: 'PROJECT_BUDGET',
        title: 'Project budget',
        accessClassification: 'INVESTOR_ONLY',
      });
      const adminDoc = await addDocument(admin, project.reference, {
        documentType: 'SUPPORTING_MATERIAL',
        title: 'Internal legal memo',
        accessClassification: 'ADMIN_ONLY',
      });

      // Nothing is visible before publication.
      const beforePublish = await get(
        `/global-elite/projects/${project.reference}/documents`,
        member.token,
      ).expect(200);
      expect(beforePublish.body.data.total).toBe(0);

      for (const reference of [publicDoc.reference, investorDoc.reference, adminDoc.reference]) {
        await post(`/global-elite/admin/documents/${reference}/publish`, admin).expect(200);
      }

      const listed = await get(
        `/global-elite/projects/${project.reference}/documents`,
        member.token,
      ).expect(200);
      expect(listed.body.data.total).toBe(1);
      expect(listed.body.data.items[0].reference).toBe(publicDoc.reference);
      expect(listed.body.data.items[0].storageReference).toMatch(/^s3:\/\//);

      await get(
        `/global-elite/projects/${project.reference}/documents/${publicDoc.reference}`,
        member.token,
      ).expect(200);
      await get(
        `/global-elite/projects/${project.reference}/documents/${investorDoc.reference}`,
        member.token,
      ).expect(404);
      await get(
        `/global-elite/projects/${project.reference}/documents/${adminDoc.reference}`,
        member.token,
      ).expect(404);
    });

    it('unlocks investor-only documents for members with an approved application', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await openProject(admin);
      const applicant = await createMember();
      const bystander = await createMember();
      const investorDoc = await addDocument(admin, project.reference, {
        documentType: 'INVESTOR_INFORMATION',
        title: 'Investor information document',
        accessClassification: 'INVESTOR_ONLY',
      });
      await post(`/global-elite/admin/documents/${investorDoc.reference}/publish`, admin).expect(200);

      const application = await submitApplication(applicant, project.reference, 50_000);

      // Submitted is not enough.
      await get(
        `/global-elite/projects/${project.reference}/documents/${investorDoc.reference}`,
        applicant.token,
      ).expect(404);

      await approveApplication(admin, application.reference);

      const listed = await get(
        `/global-elite/projects/${project.reference}/documents`,
        applicant.token,
      ).expect(200);
      expect(listed.body.data.total).toBe(1);
      const fetched = await get(
        `/global-elite/projects/${project.reference}/documents/${investorDoc.reference}`,
        applicant.token,
      ).expect(200);
      expect(fetched.body.data.uploadedBy).toBeUndefined();

      // Bystanders stay excluded.
      const bystanderList = await get(
        `/global-elite/projects/${project.reference}/documents`,
        bystander.token,
      ).expect(200);
      expect(bystanderList.body.data.total).toBe(0);
    });

    it('versions documents and preserves superseded history', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await openProject(admin);
      const first = await addDocument(admin, project.reference);
      expect(first.version).toBe(1);
      await post(`/global-elite/admin/documents/${first.reference}/publish`, admin).expect(200);

      const second = await addDocument(admin, project.reference, {
        supersedesReference: first.reference,
        storageReference: 's3://richkris-global-elite/plans/revised-v2.pdf',
      });
      expect(second.version).toBe(2);
      await post(`/global-elite/admin/documents/${second.reference}/publish`, admin).expect(200);

      const previous = await get(`/global-elite/admin/documents/${first.reference}`, admin).expect(200);
      expect(previous.body.data.publicationStatus).toBe('SUPERSEDED');
      await patch(`/global-elite/admin/documents/${first.reference}`, admin)
        .send({ title: 'Cannot edit' })
        .expect(409);

      const withdrawn = await post(`/global-elite/admin/documents/${second.reference}/withdraw`, admin)
        .send({ reason: 'Plan revised again' })
        .expect(200);
      expect(withdrawn.body.data.publicationStatus).toBe('WITHDRAWN');

      // Withdrawn documents vanish from member listing.
      const member = await createMember();
      const list = await get(`/global-elite/projects/${project.reference}/documents`, member.token).expect(200);
      expect(list.body.data.total).toBe(0);

      const actions = auditEvents.map((event) => event.action);
      expect(actions).toContain('global_elite.document.uploaded');
      expect(actions).toContain('global_elite.document.published');
      expect(actions).toContain('global_elite.document.withdrawn');
    });

    it('rejects invalid storage references and cross-project supersede attempts', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await openProject(admin);
      const otherProject = await createProject(admin);
      await post('/global-elite/admin/documents', admin)
        .send({
          projectReference: project.reference,
          documentType: 'CONSTRUCTION_PLAN',
          title: 'Unsafe reference',
          storageReference: '../../etc/passwd',
          accessClassification: 'PUBLIC',
        })
        .expect(400);
      const first = await addDocument(admin, project.reference);
      await post('/global-elite/admin/documents', admin)
        .send({
          projectReference: otherProject.reference,
          documentType: 'CONSTRUCTION_PLAN',
          title: 'Cross project',
          storageReference: 's3://richkris-global-elite/plans/x.pdf',
          accessClassification: 'PUBLIC',
          supersedesReference: first.reference,
        })
        .expect(400);
    });
  });

  describe('construction progress reporting', () => {
    const createReport = async (
      adminToken: string,
      projectReference: string,
      overrides: Record<string, unknown> = {},
    ): Promise<{ reference: string; version: number; status: string }> => {
      const response = await post('/global-elite/admin/progress-reports', adminToken)
        .send({
          projectReference,
          title: 'March 2026 construction update',
          reportingDate: '2026-03-31T00:00:00.000Z',
          reportingPeriod: 'March 2026',
          progressDescription: 'Piling works reached 70% completion.',
          projectStatusAtReport: 'IN_PROGRESS',
          milestones: [{ name: 'Foundation completed', completed: true, completedAt: '2026-03-15T00:00:00.000Z' }],
          ...overrides,
        })
        .expect(201);
      return response.body.data as { reference: string; version: number; status: string };
    };

    it('lets administrators create, edit and publish a draft, but hides it until published', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await openProject(admin);
      const member = await createMember();

      const report = await createReport(admin, project.reference);
      expect(report.status).toBe('DRAFT');
      expect(report.version).toBe(1);
      expect(report.reference).toMatch(/^GER[A-HJ-NP-Z2-9]{24}$/);

      const edited = await patch(`/global-elite/admin/progress-reports/${report.reference}`, admin)
        .send({ progressDescription: 'Piling works reached 85% completion.' })
        .expect(200);
      expect(edited.body.data.progressDescription).toContain('85%');

      const hidden = await get(
        `/global-elite/projects/${project.reference}/progress-reports`,
        member.token,
      ).expect(200);
      expect(hidden.body.data.total).toBe(0);
      await get(
        `/global-elite/projects/${project.reference}/progress-reports/${report.reference}`,
        member.token,
      ).expect(404);

      const published = await post(`/global-elite/admin/progress-reports/${report.reference}/publish`, admin)
        .send({})
        .expect(200);
      expect(published.body.data.status).toBe('PUBLISHED');
      expect(published.body.data.publishedAt).toBeTruthy();

      const visible = await get(
        `/global-elite/projects/${project.reference}/progress-reports`,
        member.token,
      ).expect(200);
      expect(visible.body.data.total).toBe(1);
      const one = await get(
        `/global-elite/projects/${project.reference}/progress-reports/${report.reference}`,
        member.token,
      ).expect(200);
      expect(one.body.data.milestones).toHaveLength(1);
      expect(one.body.data.createdBy).toBeUndefined();
    });

    it('keeps published reports immutable and preserves versions through corrections', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await openProject(admin);
      const member = await createMember();
      const report = await createReport(admin, project.reference);
      await post(`/global-elite/admin/progress-reports/${report.reference}/publish`, admin).send({}).expect(200);

      // Direct edits are refused once published.
      await patch(`/global-elite/admin/progress-reports/${report.reference}`, admin)
        .send({ progressDescription: 'Silent overwrite' })
        .expect(409);

      const correction = await post(
        `/global-elite/admin/progress-reports/${report.reference}/corrections`,
        admin,
      )
        .send({ progressDescription: 'Corrected: piling works reached 75%.' })
        .expect(201);
      expect(correction.body.data.version).toBe(2);
      expect(correction.body.data.supersedesReference).toBe(report.reference);
      await post(`/global-elite/admin/progress-reports/${correction.body.data.reference}/publish`, admin)
        .send({})
        .expect(200);

      const original = await get(`/global-elite/admin/progress-reports/${report.reference}`, admin).expect(200);
      expect(original.body.data.progressDescription).toBe('Piling works reached 70% completion.');
      expect(original.body.data.status).toBe('SUPERSEDED');

      // Members only see the current published version.
      const listed = await get(
        `/global-elite/projects/${project.reference}/progress-reports`,
        member.token,
      ).expect(200);
      expect(listed.body.data.total).toBe(1);
      expect(listed.body.data.items[0].reference).toBe(correction.body.data.reference);

      // Non-published reports cannot be corrected.
      const draft = await createReport(admin, project.reference, { title: 'Draft only' });
      await post(`/global-elite/admin/progress-reports/${draft.reference}/corrections`, admin)
        .send({})
        .expect(409);

      await post(`/global-elite/admin/progress-reports/${correction.body.data.reference}/withdraw`, admin)
        .send({ reason: 'Superseded by newer report' })
        .expect(200);
      const afterWithdraw = await get(
        `/global-elite/projects/${project.reference}/progress-reports`,
        member.token,
      ).expect(200);
      expect(afterWithdraw.body.data.total).toBe(0);

      const actions = auditEvents.map((event) => event.action);
      expect(actions).toContain('global_elite.progress_report.created');
      expect(actions).toContain('global_elite.progress_report.published');
      expect(actions).toContain('global_elite.progress_report.withdrawn');
    });

    it('never exposes reports of unpublished projects to members', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const draft = await createProject(admin);
      const report = await createReport(admin, draft.reference);
      await post(`/global-elite/admin/progress-reports/${report.reference}/publish`, admin).send({}).expect(200);
      const member = await createMember();
      await get(`/global-elite/projects/${draft.reference}/progress-reports`, member.token).expect(404);
      await get(
        `/global-elite/projects/${draft.reference}/progress-reports/${report.reference}`,
        member.token,
      ).expect(404);
    });
  });

  describe('isolation from Property/Land Network and Phase 5–8 systems', () => {
    it('never touches wallets, commissions or sponsor genealogy during a full Global Elite flow', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await openProject(admin);
      const member = await createMember();
      const application = await submitApplication(member, project.reference, 40_000);
      await approveApplication(admin, application.reference);
      const doc = await addDocument(admin, project.reference, {
        documentType: 'INVESTOR_INFORMATION',
        accessClassification: 'INVESTOR_ONLY',
      });
      await post(`/global-elite/admin/documents/${doc.reference}/publish`, admin).expect(200);
      const report = await post('/global-elite/admin/progress-reports', admin)
        .send({
          projectReference: project.reference,
          title: 'Isolation check',
          reportingDate: '2026-04-30T00:00:00.000Z',
          progressDescription: 'Structure completed.',
          projectStatusAtReport: 'IN_PROGRESS',
        })
        .expect(201);
      await post(`/global-elite/admin/progress-reports/${report.body.data.reference}/publish`, admin)
        .send({})
        .expect(200);

      expect(await walletModel.countDocuments({})).toBe(0);
      expect(await walletTransactionModel.countDocuments({})).toBe(0);
      expect(await commissionModel.countDocuments({})).toBe(0);
      expect(await sponsorLinkModel.countDocuments({})).toBe(0);

      // Global Elite references never collide with Phase 8 / network collections.
      expect(await projectModel.countDocuments({ reference: { $not: /^GEP/ } })).toBe(0);
      expect(await projectModel.countDocuments({ currency: { $exists: true } })).toBe(0);
      expect(await projectModel.countDocuments({ startDate: { $exists: true } })).toBe(0);
      expect(await applicationModel.countDocuments({ memberInternalId: { $exists: true } })).toBe(0);
      expect(await applicationModel.countDocuments({ walletTransactionReference: { $exists: true } })).toBe(0);

      // Member wallet endpoints remain unaffected.
      const wallet = await get('/wallets/me', member.token).expect(200);
      expect(wallet.body.data.availableMinor).toBe(0);
      expect(wallet.body.data.currency).toBe('USD');
      const transactions = await get('/wallets/me/transactions', member.token).expect(200);
      expect(transactions.body.data.total).toBe(0);
      const payouts = await get('/wallets/me/payouts', member.token).expect(200);
      expect(payouts.body.data.total).toBe(0);
      const entitlements = await get('/distributions/me/entitlements', member.token).expect(200);
      expect(entitlements.body.data.total).toBe(0);
      // The Global Elite application is invisible to Phase 8 accounting.
      await get(`/accounting/admin/projects/${project.reference}`, admin).expect(404);
    });

    it('does not expose Global Elite routes through Phase 8 or network controllers', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const project = await openProject(admin);
      // Phase 8 admin project lookup cannot resolve a Global Elite reference.
      await get(`/accounting/admin/projects/${project.reference}`, admin).expect(404);
      // Phase 8 distribution entitlements expose nothing for Global Elite.
      const member = await createMember();
      await get('/distributions/me/entitlements', member.token).expect(200);
      // Non-admin cannot reach the Global Elite admin surface at any path.
      await get('/global-elite/admin/applications', member.token).expect(403);
      await get('/global-elite/admin/progress-reports', member.token).expect(403);
    });
  });
});
