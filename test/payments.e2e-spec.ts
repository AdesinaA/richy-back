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
import { MembershipPaymentStatus } from '../src/payments/enums/membership-payment-status.enum';
import { PaymentStatus } from '../src/payments/enums/payment-status.enum';
import { PaymentType } from '../src/payments/enums/payment-type.enum';
import { PAYMENT_PROVIDER } from '../src/payments/interfaces/payment-provider.interface';
import { PaymentVerificationService } from '../src/payments/payment-verification.service';
import { PaymentEventOutcome } from '../src/payments/schemas/payment-event.schema';
import { FakePaymentProvider } from './support/fake-payment-provider';

jest.setTimeout(60_000);

const PASSWORD = 'Str0ng!Passw0rd#2026';
const API = '/api/v1';

interface Registered {
  memberId: string;
  referralCode: string;
  email: string;
  reference: string;
  amountMinor: number;
  currency: string;
}

/**
 * Phase 4 — provider-independent payments. A test-only fake provider adapter is
 * injected through the `PAYMENT_PROVIDER` token so trusted provider evidence
 * can be simulated without any live gateway.
 */
describe('Payments and membership eligibility (e2e)', () => {
  let app: INestApplication;
  let mongo: MongoMemoryReplSet;
  let memberModel: mongoose.Model<Record<string, unknown>>;
  let sessionModel: mongoose.Model<Record<string, unknown>>;
  let paymentModel: mongoose.Model<Record<string, unknown>>;
  let eventModel: mongoose.Model<Record<string, unknown>>;
  let sponsorLinkModel: mongoose.Model<Record<string, unknown>>;
  let placementModel: mongoose.Model<Record<string, unknown>>;
  const provider = new FakePaymentProvider();
  let emailCounter = 0;

  const http = (): ReturnType<typeof request> => request(app.getHttpServer());
  const nextEmail = (prefix = 'payer'): string => {
    emailCounter += 1;
    return `${prefix}${emailCounter}@example.com`;
  };

  const register = async (body: Record<string, unknown> = {}): Promise<Registered> => {
    const email = typeof body.email === 'string' ? body.email : nextEmail();
    const response = await http()
      .post(`${API}/auth/register`)
      .send({ firstName: 'Test', lastName: 'Member', email, password: PASSWORD, ...body })
      .expect(201);
    const member = response.body.data.member as { memberId: string; referralCode: string };
    const payment = response.body.data.payment as {
      payment: { reference: string; amountMinor: number; currency: string };
    };
    return {
      memberId: member.memberId,
      referralCode: member.referralCode,
      email,
      reference: payment.payment.reference,
      amountMinor: payment.payment.amountMinor,
      currency: payment.payment.currency,
    };
  };

  const login = async (email: string): Promise<string> => {
    const response = await http().post(`${API}/auth/login`).send({ email, password: PASSWORD }).expect(200);
    return response.body.data.tokens.accessToken as string;
  };

  const get = (path: string, token?: string): request.Test => {
    const call = http().get(`${API}${path}`);
    return token ? call.set('Authorization', `Bearer ${token}`) : call;
  };

  /** Pays a member's registration fee through trusted verification evidence. */
  const pay = async (member: Registered): Promise<void> => {
    const token = await login(member.email);
    const stored = await paymentModel.findOne({ reference: member.reference }).lean().exec();
    provider.verification = provider.successSnapshot({
      memberId: member.memberId,
      providerTransactionReference: String(stored?.providerTransactionReference ?? ''),
    });
    await http()
      .post(`${API}/payments/me/${member.reference}/verify`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  };

  const seedStaff = async (role: MemberRole): Promise<{ accessToken: string; memberId: string }> => {
    const passwordService = app.get(PasswordService);
    const email = `staff${role.toLowerCase()}${Date.now()}${Math.floor(Math.random() * 1000)}@example.com`;
    const created = await memberModel.create({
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
    return { accessToken: await login(email), memberId: String(created.memberId) };
  };

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    process.env.MONGODB_URI = mongo.getUri('richkris_payments_test');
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
    await Promise.all([
      memberModel.syncIndexes(),
      sessionModel.syncIndexes(),
      paymentModel.syncIndexes(),
      eventModel.syncIndexes(),
      sponsorLinkModel.syncIndexes(),
      placementModel.syncIndexes(),
    ]);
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
    ]);
  });

  afterAll(async () => {
    await app.close();
    await mongoose.disconnect();
    await mongo.stop();
  });

  // ---- Registration workflow and initiation --------------------------------

  describe('Registration workflow and payment initiation', () => {
    it('creates an unpaid member with a server-priced USD 30 registration payment', async () => {
      const response = await http()
        .post(`${API}/auth/register`)
        .send({ firstName: 'Ada', lastName: 'Lovelace', email: nextEmail(), password: PASSWORD })
        .expect(201);

      const data = response.body.data;
      expect(data.member).toMatchObject({
        status: AccountStatus.PendingVerification,
        emailVerified: false,
      });
      expect(data.payment).toMatchObject({
        providerConfigured: true,
        checkoutUrl: expect.stringContaining('https://fake-payments.test/checkout/'),
        payment: {
          amountMinor: 3000,
          currency: 'USD',
          paymentType: PaymentType.MembershipRegistration,
          status: PaymentStatus.Pending,
        },
      });
      expect(data.payment.payment.reference).toMatch(/^RP[A-HJ-NP-Z2-9]{24}$/);

      const member = await memberModel.findOne({ memberId: data.member.memberId }).lean().exec();
      expect(member?.membershipPaymentStatus).toBe(MembershipPaymentStatus.PaymentPending);
      // No sponsor link or placement exists before payment is verified.
      expect(await sponsorLinkModel.countDocuments({})).toBe(0);
      expect(await placementModel.countDocuments({})).toBe(0);
    });

    it('ignores any client-submitted amount or currency', async () => {
      const response = await http()
        .post(`${API}/auth/register`)
        .send({
          firstName: 'Ada',
          lastName: 'Lovelace',
          email: nextEmail(),
          password: PASSWORD,
          amountMinor: 1,
          currency: 'NGN',
        })
        .expect(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');

      const member = await register();
      expect(member.amountMinor).toBe(3000);
      expect(member.currency).toBe('USD');
    });

    it('reuses an open registration payment instead of creating duplicates', async () => {
      const member = await register();
      const token = await login(member.email);

      const again = await http()
        .post(`${API}/payments/me/registration-fee`)
        .set('Authorization', `Bearer ${token}`)
        .send({})
        .expect(201);
      expect(again.body.data.payment.reference).toBe(member.reference);
      expect(await paymentModel.countDocuments({})).toBe(1);
    });

    it('rejects a repeated idempotency key with a different open payment and returns the same one', async () => {
      const member = await register();
      const token = await login(member.email);
      const first = await http()
        .post(`${API}/payments/me/registration-fee`)
        .set('Authorization', `Bearer ${token}`)
        .send({ idempotencyKey: 'idem-key-0001' })
        .expect(201);
      const second = await http()
        .post(`${API}/payments/me/registration-fee`)
        .set('Authorization', `Bearer ${token}`)
        .send({ idempotencyKey: 'idem-key-0001' })
        .expect(201);
      expect(second.body.data.payment.reference).toBe(first.body.data.payment.reference);
      expect(await paymentModel.countDocuments({})).toBe(1);
    });

    it('rejects a duplicate registration email with 409 EMAIL_IN_USE', async () => {
      const member = await register();
      const duplicate = await http()
        .post(`${API}/auth/register`)
        .send({ firstName: 'Ada', lastName: 'Lovelace', email: member.email.toUpperCase(), password: PASSWORD })
        .expect(409);
      expect(duplicate.body.error.code).toBe('EMAIL_IN_USE');
    });
  });

  // ---- Verification --------------------------------------------------------

  describe('Payment verification', () => {
    it('applies a valid trusted success and activates the paid membership', async () => {
      const member = await register();
      expect(await sponsorLinkModel.countDocuments({})).toBe(0);
      expect(await placementModel.countDocuments({})).toBe(0);
      await pay(member);

      const stored = await paymentModel.findOne({ reference: member.reference }).lean().exec();
      expect(stored).toMatchObject({ status: PaymentStatus.Succeeded, amountMinor: 3000, currency: 'USD' });
      expect(stored?.confirmedAt).toBeInstanceOf(Date);

      const doc = await memberModel.findOne({ memberId: member.memberId }).lean().exec();
      expect(doc?.membershipPaymentStatus).toBe(MembershipPaymentStatus.Paid);
      expect(doc?.status).toBe(AccountStatus.PendingVerification);
      // Paid + PENDING_VERIFICATION is eligible to sponsor; email verification is independent.
      const lookup = await get(`/network/referrals/${member.referralCode}`).expect(200);
      expect(lookup.body.data.valid).toBe(true);
    });

    it('rejects a wrong amount, currency, member or payment type', async () => {
      const member = await register();
      const token = await login(member.email);
      const stored = await paymentModel.findOne({ reference: member.reference }).lean().exec();
      const tx = String(stored?.providerTransactionReference ?? '');

      const mismatches: Array<{ label: string; snapshot: ReturnType<FakePaymentProvider['successSnapshot']> }> = [
        {
          label: 'amount',
          snapshot: provider.successSnapshot({ memberId: member.memberId, providerTransactionReference: tx, amountMinor: 100 }),
        },
        {
          label: 'currency',
          snapshot: provider.successSnapshot({ memberId: member.memberId, providerTransactionReference: tx, currency: 'NGN' }),
        },
        {
          label: 'member',
          snapshot: provider.successSnapshot({ memberId: 'RKOTHERMEMBER', providerTransactionReference: tx }),
        },
        {
          label: 'type',
          snapshot: provider.successSnapshot({
            memberId: member.memberId,
            providerTransactionReference: tx,
            paymentType: PaymentType.MembershipRegistration,
            status: PaymentStatus.Succeeded,
          }),
        },
      ];
      // The payment-type mismatch uses a different type than the local record.
      (mismatches[3].snapshot as { paymentType: unknown }).paymentType = 'INVESTMENT_DEPOSIT';

      for (const mismatch of mismatches) {
        provider.verification = mismatch.snapshot;
        const response = await http()
          .post(`${API}/payments/me/${member.reference}/verify`)
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
        expect(response.body.data.status).toBe(PaymentStatus.Pending);
      }

      const storedAfter = await paymentModel.findOne({ reference: member.reference }).lean().exec();
      expect(storedAfter?.status).toBe(PaymentStatus.Pending);
      const doc = await memberModel.findOne({ memberId: member.memberId }).lean().exec();
      expect(doc?.membershipPaymentStatus).toBe(MembershipPaymentStatus.PaymentPending);
    });

    it('rejects an invalid provider response and an unknown provider reference', async () => {
      const member = await register();
      const token = await login(member.email);
      const stored = await paymentModel.findOne({ reference: member.reference }).lean().exec();
      const tx = String(stored?.providerTransactionReference ?? '');

      provider.verification = provider.successSnapshot({
        memberId: member.memberId,
        providerTransactionReference: 'SOME-OTHER-TRANSACTION',
      });
      const wrongReference = await http()
        .post(`${API}/payments/me/${member.reference}/verify`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(wrongReference.body.data.status).toBe(PaymentStatus.Pending);

      provider.verification = provider.successSnapshot({
        memberId: member.memberId,
        providerTransactionReference: tx,
        status: PaymentStatus.Failed,
      });
      const failed = await http()
        .post(`${API}/payments/me/${member.reference}/verify`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(failed.body.data.status).toBe(PaymentStatus.Failed);
    });

    it('treats duplicate confirmation as idempotent', async () => {
      const member = await register();
      const token = await login(member.email);
      const stored = await paymentModel.findOne({ reference: member.reference }).lean().exec();
      const tx = String(stored?.providerTransactionReference ?? '');

      provider.verification = provider.successSnapshot({ memberId: member.memberId, providerTransactionReference: tx });
      await http().post(`${API}/payments/me/${member.reference}/verify`).set('Authorization', `Bearer ${token}`).expect(200);
      await http().post(`${API}/payments/me/${member.reference}/verify`).set('Authorization', `Bearer ${token}`).expect(200);

      const payments = await paymentModel.find({ memberRef: stored?.memberRef }).lean().exec();
      expect(payments).toHaveLength(1);
      expect(payments[0]?.status).toBe(PaymentStatus.Succeeded);
    });

    it('maps a provider outage to 502 and leaves the payment pending', async () => {
      const member = await register();
      const token = await login(member.email);
      // The webhook route is disabled while no live provider is configured
      // (verified in the unconfigured-provider suite).
      provider.verification = null;
      provider.verificationFails = true;
      const outage = await http()
        .post(`${API}/payments/me/${member.reference}/verify`)
        .set('Authorization', `Bearer ${token}`)
        .expect(502);
      expect(outage.body.error.code).toBe('PAYMENT_PROVIDER_UNAVAILABLE');
      expect((await paymentModel.findOne({ reference: member.reference }).lean().exec())?.status).toBe(
        PaymentStatus.Pending,
      );
    });
  });

  // ---- Membership eligibility ----------------------------------------------

  describe('Membership eligibility', () => {
    it('prevents an unpaid member from sponsoring or receiving a valid referral lookup', async () => {
      const unpaid = await register();
      expect(unpaid.referralCode).toMatch(/^RF[A-HJ-NP-Z2-9]{10}$/);

      const lookup = await get(`/network/referrals/${unpaid.referralCode}`).expect(400);
      expect(lookup.body.error.code).toBe('INVALID_SPONSOR_CODE');

      const attempt = await http()
        .post(`${API}/auth/register`)
        .send({
          firstName: 'Test',
          lastName: 'Member',
          email: nextEmail(),
          password: PASSWORD,
          sponsorCode: unpaid.referralCode,
        })
        .expect(400);
      expect(attempt.body.error.code).toBe('INVALID_SPONSOR_CODE');
      expect(await memberModel.countDocuments({})).toBe(1);
    });

    it('prevents a member with a pending payment from sponsoring', async () => {
      const pending = await register();
      const lookup = await get(`/network/referrals/${pending.referralCode}`).expect(400);
      expect(lookup.body.error.code).toBe('INVALID_SPONSOR_CODE');
    });

    it('allows a paid PENDING_VERIFICATION member and a paid ACTIVE member to sponsor', async () => {
      const sponsor = await register();
      await pay(sponsor);
      expect((await memberModel.findOne({ memberId: sponsor.memberId }).lean().exec())?.status).toBe(
        AccountStatus.PendingVerification,
      );

      const pendingLookup = await get(`/network/referrals/${sponsor.referralCode}`).expect(200);
      expect(pendingLookup.body.data).toMatchObject({ valid: true, sponsor: { memberId: sponsor.memberId } });

      await memberModel
        .updateOne({ memberId: sponsor.memberId }, { $set: { status: AccountStatus.Active } })
        .exec();
      const activeLookup = await get(`/network/referrals/${sponsor.referralCode}`).expect(200);
      expect(activeLookup.body.data.valid).toBe(true);
    });

    it('forbids a suspended or deactivated paid member from sponsoring', async () => {
      for (const status of [AccountStatus.Suspended, AccountStatus.Deactivated]) {
        const sponsor = await register();
        await pay(sponsor);
        await memberModel.updateOne({ memberId: sponsor.memberId }, { $set: { status } }).exec();

        const lookup = await get(`/network/referrals/${sponsor.referralCode}`).expect(400);
        expect(lookup.body.error.code).toBe('INVALID_SPONSOR_CODE');
      }
    });

    it('revokes eligibility after a refund or dispute and restores it on a successful re-payment', async () => {
      const sponsor = await register();
      await pay(sponsor);

      const stored = await paymentModel.findOne({ reference: sponsor.reference }).lean().exec();
      const tx = String(stored?.providerTransactionReference ?? '');
      const verification = app.get(PaymentVerificationService);

      const payment = await paymentModel.findOne({ reference: sponsor.reference }).exec();
      await verification.applyProviderSnapshot(
        payment as never,
        provider.successSnapshot({
          memberId: sponsor.memberId,
          providerTransactionReference: tx,
          status: PaymentStatus.Refunded,
        }),
        'provider_verification',
      );
      expect(
        (await memberModel.findOne({ memberId: sponsor.memberId }).lean().exec())?.membershipPaymentStatus,
      ).toBe(MembershipPaymentStatus.Refunded);
      expect((await get(`/network/referrals/${sponsor.referralCode}`)).status).toBe(400);

      const fresh = await register();
      await pay(fresh);
      const freshPayment = await paymentModel.findOne({ reference: fresh.reference }).exec();
      await verification.applyProviderSnapshot(
        freshPayment as never,
        provider.successSnapshot({
          memberId: fresh.memberId,
          providerTransactionReference: String(freshPayment?.providerTransactionReference ?? ''),
          status: PaymentStatus.Disputed,
        }),
        'provider_verification',
      );
      expect(
        (await memberModel.findOne({ memberId: fresh.memberId }).lean().exec())?.membershipPaymentStatus,
      ).toBe(MembershipPaymentStatus.Disputed);
      expect((await get(`/network/referrals/${fresh.referralCode}`)).status).toBe(400);
    });
  });

  // ---- Network enrolment after payment -------------------------------------

  describe('Network enrolment after payment', () => {
    it('creates the sponsor link and binary placement only after the registration payment succeeds', async () => {
      const sponsor = await register();
      await pay(sponsor);

      const child = await register({ sponsorCode: sponsor.referralCode, preferredSide: PlacementSide.Left });
      expect(await sponsorLinkModel.countDocuments({})).toBe(0);
      expect(await placementModel.countDocuments({})).toBe(0);

      await pay(child);
      const links = await sponsorLinkModel.find({ status: RelationshipStatus.Active }).lean().exec();
      expect(links).toHaveLength(1);
      expect(links[0]).toMatchObject({ sponsorPublicId: sponsor.memberId, memberPublicId: child.memberId, depth: 1 });

      const placements = await placementModel.find({ status: RelationshipStatus.Active }).lean().exec();
      expect(placements).toHaveLength(1);
      expect(placements[0]).toMatchObject({
        parentPublicId: sponsor.memberId,
        memberPublicId: child.memberId,
        side: PlacementSide.Left,
        method: PlacementMethod.Direct,
        depth: 1,
      });
    });

    it('rejects an unpaid sponsor at registration and does not create a member', async () => {
      const unpaid = await register();
      const rejected = await http()
        .post(`${API}/auth/register`)
        .send({
          firstName: 'Test',
          lastName: 'Member',
          email: nextEmail(),
          password: PASSWORD,
          sponsorCode: unpaid.referralCode,
        })
        .expect(400);
      expect(rejected.body.error.code).toBe('INVALID_SPONSOR_CODE');
    });
  });

  // ---- Webhooks ------------------------------------------------------------

  describe('Webhooks', () => {
    const postWebhook = (rawBody: string, headers: Record<string, string> = {}) =>
      http()
        .post(`${API}/payments/webhooks/fake`)
        .set('Content-Type', 'application/json')
        .set(headers)
        .send(rawBody);

    it('rejects an unsigned or invalid signature', async () => {
      const member = await register();
      const payload = JSON.stringify({
        id: 'evt_unsigned',
        event: 'charge.success',
        paymentReference: member.reference,
        status: PaymentStatus.Succeeded,
        amountMinor: 3000,
        currency: 'USD',
        paymentType: PaymentType.MembershipRegistration,
        memberId: member.memberId,
      });
      const unsigned = await postWebhook(payload).expect(401);
      expect(unsigned.body.error.code).toBe('INVALID_WEBHOOK_SIGNATURE');

      const tampered = await postWebhook(payload, { 'x-fake-signature': 'deadbeef', 'x-fake-timestamp': String(Date.now()) }).expect(401);
      expect(tampered.body.error.code).toBe('INVALID_WEBHOOK_SIGNATURE');

      const stored = await paymentModel.findOne({ reference: member.reference }).lean().exec();
      expect(stored?.status).toBe(PaymentStatus.Pending);
      expect(await eventModel.countDocuments({})).toBe(0);
    });

    it('applies a signed success webhook and ignores a duplicate delivery safely', async () => {
      const member = await register();
      const stored = await paymentModel.findOne({ reference: member.reference }).lean().exec();
      const payload = JSON.stringify({
        id: 'evt_success_1',
        event: 'charge.success',
        paymentReference: member.reference,
        providerTransactionReference: String(stored?.providerTransactionReference ?? ''),
        status: PaymentStatus.Succeeded,
        amountMinor: 3000,
        currency: 'USD',
        paymentType: PaymentType.MembershipRegistration,
        memberId: member.memberId,
      });
      const headers = provider.signWebhook(payload);
      await postWebhook(payload, headers).expect(200);
      await postWebhook(payload, headers).expect(200);

      const events = await eventModel.find({ eventId: 'evt_success_1' }).lean().exec();
      expect(events).toHaveLength(1);
      expect(events[0]?.outcome).toBe(PaymentEventOutcome.Processed);

      const payment = await paymentModel.findOne({ reference: member.reference }).lean().exec();
      expect(payment?.status).toBe(PaymentStatus.Succeeded);
      const doc = await memberModel.findOne({ memberId: member.memberId }).lean().exec();
      expect(doc?.membershipPaymentStatus).toBe(MembershipPaymentStatus.Paid);
    });

    it('handles an out-of-order success after a failure and never regresses a settled payment', async () => {
      const member = await register();
      const stored = await paymentModel.findOne({ reference: member.reference }).lean().exec();
      const tx = String(stored?.providerTransactionReference ?? '');

      const failedPayload = JSON.stringify({
        id: 'evt_failed_1',
        event: 'charge.failed',
        paymentReference: member.reference,
        providerTransactionReference: tx,
        status: PaymentStatus.Failed,
        amountMinor: 3000,
        currency: 'USD',
        paymentType: PaymentType.MembershipRegistration,
        memberId: member.memberId,
      });
      await postWebhook(failedPayload, provider.signWebhook(failedPayload)).expect(200);
      expect((await paymentModel.findOne({ reference: member.reference }).lean().exec())?.status).toBe(
        PaymentStatus.Failed,
      );

      // A late success webhook cannot revive a failed payment through ordinary processing.
      const latePayload = JSON.stringify({
        id: 'evt_late_success',
        event: 'charge.success',
        paymentReference: member.reference,
        providerTransactionReference: tx,
        status: PaymentStatus.Succeeded,
        amountMinor: 3000,
        currency: 'USD',
        paymentType: PaymentType.MembershipRegistration,
        memberId: member.memberId,
      });
      await postWebhook(latePayload, provider.signWebhook(latePayload)).expect(200);
      expect((await paymentModel.findOne({ reference: member.reference }).lean().exec())?.status).toBe(
        PaymentStatus.Failed,
      );

      // A fresh payment settles once and is not regressed by an older failure event.
      const fresh = await register();
      const freshStored = await paymentModel.findOne({ reference: fresh.reference }).lean().exec();
      const freshTx = String(freshStored?.providerTransactionReference ?? '');
      const successPayload = JSON.stringify({
        id: 'evt_success_2',
        event: 'charge.success',
        paymentReference: fresh.reference,
        providerTransactionReference: freshTx,
        status: PaymentStatus.Succeeded,
        amountMinor: 3000,
        currency: 'USD',
        paymentType: PaymentType.MembershipRegistration,
        memberId: fresh.memberId,
      });
      await postWebhook(successPayload, provider.signWebhook(successPayload)).expect(200);
      const staleFailure = JSON.stringify({
        id: 'evt_stale_failure',
        event: 'charge.failed',
        paymentReference: fresh.reference,
        providerTransactionReference: freshTx,
        status: PaymentStatus.Failed,
        amountMinor: 3000,
        currency: 'USD',
        paymentType: PaymentType.MembershipRegistration,
        memberId: fresh.memberId,
      });
      await postWebhook(staleFailure, provider.signWebhook(staleFailure)).expect(200);
      expect((await paymentModel.findOne({ reference: fresh.reference }).lean().exec())?.status).toBe(
        PaymentStatus.Succeeded,
      );
    });

    it('rejects a browser-supplied success confirmation', async () => {
      const member = await register();
      const token = await login(member.email);
      const stored = await paymentModel.findOne({ reference: member.reference }).lean().exec();
      const tx = String(stored?.providerTransactionReference ?? '');
      // The provider reports the payment as still pending; the body is ignored.
      provider.verification = provider.successSnapshot({
        memberId: member.memberId,
        providerTransactionReference: tx,
        status: PaymentStatus.Pending,
      });
      const attempt = await http()
        .post(`${API}/payments/me/${member.reference}/verify`)
        .set('Authorization', `Bearer ${token}`)
        .send({ status: PaymentStatus.Succeeded, success: true, amountMinor: 3000, currency: 'USD' })
        .expect(200);
      expect(attempt.body.data.status).toBe(PaymentStatus.Pending);
      expect((await paymentModel.findOne({ reference: member.reference }).lean().exec())?.status).toBe(
        PaymentStatus.Pending,
      );
      const doc = await memberModel.findOne({ memberId: member.memberId }).lean().exec();
      expect(doc?.membershipPaymentStatus).toBe(MembershipPaymentStatus.PaymentPending);
    });
  });

  // ---- Administrative APIs and reconciliation ------------------------------

  describe('Administrative APIs and reconciliation', () => {
    it('scopes member reads to the owner and protects administrative routes', async () => {
      const owner = await register();
      const other = await register();
      const ownerToken = await login(owner.email);
      const otherToken = await login(other.email);
      const memberToken = await login(owner.email);

      const own = await get('/payments/me', ownerToken).expect(200);
      expect(own.body.data.items.map((item: { reference: string }) => item.reference)).toEqual([owner.reference]);
      expect(own.body.data.items[0]).not.toHaveProperty('metadata');
      expect(own.body.data.items[0]).not.toHaveProperty('verification');

      const foreign = await get(`/payments/me/${owner.reference}`, otherToken).expect(404);
      expect(foreign.body.error.code).toBe('PAYMENT_NOT_FOUND');

      const forbidden = await get('/payments/admin', memberToken).expect(403);
      expect(forbidden.body.error.code).toBe('FORBIDDEN');
      await get('/payments/admin', undefined).expect(401);
    });

    it('lets support list payments and restricts reconciliation actions to admins', async () => {
      const member = await register();
      const support = await seedStaff(MemberRole.Support);
      const admin = await seedStaff(MemberRole.Admin);

      const list = await get('/payments/admin?status=PENDING', support.accessToken).expect(200);
      expect(list.body.data.total).toBe(1);
      expect(list.body.data.items[0].reference).toBe(member.reference);

      const detail = await get(`/payments/admin/${member.reference}`, support.accessToken).expect(200);
      expect(detail.body.data.events).toEqual([]);

      const report = await get('/payments/admin/reconciliation', support.accessToken).expect(200);
      expect(report.body.data.issueCount).toBeGreaterThanOrEqual(0);

      const denied = await http()
        .post(`${API}/payments/admin/${member.reference}/reconcile`)
        .set('Authorization', `Bearer ${support.accessToken}`)
        .expect(403);
      expect(denied.body.error.code).toBe('FORBIDDEN');

      const allowed = await http()
        .post(`${API}/payments/admin/${member.reference}/reconcile`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(200);
      expect(allowed.body.data.action).toBe('AWAITING_PROVIDER_EVIDENCE');
    });

    it('detects stuck payments, paid-without-payment memberships and duplicate settled payments', async () => {
      const admin = await seedStaff(MemberRole.Admin);

      const stuck = await register();
      const old = new Date(Date.now() - 120 * 60_000);
      await paymentModel.updateOne({ reference: stuck.reference }, { $set: { initiatedAt: old } }).exec();

      const phantom = await register();
      await memberModel
        .updateOne({ memberId: phantom.memberId }, { $set: { membershipPaymentStatus: MembershipPaymentStatus.Paid } })
        .exec();
      await paymentModel.deleteOne({ reference: phantom.reference }).exec();

      const duplicate = await register();
      await pay(duplicate);
      const firstPayment = await paymentModel.findOne({ reference: duplicate.reference }).lean().exec();
      await paymentModel.create({
        reference: 'RPAAAAAAAAAAAAAAAAAAAAAAAA',
        memberRef: firstPayment?.memberRef,
        memberPublicId: duplicate.memberId,
        paymentType: PaymentType.MembershipRegistration,
        amountMinor: 3000,
        currency: 'USD',
        provider: 'fake',
        providerTransactionReference: 'FAKE-DUPLICATE-TX',
        status: PaymentStatus.Succeeded,
        confirmedAt: new Date(),
      });

      const report = await get('/payments/admin/reconciliation', admin.accessToken).expect(200);
      const types = report.body.data.issues.map((issue: { type: string }) => issue.type);
      expect(types).toEqual(
        expect.arrayContaining([
          'PAYMENT_STUCK_OPEN',
          'MEMBERSHIP_PAID_WITHOUT_PAYMENT',
          'DUPLICATE_SETTLED_PAYMENT',
        ]),
      );
    });

    it('repairs a paid-without-payment membership and detects a refund inconsistency', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const member = await register();
      await pay(member);

      // Break the derived membership status, then reconcile.
      await memberModel
        .updateOne({ memberId: member.memberId }, { $set: { membershipPaymentStatus: MembershipPaymentStatus.Unpaid } })
        .exec();
      const before = await get('/payments/admin/reconciliation', admin.accessToken).expect(200);
      expect(before.body.data.issues.map((issue: { type: string }) => issue.type)).toContain(
        'PAYMENT_SUCCEEDED_MEMBERSHIP_NOT_PAID',
      );

      const reconciled = await http()
        .post(`${API}/payments/admin/${member.reference}/reconcile`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(200);
      expect(reconciled.body.data.action).toBe('MEMBERSHIP_STATUS_SYNCED');
      expect(
        (await memberModel.findOne({ memberId: member.memberId }).lean().exec())?.membershipPaymentStatus,
      ).toBe(MembershipPaymentStatus.Paid);

      // Refund inconsistency: refund the payment record without updating eligibility.
      await paymentModel
        .updateOne({ reference: member.reference }, { $set: { status: PaymentStatus.Refunded, refundedAt: new Date() } })
        .exec();
      const afterRefund = await get('/payments/admin/reconciliation', admin.accessToken).expect(200);
      expect(afterRefund.body.data.issues.map((issue: { type: string }) => issue.type)).toContain(
        'REFUND_NOT_APPLIED_TO_MEMBERSHIP',
      );
    });

    it('reconciliation never fabricates a successful payment', async () => {
      const admin = await seedStaff(MemberRole.Admin);
      const member = await register();

      const action = await http()
        .post(`${API}/payments/admin/${member.reference}/reconcile`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(200);
      expect(action.body.data.action).toBe('AWAITING_PROVIDER_EVIDENCE');

      const payment = await paymentModel.findOne({ reference: member.reference }).lean().exec();
      expect(payment?.status).toBe(PaymentStatus.Pending);
      const doc = await memberModel.findOne({ memberId: member.memberId }).lean().exec();
      expect(doc?.membershipPaymentStatus).toBe(MembershipPaymentStatus.PaymentPending);
    });
  });

 // ---- H-2: verified-but-unapplied settlement recovery --------------------

 describe('Verified settlement recovery (H-2)', () => {
 /** Simulates a verified-but-unapplied settlement: the provider snapshot has
  * been accepted, but the settlement transaction failed (e.g. standalone DB or
  * a transient abort), leaving provider evidence on the payment record. */
 const markVerifiedUnapplied = async (
  member: Registered,
  reason = 'SETTLEMENT_TRANSACTION_FAILED',
 ): Promise<void> => {
  const stored = await paymentModel.findOne({ reference: member.reference }).lean().exec();
  await paymentModel
   .updateOne(
    { reference: member.reference },
    {
     $set: {
      settlementApplication: {
       status: 'FAILED',
       providerStatus: PaymentStatus.Succeeded,
       providerTransactionReference: String(stored?.providerTransactionReference ?? ''),
       amountMinor: member.amountMinor,
       currency: member.currency,
       source: 'provider_verification',
       verifiedAt: new Date(),
       attemptCount: 1,
       lastAttemptAt: new Date(),
       lastErrorCode: reason,
       lastErrorMessage: 'The payment could not be settled atomically',
       lastActorMemberId: null,
      },
      verification: {
       source: 'provider_verification',
       verifiedAt: new Date(),
       providerStatus: PaymentStatus.Succeeded,
       amountMinor: member.amountMinor,
       currency: member.currency,
      },
     },
    },
   )
   .exec();
 };

 it('lists verified-but-unapplied settlements and distinguishes verified from applied', async () => {
  const admin = await seedStaff(MemberRole.Admin);
  const support = await seedStaff(MemberRole.Support);
  const applied = await register();
  await pay(applied);
  const unapplied = await register();
  await markVerifiedUnapplied(unapplied);

  // Default listing = UNAPPLIED only.
  const listed = await get('/payments/admin/settlements', support.accessToken).expect(200);
  const references = listed.body.data.items.map((item: { reference: string }) => item.reference);
  expect(references).toContain(unapplied.reference);
  expect(references).not.toContain(applied.reference);
  expect(listed.body.data.total).toBe(1);
  const item = listed.body.data.items[0] as {
   settlementApplicationStatus: string;
   settlementLastErrorCode: string;
   status: string;
   memberId: string;
  };
  // The provider-facing status is still PENDING: verification ≠ application.
  expect(item.status).toBe(PaymentStatus.Pending);
  expect(item.settlementApplicationStatus).toBe('FAILED');
  expect(item.settlementLastErrorCode).toBe('SETTLEMENT_TRANSACTION_FAILED');
  expect(item.memberId).toBe(unapplied.memberId);

  // APPLIED filter lists the settled payment instead.
  const appliedList = await get(
   '/payments/admin/settlements?status=APPLIED',
   admin.accessToken,
  ).expect(200);
  const appliedRefs = appliedList.body.data.items.map((i: { reference: string }) => i.reference);
  expect(appliedRefs).toContain(applied.reference);
 });

 it('filters by age, member, reference and provider transaction reference with pagination', async () => {
  const admin = await seedStaff(MemberRole.Admin);
  const recent = await register();
  await markVerifiedUnapplied(recent);
  const old = await register();
  await markVerifiedUnapplied(old);
  const oldDate = new Date(Date.now() - 240 * 60_000);
  await paymentModel
   .updateOne(
    { reference: old.reference },
    { $set: { 'settlementApplication.lastAttemptAt': oldDate } },
   )
   .exec();

  const byAge = await get(
   '/payments/admin/settlements?minAgeMinutes=120',
   admin.accessToken,
  ).expect(200);
  expect(byAge.body.data.items.map((i: { reference: string }) => i.reference)).toEqual([
   old.reference,
  ]);

  const byMember = await get(
   `/payments/admin/settlements?memberId=${recent.memberId}`,
   admin.accessToken,
  ).expect(200);
  expect(byMember.body.data.total).toBe(1);
  expect(byMember.body.data.items[0].reference).toBe(recent.reference);

  const byReference = await get(
   `/payments/admin/settlements?reference=${recent.reference}`,
   admin.accessToken,
  ).expect(200);
  expect(byReference.body.data.items[0].reference).toBe(recent.reference);

  const stored = await paymentModel.findOne({ reference: recent.reference }).lean().exec();
  const byProviderRef = await get(
   `/payments/admin/settlements?providerTransactionReference=${encodeURIComponent(
    String((stored?.settlementApplication as { providerTransactionReference?: string } | undefined)?.providerTransactionReference ?? ''),
   )}`,
   admin.accessToken,
  ).expect(200);
  expect(byProviderRef.body.data.total).toBe(1);

  const paged = await get('/payments/admin/settlements?limit=1&page=1', admin.accessToken).expect(200);
  expect(paged.body.data.items).toHaveLength(1);
  expect(paged.body.data.total).toBe(2);
  expect(paged.body.data.pages).toBe(2);
 });

 it('re-drives a verified-but-unapplied settlement and reaches a settled, applied, enrolled state', async () => {
  const admin = await seedStaff(MemberRole.Admin);
  const member = await register();
  await markVerifiedUnapplied(member);

  const redrive = await http()
   .post(`${API}/payments/admin/${member.reference}/redrive-settlement`)
   .set('Authorization', `Bearer ${admin.accessToken}`)
   .send({ note: 'replica set recovered' })
   .expect(200);
  expect(redrive.body.data.outcome).toBe('applied');
  expect(redrive.body.data.attemptCount).toBe(2);

  const stored = await paymentModel.findOne({ reference: member.reference }).lean().exec();
  expect(stored?.status).toBe(PaymentStatus.Succeeded);
  expect(stored?.settlementApplication).toMatchObject({ status: 'APPLIED', lastErrorCode: null });
  const doc = await memberModel.findOne({ memberId: member.memberId }).lean().exec();
  expect(doc?.membershipPaymentStatus).toBe(MembershipPaymentStatus.Paid);

  // Default listing no longer includes the recovered payment.
  const listed = await get('/payments/admin/settlements', admin.accessToken).expect(200);
  expect(listed.body.data.total).toBe(0);
 });

 it('is idempotent: a duplicate re-drive reports already_applied and creates no second financial effect', async () => {
  const admin = await seedStaff(MemberRole.Admin);
  const member = await register();
  await markVerifiedUnapplied(member);

  await http()
   .post(`${API}/payments/admin/${member.reference}/redrive-settlement`)
   .set('Authorization', `Bearer ${admin.accessToken}`)
   .send({})
   .expect(200);
  const before = await paymentModel.findOne({ reference: member.reference }).lean().exec();

  const second = await http()
   .post(`${API}/payments/admin/${member.reference}/redrive-settlement`)
   .set('Authorization', `Bearer ${admin.accessToken}`)
   .send({})
   .expect(200);
  expect(second.body.data.outcome).toBe('already_applied');

  const after = await paymentModel.findOne({ reference: member.reference }).lean().exec();
  expect(after?.status).toBe(PaymentStatus.Succeeded);
  expect((after?.settlementApplication as { status?: string } | undefined)?.status).toBe('APPLIED');
  // The payment's identity fields never change and the attempt counter does
  // not grow on an already-applied settlement.
  expect(String(after?._id)).toBe(String(before?._id));
  expect((after?.settlementApplication as { attemptCount?: number } | undefined)?.attemptCount).toBe(2);
  // No sponsor intent was recorded at registration, so no network enrolment
  // is created — by design, and only one settlement transaction ran.
  expect(await sponsorLinkModel.countDocuments({})).toBe(0);
  expect(await placementModel.countDocuments({})).toBe(0);
 });

 it('serializes concurrent re-drives: exactly one applies, the rest are no-ops', async () => {
  const admin = await seedStaff(MemberRole.Admin);
  const member = await register();
  await markVerifiedUnapplied(member);

  const responses = await Promise.all(
   Array.from({ length: 4 }, () =>
    http()
     .post(`${API}/payments/admin/${member.reference}/redrive-settlement`)
     .set('Authorization', `Bearer ${admin.accessToken}`)
     .send({}),
   ),
  );
  const statuses = responses.map((r) => r.status).sort();
  // Either the winners applied the settlement or a concurrent claim was refused.
  expect(statuses.every((code) => [200, 409].includes(code))).toBe(true);
  const applied = responses.filter((r) => r.status === 200 && r.body.data.outcome === 'applied');
  expect(applied.length).toBeLessThanOrEqual(1);

  const stored = await paymentModel.findOne({ reference: member.reference }).lean().exec();
  expect(stored?.status).toBe(PaymentStatus.Succeeded);
  expect(await sponsorLinkModel.countDocuments({})).toBe(0);
  expect(await placementModel.countDocuments({})).toBe(0);
 });

 it('records failure details when a retry fails and leaves payment and membership untouched', async () => {
  const admin = await seedStaff(MemberRole.Admin);
  const member = await register();
  await markVerifiedUnapplied(member);
  // The member is suspended, so the settlement transaction aborts inside the
  // callback with MEMBER_NOT_ELIGIBLE: a failed retry must not corrupt state.
  await memberModel
   .updateOne({ memberId: member.memberId }, { $set: { status: AccountStatus.Suspended } })
   .exec();

  const failed = await http()
   .post(`${API}/payments/admin/${member.reference}/redrive-settlement`)
   .set('Authorization', `Bearer ${admin.accessToken}`)
   .send({})
   .expect(503);
  expect(failed.body.error.code).toBe('PAYMENT_SETTLEMENT_PENDING');

  const stored = await paymentModel.findOne({ reference: member.reference }).lean().exec();
  expect(stored?.status).toBe(PaymentStatus.Pending);
  expect(stored?.settlementApplication).toMatchObject({
   status: 'FAILED',
   lastErrorCode: 'MEMBER_NOT_ELIGIBLE',
  });
  const doc = await memberModel.findOne({ memberId: member.memberId }).lean().exec();
  expect(doc?.membershipPaymentStatus).toBe(MembershipPaymentStatus.PaymentPending);
  expect(await sponsorLinkModel.countDocuments({})).toBe(0);

  // The failure is visible in the recovery listing with its reason.
  const listed = await get('/payments/admin/settlements', admin.accessToken).expect(200);
  expect(listed.body.data.items[0]).toMatchObject({
   reference: member.reference,
   settlementApplicationStatus: 'FAILED',
   settlementLastErrorCode: 'MEMBER_NOT_ELIGIBLE',
  });
 });

 it('never fabricates success: a pending payment without verified evidence is rejected', async () => {
  const admin = await seedStaff(MemberRole.Admin);
  const member = await register();

  const rejected = await http()
   .post(`${API}/payments/admin/${member.reference}/redrive-settlement`)
   .set('Authorization', `Bearer ${admin.accessToken}`)
   .send({})
   .expect(409);
  expect(rejected.body.error.code).toBe('PAYMENT_NOT_VERIFIED');
  const stored = await paymentModel.findOne({ reference: member.reference }).lean().exec();
  expect(stored?.status).toBe(PaymentStatus.Pending);
 });

 it('forbids members and support from invoking administrative re-drive and listing', async () => {
  const member = await register();
  const support = await seedStaff(MemberRole.Support);
  const admin = await seedStaff(MemberRole.Admin);
  await markVerifiedUnapplied(member);
  const memberToken = await login(member.email);

  const memberDenied = await http()
   .post(`${API}/payments/admin/${member.reference}/redrive-settlement`)
   .set('Authorization', `Bearer ${memberToken}`)
   .send({})
   .expect(403);
  expect(memberDenied.body.error.code).toBe('FORBIDDEN');

  const supportDenied = await http()
   .post(`${API}/payments/admin/${member.reference}/redrive-settlement`)
   .set('Authorization', `Bearer ${support.accessToken}`)
   .send({})
   .expect(403);
  expect(supportDenied.body.error.code).toBe('FORBIDDEN');

  await http()
   .post(`${API}/payments/admin/${member.reference}/redrive-settlement`)
   .send({})
   .expect(401);

  await get('/payments/admin/settlements', memberToken).expect(403);
  await get('/payments/admin/settlements').expect(401);

  // Nothing changed for the denied calls.
  const stored = await paymentModel.findOne({ reference: member.reference }).lean().exec();
  expect(stored?.status).toBe(PaymentStatus.Pending);
  expect((stored?.settlementApplication as { status?: string } | undefined)?.status).toBe('FAILED');
  void admin;
 });
 });
});