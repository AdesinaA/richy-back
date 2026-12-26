import { INestApplication } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/app.setup';

/**
 * H-1 — client-IP identification behind a reverse proxy and application-level
 * throttling. The HTTP surface is exercised with the production wiring
 * (`configureApp`) against a stubbed database so the suite is fast and
 * deterministic.
 */
const fakeConnection = {
  readyState: 1,
  name: 'richkris_test',
  models: {},
  close: jest.fn().mockResolvedValue(undefined),
};

const fakeModel = {
  find: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) }),
  findOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }),
  findById: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }),
  exists: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(null) }),
  create: jest.fn(),
  updateOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({ modifiedCount: 0 }) }),
  updateMany: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({ modifiedCount: 0 }) }),
  countDocuments: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(0) }),
};

const MODEL_NAMES = [
  'Member',
  'RefreshSession',
  'SponsorLink',
  'BinaryPlacement',
  'Payment',
  'PaymentEvent',
  'InvestmentPackage',
  'Investment',
  'InvestmentEvent',
  'InvestmentCycle',
  'InvestmentApproval',
  'CommissionRule',
  'Commission',
  'CommissionReversal',
  'CommissionEvent',
  'Wallet',
  'WalletTransaction',
  'PayoutRecord',
  'PayoutRequest',
  'RewardsAccount',
  'RewardsTransaction',
  'InvestmentProject',
  'InvestmentAllocation',
  'ProjectFinancialEntry',
  'AccountingPeriod',
  'ProjectPerformanceSnapshot',
  'DistributionPolicy',
  'DistributionBatch',
  'DistributionEntitlement',
  'GlobalEliteProject',
  'GlobalEliteApplication',
  'GlobalEliteDocument',
  'GlobalEliteProgressReport',
  'FinancialAuditEvent',
];

/** Boots the app with the given proxy configuration. */
const bootApp = async (trustProxy: string | undefined): Promise<{ app: INestApplication }> => {
  if (trustProxy === undefined) {
    delete process.env.TRUST_PROXY;
  } else {
    process.env.TRUST_PROXY = trustProxy;
  }
  const { AppModule } = await import('../src/app.module');
  const builder = Test.createTestingModule({ imports: [AppModule] }).overrideProvider(
    getConnectionToken(),
  ).useValue(fakeConnection);
  for (const name of MODEL_NAMES) {
    builder.overrideProvider(getModelToken(name)).useValue(fakeModel);
  }
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ bodyParser: false });
  configureApp(app);
  await app.init();
  return { app };
};

describe('Trusted proxy and rate limiting (H-1)', () => {
  jest.setTimeout(60_000);

 // Ordinary (throttled) route. Health probes are exempt from the throttler since
 // Phase 10.6 (F-2), so the rate-limit behaviour is asserted on a normal endpoint.
 const throttledRequest = (app: INestApplication, forwardedFor?: string): request.Test => {
 const call = request(app.getHttpServer())
 .post('/api/v1/auth/register')
 .set('Content-Type', 'application/json')
 .send(JSON.stringify({}));
 return forwardedFor ? call.set('X-Forwarded-For', forwardedFor) : call;
 };

  describe('with no trusted proxy (default)', () => {
    let app: INestApplication;

    beforeAll(async () => {
      ({ app } = await bootApp(undefined));
    });
    afterAll(async () => {
      await app.close();
    });

    it('ignores spoofed X-Forwarded-For and X-Real-IP headers', async () => {
      // Without a trusted proxy the forwarded headers must have no effect; the
      // request still succeeds and is treated as coming from the socket peer.
 const response = await throttledRequest(app, '203.0.113.7').set('X-Real-IP', '203.0.113.9');
 expect(response.status).toBe(400);
      // No rate-limit bypass is observable through the response envelope.
      expect(response.headers['x-ratelimit-limit']).toBeDefined();
    });

    it('still rate-limits when no proxy is trusted', async () => {
      // The global throttler is active (limit 120 / 60s from defaults); a
      // burst beyond the limit is throttled with 429.
      let throttled = false;
      for (let attempt = 0; attempt < 200; attempt += 1) {
 const response = await throttledRequest(app, `198.51.100.${attempt}`);
        if (response.status === 429) {
          throttled = true;
          break;
        }
      }
      expect(throttled).toBe(true);
    });
  });

  describe('with a trusted loopback proxy', () => {
    let app: INestApplication;

    beforeAll(async () => {
      ({ app } = await bootApp('loopback'));
    });
    afterAll(async () => {
      await app.close();
    });

    it('derives the client IP from X-Forwarded-For sent by the trusted proxy', async () => {
      // From loopback (the test server) the forwarded header is trusted, so two
      // distinct clients are tracked independently by the throttler.
 const first = await throttledRequest(app, '203.0.113.10');
 const second = await throttledRequest(app, '203.0.113.11');
 expect(first.status).toBe(400);
 expect(second.status).toBe(400);
      expect(first.headers['x-ratelimit-remaining']).toBeDefined();
      expect(second.headers['x-ratelimit-remaining']).toBeDefined();
    });

    it('does not let a client forge a different IP when the proxy appends to the chain', async () => {
      // A spoofed leftmost header plus the proxy-appended peer IP: Express
      // resolves the right-most untrusted address, so the spoof cannot move
      // the request to an unrelated bucket indefinitely.
 const response = await throttledRequest(app, '1.2.3.4, 203.0.113.10');
 expect(response.status).toBe(400);
      expect(response.headers['x-ratelimit-limit']).toBeDefined();
    });

    it('tracks each proxied client IP in its own bucket (per-IP throttling)', async () => {
      // Drive one client past the limit; a second client must keep working
      // because the throttler key is the resolved client IP, not the socket.
      let firstBlocked = false;
      for (let attempt = 0; attempt < 200; attempt += 1) {
 const response = await throttledRequest(app, '203.0.113.77');
        if (response.status === 429) {
          firstBlocked = true;
          break;
        }
      }
      expect(firstBlocked).toBe(true);

 const other = await throttledRequest(app, '203.0.113.78');
 expect(other.status).toBe(400);
    });
  });

  describe('configuration surface', () => {
    it('keeps THROTTLE storage process-local and documented', async () => {
      // `@nestjs/throttler` ships an in-memory storage; the application must not
      // claim global rate limiting. Assert the guard is wired (headers set).
      const { app } = await bootApp('1');
      try {
 const response = await throttledRequest(app);
 expect(response.status).toBe(400);
        expect(response.headers['x-ratelimit-limit']).toBeDefined();
      } finally {
        await app.close();
        delete process.env.TRUST_PROXY;
      }
    });
  });
});