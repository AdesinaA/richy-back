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
import { PlacementMethod } from '../src/network/enums/placement-method.enum';
import { PlacementSide } from '../src/network/enums/placement-side.enum';
import { RelationshipStatus } from '../src/network/enums/relationship-status.enum';
import { BinaryPlacementService } from '../src/network/services/binary-placement.service';
import { SponsorGenealogyService } from '../src/network/services/sponsor-genealogy.service';
import { PaymentStatus } from '../src/payments/enums/payment-status.enum';
import { PaymentType } from '../src/payments/enums/payment-type.enum';
import { PAYMENT_PROVIDER } from '../src/payments/interfaces/payment-provider.interface';
import { PaymentVerificationService } from '../src/payments/payment-verification.service';
import { PaymentsService } from '../src/payments/payments.service';
import { FakePaymentProvider } from './support/fake-payment-provider';

jest.setTimeout(120_000);

const PASSWORD = 'Str0ng!Passw0rd#2026';
const API = '/api/v1';

interface PlacementRecord {
  memberRef: mongoose.Types.ObjectId;
  memberPublicId: string;
  parentRef: mongoose.Types.ObjectId;
  parentPublicId: string;
  side: PlacementSide;
  method: PlacementMethod;
  ancestors: mongoose.Types.ObjectId[];
  depth: number;
  status: RelationshipStatus;
}

interface SponsorLinkRecord {
  memberRef: mongoose.Types.ObjectId;
  memberPublicId: string;
  sponsorRef: mongoose.Types.ObjectId;
  sponsorPublicId: string;
  sponsorCode: string;
  ancestors: mongoose.Types.ObjectId[];
  depth: number;
  status: RelationshipStatus;
}

interface MemberRecord {
  _id: mongoose.Types.ObjectId;
  memberId: string;
  referralCode?: string;
  email: string;
  firstName: string;
  lastName: string;
  status: AccountStatus;
}

interface RegisteredMember {
  memberId: string;
  referralCode: string;
  email: string;
  paymentReference: string;
}

describe('Sponsor genealogy and binary placement (e2e)', () => {
  let app: INestApplication;
  let mongo: MongoMemoryReplSet;
  let memberModel: mongoose.Model<Record<string, unknown>>;
  let sessionModel: mongoose.Model<Record<string, unknown>>;
  let sponsorLinkModel: mongoose.Model<Record<string, unknown>>;
  let placementModel: mongoose.Model<Record<string, unknown>>;
  let paymentModel: mongoose.Model<Record<string, unknown>>;
  let eventModel: mongoose.Model<Record<string, unknown>>;
  const provider = new FakePaymentProvider();
  let emailCounter = 0;

  const http = (): ReturnType<typeof request> => request(app.getHttpServer());
  const nextEmail = (): string => {
    emailCounter += 1;
    return `network${emailCounter}@example.com`;
  };

  /**
   * Registers a member and settles the mandatory registration fee through
   * trusted (fake provider) verification, so the member is payment-eligible.
   * Network enrolment (sponsor link + placement) happens at that point.
   */
  const registerUnpaid = async (body: Record<string, unknown> = {}): Promise<RegisteredMember> => {
    const email = typeof body.email === 'string' ? body.email : nextEmail();
    const response = await http()
      .post(`${API}/auth/register`)
      .send({ firstName: 'Test', lastName: 'Member', email, password: PASSWORD, ...body })
      .expect(201);
    const member = response.body.data.member as { memberId: string; referralCode: string };
    return {
      memberId: member.memberId,
      referralCode: member.referralCode,
      email,
      paymentReference: response.body.data.payment.payment.reference as string,
    };
  };

  const settlePayment = async (member: RegisteredMember): Promise<void> => {
    const payments = app.get(PaymentsService);
    const verification = app.get(PaymentVerificationService);
    for (let attempt = 1; attempt <= 12; attempt += 1) {
      const payment = await payments.findByReference(member.paymentReference);
      if (payment.status === PaymentStatus.Succeeded) {
        return;
      }
      try {
        await verification.applyProviderSnapshot(
          payment,
          provider.successSnapshot({
            memberId: member.memberId,
            providerTransactionReference: payment.providerTransactionReference,
          }),
          'provider_verification',
        );
        return;
      } catch (error) {
        if (attempt === 12) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 10 + Math.floor(Math.random() * 30)));
      }
    }
  };

  const register = async (body: Record<string, unknown> = {}): Promise<RegisteredMember> => {
    const member = await registerUnpaid(body);
    await settlePayment(member);
    return member;
  };

  const login = async (email: string): Promise<string> => {
    const response = await http().post(`${API}/auth/login`).send({ email, password: PASSWORD }).expect(200);
    return response.body.data.tokens.accessToken as string;
  };

  const registerAndLogin = async (
    body: Record<string, unknown> = {},
  ): Promise<RegisteredMember & { accessToken: string }> => {
    const member = await register(body);
    return { ...member, accessToken: await login(member.email) };
  };

  const seedStaff = async (role: MemberRole): Promise<{ accessToken: string; memberId: string }> => {
    const passwordService = app.get(PasswordService);
    const email = `staff${role.toLowerCase()}${Date.now()}@example.com`;
    const created = await memberModel.create({
      memberId: `RK${Math.random().toString(36).slice(2, 12).toUpperCase()}`,
      referralCode: `RF${Math.random().toString(36).slice(2, 12).toUpperCase()}`,
      firstName: 'Staff',
      lastName: 'User',
      email,
      passwordHash: await passwordService.hash(PASSWORD),
      role,
      status: AccountStatus.Active,
      emailVerified: true,
      emailVerifiedAt: new Date(),
    });
    return { accessToken: await login(email), memberId: String(created.memberId) };
  };

  const memberDoc = async (memberId: string): Promise<MemberRecord> => {
    const doc = await memberModel.findOne({ memberId }).lean().exec();
    if (!doc) {
      throw new Error(`member ${memberId} not found`);
    }
    return doc as unknown as MemberRecord;
  };

  const activePlacements = async (): Promise<PlacementRecord[]> =>
    (await placementModel
      .find({ status: RelationshipStatus.Active })
      .lean()
      .exec()) as unknown as PlacementRecord[];

  const placementFor = async (memberId: string): Promise<PlacementRecord | null> => {
    const record = await placementModel
      .findOne({ memberPublicId: memberId, status: RelationshipStatus.Active })
      .lean()
      .exec();
    return (record as unknown as PlacementRecord) ?? null;
  };

  const activeSponsorLinkFor = async (memberId: string): Promise<SponsorLinkRecord | null> => {
    const record = await sponsorLinkModel
      .findOne({ memberPublicId: memberId, status: RelationshipStatus.Active })
      .lean()
      .exec();
    return (record as unknown as SponsorLinkRecord) ?? null;
  };

  const get = (path: string, token?: string): request.Test => {
    const call = http().get(`${API}${path}`);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    process.env.MONGODB_URI = mongo.getUri('richkris_network_test');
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

  // ---- Sponsor genealogy ---------------------------------------------------

  describe('Sponsor genealogy', () => {
    it('registers a root member with a referral code and no sponsor or placement', async () => {
      const root = await register();
      const token = await login(root.email);

      expect(root.referralCode).toMatch(/^RF[A-HJ-NP-Z2-9]{10}$/);
      const summary = await get('/network/me', token).expect(200);
      expect(summary.body.data).toMatchObject({
        memberId: root.memberId,
        referralCode: root.referralCode,
        generation: 0,
        sponsor: null,
        directReferrals: 0,
        totalDescendants: 0,
        binary: { placement: null, depth: 0, totalDescendants: 0 },
      });
      expect(summary.body.data.generations).toEqual([]);
      expect(await activeSponsorLinkFor(root.memberId)).toBeNull();
      expect(await placementFor(root.memberId)).toBeNull();
    });

    it('records a valid direct referral and its first-generation status', async () => {
      const root = await register();
      const child = await register({ sponsorCode: root.referralCode });

      const link = await activeSponsorLinkFor(child.memberId);
      const rootDoc = await memberDoc(root.memberId);
      expect(link).not.toBeNull();
      expect(link).toMatchObject({
        sponsorPublicId: root.memberId,
        sponsorCode: root.referralCode,
        depth: 1,
        status: RelationshipStatus.Active,
      });
      expect(link?.ancestors.map(String)).toEqual([String(rootDoc._id)]);

      const rootToken = await login(root.email);
      const referrals = await get('/network/me/referrals', rootToken).expect(200);
      expect(referrals.body.data).toMatchObject({ total: 1, page: 1 });
      expect(referrals.body.data.items[0]).toMatchObject({ memberId: child.memberId, generation: 1 });

      const childToken = await login(child.email);
      const sponsor = await get('/network/me/sponsor', childToken).expect(200);
      expect(sponsor.body.data.sponsor).toMatchObject({
        memberId: root.memberId,
        generation: 1,
        sponsorCode: root.referralCode,
      });
    });

    it('accepts the public member id as sponsor reference and honours the preferred side', async () => {
      const root = await register();
      const child = await register({ sponsorCode: root.memberId, preferredSide: PlacementSide.Right });

      const placement = await placementFor(child.memberId);
      expect(placement).toMatchObject({
        parentPublicId: root.memberId,
        side: PlacementSide.Right,
        method: PlacementMethod.Direct,
        depth: 1,
      });
    });

    it('calculates second and third generation referrals', async () => {
      const a = await register();
      const b = await register({ sponsorCode: a.referralCode });
      const c = await register({ sponsorCode: b.referralCode });
      const d = await register({ sponsorCode: c.referralCode });
      const [aDoc, bDoc, cDoc] = await Promise.all([memberDoc(a.memberId), memberDoc(b.memberId), memberDoc(c.memberId)]);

      const cLink = await activeSponsorLinkFor(c.memberId);
      expect(cLink?.depth).toBe(2);
      expect(cLink?.ancestors.map(String)).toEqual([String(aDoc._id), String(bDoc._id)]);

      const dLink = await activeSponsorLinkFor(d.memberId);
      expect(dLink?.depth).toBe(3);
      expect(dLink?.ancestors.map(String)).toEqual([String(aDoc._id), String(bDoc._id), String(cDoc._id)]);

      const aToken = await login(a.email);
      const genealogy = await get('/network/me/genealogy', aToken).expect(200);
      expect(genealogy.body.data).toMatchObject({ generation: 0, directReferrals: 1, totalDescendants: 3 });
      expect(genealogy.body.data.generations).toEqual([
        { generation: 1, count: 1 },
        { generation: 2, count: 1 },
        { generation: 3, count: 1 },
      ]);
      expect(genealogy.body.data.descendants.total).toBe(3);
      expect(genealogy.body.data.descendants.items.map((item: { generation: number }) => item.generation).sort()).toEqual([
        1, 2, 3,
      ]);

      const dToken = await login(d.email);
      const dGenealogy = await get('/network/me/genealogy', dToken).expect(200);
      expect(dGenealogy.body.data.ancestors.map((ancestor: { memberId: string }) => ancestor.memberId)).toEqual([
        a.memberId,
        b.memberId,
        c.memberId,
      ]);
    });

    it('rejects invalid sponsor codes without creating a member', async () => {
      const unknown = await http()
        .post(`${API}/auth/register`)
        .send({ firstName: 'Test', lastName: 'Member', email: nextEmail(), password: PASSWORD, sponsorCode: 'RFZZZZZZZZZZ' })
        .expect(400);
      expect(unknown.body.error.code).toBe('INVALID_SPONSOR_CODE');
      expect(await memberModel.countDocuments({})).toBe(0);

      const malformed = await http()
        .post(`${API}/auth/register`)
        .send({ firstName: 'Test', lastName: 'Member', email: nextEmail(), password: PASSWORD, sponsorCode: 'bad!' })
        .expect(400);
      expect(malformed.body.error.code).toBe('VALIDATION_ERROR');
      expect(await memberModel.countDocuments({})).toBe(0);
    });

    it('refuses suspended sponsors and members without a referral code', async () => {
      const root = await register();
      await memberModel.updateOne({ memberId: root.memberId }, { $set: { status: AccountStatus.Suspended } }).exec();

      const rejected = await http()
        .post(`${API}/auth/register`)
        .send({ firstName: 'Test', lastName: 'Member', email: nextEmail(), password: PASSWORD, sponsorCode: root.referralCode })
        .expect(400);
      expect(rejected.body.error.code).toBe('INVALID_SPONSOR_CODE');
    });

  it('refuses unpaid and pending-payment sponsors and enrols nothing before payment', async () => {
    const unpaid = await registerUnpaid();
    expect(await activeSponsorLinkFor(unpaid.memberId)).toBeNull();
    expect(await placementFor(unpaid.memberId)).toBeNull();

    const lookup = await get(`/network/referrals/${unpaid.referralCode}`).expect(400);
    expect(lookup.body.error.code).toBe('INVALID_SPONSOR_CODE');

    const rejected = await http()
      .post(`${API}/auth/register`)
      .send({ firstName: 'Test', lastName: 'Member', email: nextEmail(), password: PASSWORD, sponsorCode: unpaid.referralCode })
      .expect(400);
    expect(rejected.body.error.code).toBe('INVALID_SPONSOR_CODE');

    // Once the registration fee is verified the same member becomes eligible.
    await settlePayment(unpaid);
    const valid = await get(`/network/referrals/${unpaid.referralCode}`).expect(200);
    expect(valid.body.data.valid).toBe(true);
  });

    it('prevents self-referral at the service layer', async () => {
      const root = await register();
      const doc = await memberDoc(root.memberId);
      const sponsors = app.get(SponsorGenealogyService);

      await expect(
        sponsors.assignSponsor({ member: doc, sponsor: doc } as unknown as Parameters<SponsorGenealogyService['assignSponsor']>[0]),
      ).rejects.toMatchObject({ code: 'SELF_SPONSORSHIP_FORBIDDEN' });
    });

    it('prevents circular sponsor ancestry', async () => {
      const a = await register();
      const b = await register({ sponsorCode: a.referralCode });
      const [aDoc, bDoc] = await Promise.all([memberDoc(a.memberId), memberDoc(b.memberId)]);
      const sponsors = app.get(SponsorGenealogyService);

      await expect(
        sponsors.assignSponsor({ member: aDoc, sponsor: bDoc } as unknown as Parameters<SponsorGenealogyService['assignSponsor']>[0]),
      ).rejects.toMatchObject({ code: 'SPONSOR_CYCLE_DETECTED' });
    });

    it('keeps the sponsor immutable after registration', async () => {
      const a = await register();
      const b = await register({ sponsorCode: a.referralCode });
      const c = await register();
      const [bDoc, cDoc] = await Promise.all([memberDoc(b.memberId), memberDoc(c.memberId)]);
      const sponsors = app.get(SponsorGenealogyService);

      await expect(
        sponsors.assignSponsor({ member: bDoc, sponsor: cDoc } as unknown as Parameters<SponsorGenealogyService['assignSponsor']>[0]),
      ).rejects.toMatchObject({ code: 'SPONSOR_ALREADY_ASSIGNED' });

      const token = await login(b.email);
      const attempt = await http()
        .patch(`${API}/members/me`)
        .set('Authorization', `Bearer ${token}`)
        .send({ sponsorCode: c.referralCode })
        .expect(400);
      expect(attempt.body.error.code).toBe('VALIDATION_ERROR');

      const link = await activeSponsorLinkFor(b.memberId);
      expect(link?.sponsorPublicId).toBe(a.memberId);
    });

    it('validates referral codes through the public lookup without leaking contact details', async () => {
      const root = await register();

      const valid = await get(`/network/referrals/${root.referralCode}`).expect(200);
      expect(valid.body.data).toEqual({
        valid: true,
        sponsor: { memberId: root.memberId, displayName: 'Test M.' },
      });
      expect(JSON.stringify(valid.body)).not.toContain(root.email);

      const invalid = await get('/network/referrals/RFZZZZZZZZZZ').expect(400);
      expect(invalid.body.error.code).toBe('INVALID_SPONSOR_CODE');
    });
  });

  // ---- Binary placement ----------------------------------------------------

  describe('Binary placement', () => {
    it('fills LEFT then RIGHT directly under the sponsor', async () => {
      const a = await register();
      const b = await register({ sponsorCode: a.referralCode, preferredSide: PlacementSide.Left });
      const c = await register({ sponsorCode: a.referralCode, preferredSide: PlacementSide.Right });

      expect(await placementFor(b.memberId)).toMatchObject({
        parentPublicId: a.memberId,
        side: PlacementSide.Left,
        method: PlacementMethod.Direct,
        depth: 1,
      });
      expect(await placementFor(c.memberId)).toMatchObject({
        parentPublicId: a.memberId,
        side: PlacementSide.Right,
        method: PlacementMethod.Direct,
        depth: 1,
      });
    });

    it('spills over breadth-first, LEFT before RIGHT, and keeps placement independent of sponsor', async () => {
      const a = await register();
      const b = await register({ sponsorCode: a.referralCode, preferredSide: PlacementSide.Left });
      await register({ sponsorCode: a.referralCode, preferredSide: PlacementSide.Right });
      const d = await register({ sponsorCode: a.referralCode, preferredSide: PlacementSide.Left });
      const e = await register({ sponsorCode: a.referralCode, preferredSide: PlacementSide.Left });
      const f = await register({ sponsorCode: a.referralCode, preferredSide: PlacementSide.Left });

      expect(await placementFor(d.memberId)).toMatchObject({
        parentPublicId: b.memberId,
        side: PlacementSide.Left,
        method: PlacementMethod.Spillover,
        depth: 2,
      });
      expect(await placementFor(e.memberId)).toMatchObject({
        parentPublicId: b.memberId,
        side: PlacementSide.Right,
        method: PlacementMethod.Spillover,
        depth: 2,
      });
      expect(await placementFor(f.memberId)).toMatchObject({
        parentPublicId: d.memberId,
        side: PlacementSide.Left,
        method: PlacementMethod.Spillover,
        depth: 3,
      });

      // Spillover never rewrites sponsor genealogy.
      expect((await activeSponsorLinkFor(f.memberId))?.sponsorPublicId).toBe(a.memberId);
      expect((await placementFor(f.memberId))?.parentPublicId).toBe(d.memberId);
    });

    it('prevents duplicate placement of the same member', async () => {
      const a = await register();
      const b = await register({ sponsorCode: a.referralCode });
      const bDoc = await memberDoc(b.memberId);

      await expect(
        placementModel.create({
          memberRef: bDoc._id,
          memberPublicId: b.memberId,
          parentRef: new mongoose.Types.ObjectId(),
          parentPublicId: 'RKDUPLICATE1',
          side: PlacementSide.Right,
          method: PlacementMethod.Direct,
          ancestors: [],
          depth: 1,
          placedAt: new Date(),
          status: RelationshipStatus.Active,
        }),
      ).rejects.toMatchObject({ code: 11000 });
    });

    it('prevents a parent from having two active children on the same side', async () => {
      const a = await register();
      await register({ sponsorCode: a.referralCode, preferredSide: PlacementSide.Left });
      const aDoc = await memberDoc(a.memberId);

      await expect(
        placementModel.create({
          memberRef: new mongoose.Types.ObjectId(),
          memberPublicId: 'RKINTRUDER01',
          parentRef: aDoc._id,
          parentPublicId: a.memberId,
          side: PlacementSide.Left,
          method: PlacementMethod.Direct,
          ancestors: [aDoc._id],
          depth: 1,
          placedAt: new Date(),
          status: RelationshipStatus.Active,
        }),
      ).rejects.toMatchObject({ code: 11000 });
    });

    it('prevents self-placement', async () => {
      const a = await register();
      const aDoc = await memberDoc(a.memberId);
      const placements = app.get(BinaryPlacementService);

      await expect(
        placements.placeMember({
          member: aDoc,
          sponsor: aDoc,
          preferredSide: PlacementSide.Left,
        } as unknown as Parameters<BinaryPlacementService['placeMember']>[0]),
      ).rejects.toMatchObject({ code: 'SELF_PLACEMENT_FORBIDDEN' });
    });

    it('prevents binary placement cycles', async () => {
      const a = await register();
      const b = await register({ sponsorCode: a.referralCode });
      const [aDoc, bDoc] = await Promise.all([memberDoc(a.memberId), memberDoc(b.memberId)]);
      const placements = app.get(BinaryPlacementService);

      await expect(
        placements.placeMember({
          member: aDoc,
          sponsor: bDoc,
          preferredSide: PlacementSide.Left,
        } as unknown as Parameters<BinaryPlacementService['placeMember']>[0]),
      ).rejects.toMatchObject({ code: 'BINARY_PLACEMENT_CYCLE' });
    });

    it('bounds binary tree traversal and rejects excessive depth', async () => {
      const a = await register();
      const b = await register({ sponsorCode: a.referralCode, preferredSide: PlacementSide.Left });
      await register({ sponsorCode: a.referralCode, preferredSide: PlacementSide.Right });
      await register({ sponsorCode: a.referralCode, preferredSide: PlacementSide.Left });
      const token = await login(a.email);

      const shallow = await get('/network/me/binary?depth=1', token).expect(200);
      expect(shallow.body.data.subtree.nodes).toHaveLength(2);
      expect(shallow.body.data.subtree.truncated).toBe(true);
      expect(shallow.body.data.left).toMatchObject({ size: 2, child: { memberId: b.memberId, side: PlacementSide.Left } });

      const deeper = await get('/network/me/binary?depth=2', token).expect(200);
      expect(deeper.body.data.subtree.nodes).toHaveLength(3);
      expect(deeper.body.data.subtree.truncated).toBe(false);

      const excessive = await get('/network/me/binary?depth=50', token).expect(400);
      expect(excessive.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('never accepts a client-submitted placement parent', async () => {
      const a = await register();
      const rejected = await http()
        .post(`${API}/auth/register`)
        .send({
          firstName: 'Test',
          lastName: 'Member',
          email: nextEmail(),
          password: PASSWORD,
          sponsorCode: a.referralCode,
          placementParent: a.memberId,
        })
        .expect(400);
      expect(rejected.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  // ---- Concurrency ---------------------------------------------------------

  describe('Concurrency', () => {
    it('resolves two registrations competing for the same open position without duplicate slots', async () => {
      const a = await register();
      const competitors = await Promise.all([
        register({ sponsorCode: a.referralCode, preferredSide: PlacementSide.Left }),
        register({ sponsorCode: a.referralCode, preferredSide: PlacementSide.Left }),
      ]);

      const placements = await activePlacements();
      expect(placements).toHaveLength(2);
      expect(new Set(placements.map((placement) => `${String(placement.parentRef)}:${placement.side}`)).size).toBe(2);

      const direct = placements.filter((placement) => placement.parentPublicId === a.memberId);
      expect(direct).toHaveLength(1);
      expect(direct[0]).toMatchObject({ side: PlacementSide.Left, method: PlacementMethod.Direct });

      const spilled = placements.find((placement) => placement.parentPublicId !== a.memberId);
      expect(spilled).toBeDefined();
      expect(spilled?.parentPublicId).toBe(direct[0].memberPublicId);
      expect(spilled?.method).toBe(PlacementMethod.Spillover);
      expect(placements.map((placement) => placement.memberPublicId).sort()).toEqual(
        competitors.map((competitor) => competitor.memberId).sort(),
      );
    });

    it('keeps concurrent enrolments consistent: one placement each, no duplicate sides', async () => {
      const a = await register();
      const members = await Promise.all(
        Array.from({ length: 6 }, (_unused, index) =>
          register({
            sponsorCode: a.referralCode,
            preferredSide: index % 2 === 0 ? PlacementSide.Left : PlacementSide.Right,
          }),
        ),
      );

      const placements = await activePlacements();
      const aDoc = await memberDoc(a.memberId);
      expect(placements).toHaveLength(6);
      expect(new Set(placements.map((placement) => placement.memberPublicId)).size).toBe(6);
      expect(new Set(placements.map((placement) => `${String(placement.parentRef)}:${placement.side}`)).size).toBe(6);
      expect(placements.map((placement) => placement.memberPublicId).sort()).toEqual(
        members.map((member) => member.memberId).sort(),
      );

      for (const placement of placements) {
        const ancestors = placement.ancestors.map(String);
        expect(ancestors).toContain(String(aDoc._id));
        expect(placement.depth).toBe(ancestors.length);
        expect(ancestors[ancestors.length - 1]).toBe(String(placement.parentRef));
      }
    });

    it('generates unique referral codes and member ids under concurrent enrolment', async () => {
      const members = await Promise.all(Array.from({ length: 8 }, () => register()));

      expect(new Set(members.map((member) => member.referralCode)).size).toBe(8);
      expect(new Set(members.map((member) => member.memberId)).size).toBe(8);
      for (const member of members) {
        expect(member.referralCode).toMatch(/^RF[A-HJ-NP-Z2-9]{10}$/);
        expect(member.memberId).toMatch(/^RK[A-HJ-NP-Z2-9]{10}$/);
      }
    });
  });

  // ---- Authorization and integrity -----------------------------------------

  describe('Authorization and integrity', () => {
    it('rejects unauthenticated access to network endpoints', async () => {
      await get('/network/me').expect(401);
      await get('/network/me/sponsor').expect(401);
      await get('/network/me/referrals').expect(401);
      await get('/network/me/binary').expect(401);
      await get('/network/me/genealogy').expect(401);
      await get('/network/admin/members?memberId=RKTEST000001').expect(401);
      await get('/network/admin/integrity').expect(401);
    });

    it('scopes member endpoints to the authenticated member and hides internal ids', async () => {
      const a = await register();
      const b = await register({ sponsorCode: a.referralCode });
      const aToken = await login(a.email);
      const bToken = await login(b.email);

      const bSummary = await get('/network/me', bToken).expect(200);
      expect(bSummary.body.data.memberId).toBe(b.memberId);
      expect(bSummary.body.data.sponsor.memberId).toBe(a.memberId);
      expect(JSON.stringify(bSummary.body)).not.toMatch(/[a-f0-9]{24}/);

      const bReferrals = await get('/network/me/referrals', bToken).expect(200);
      expect(bReferrals.body.data.items).toEqual([]);

      const aReferrals = await get('/network/me/referrals', aToken).expect(200);
      expect(aReferrals.body.data.items.map((item: { memberId: string }) => item.memberId)).toEqual([b.memberId]);
    });

    it('forbids ordinary members from administrative inspection endpoints', async () => {
      const member = await registerAndLogin();

      await get(`/network/admin/members?memberId=${member.memberId}`, member.accessToken).expect(403);
      await get(`/network/admin/members/${member.memberId}/genealogy`, member.accessToken).expect(403);
      await get(`/network/admin/members/${member.memberId}/binary`, member.accessToken).expect(403);
      await get(`/network/admin/members/${member.memberId}/history`, member.accessToken).expect(403);
      await get('/network/admin/integrity', member.accessToken).expect(403);
    });

    it('lets administrative roles inspect genealogy, placement and relationship history', async () => {
      const a = await register();
      const b = await register({ sponsorCode: a.referralCode });
      const support = await seedStaff(MemberRole.Support);

      const search = await get(`/network/admin/members?referralCode=${b.referralCode}`, support.accessToken).expect(200);
      expect(search.body.data.items[0]).toMatchObject({
        memberId: b.memberId,
        generation: 1,
        sponsor: { memberId: a.memberId },
      });

      const missingFilter = await get('/network/admin/members', support.accessToken).expect(400);
      expect(missingFilter.body.error.code).toBe('VALIDATION_ERROR');

      const genealogy = await get(`/network/admin/members/${b.memberId}/genealogy`, support.accessToken).expect(200);
      expect(genealogy.body.data.ancestors.map((ancestor: { memberId: string }) => ancestor.memberId)).toEqual([
        a.memberId,
      ]);

      const binary = await get(`/network/admin/members/${a.memberId}/binary`, support.accessToken).expect(200);
      expect(binary.body.data.subtree.maxDepth).toBe(3);

      const history = await get(`/network/admin/members/${b.memberId}/history`, support.accessToken).expect(200);
      expect(history.body.data.sponsorLinks).toHaveLength(1);
      expect(history.body.data.placements).toHaveLength(1);
      expect(history.body.data.sponsorLinks[0]).toMatchObject({
        status: RelationshipStatus.Active,
        sponsorMemberId: a.memberId,
      });

      const notFound = await get('/network/admin/members/RKUNKNOWN001/genealogy', support.accessToken).expect(404);
      expect(notFound.body.error.code).toBe('MEMBER_NOT_FOUND');
    });

    it('reports a clean integrity audit and detects injected invalid relationships', async () => {
      const a = await register();
      await register({ sponsorCode: a.referralCode });
      const root = await register();
      const admin = await seedStaff(MemberRole.Admin);

      const clean = await get('/network/admin/integrity', admin.accessToken).expect(200);
      expect(clean.body.data.findingCount).toBe(0);

      const rootDoc = await memberDoc(root.memberId);
      await sponsorLinkModel.create({
        memberRef: rootDoc._id,
        memberPublicId: root.memberId,
        sponsorRef: rootDoc._id,
        sponsorPublicId: root.memberId,
        sponsorCode: root.referralCode,
        ancestors: [rootDoc._id],
        depth: 1,
        status: RelationshipStatus.Active,
      });

      const report = await get('/network/admin/integrity', admin.accessToken).expect(200);
      const types = report.body.data.findings.map((finding: { type: string }) => finding.type);
      expect(types).toEqual(expect.arrayContaining(['SPONSOR_SELF_REFERENCE', 'SPONSOR_CYCLE']));
      expect(report.body.data.findingCount).toBeGreaterThanOrEqual(2);
    });
  });
});