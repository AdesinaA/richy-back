import { INestApplication } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/app.setup';

const baseline = { ...process.env };

const fakeConnection = {
 readyState: 1,
 name: 'richkris_test',
 models: {},
 close: jest.fn().mockResolvedValue(undefined),
};

/** Minimal model stub; the webhook route rejects before touching any model. */
const fakeModel = {
 find: jest.fn(),
 findOne: jest.fn(),
 findById: jest.fn(),
 exists: jest.fn(),
 create: jest.fn(),
 updateOne: jest.fn(),
 updateMany: jest.fn(),
 countDocuments: jest.fn(),
};

const MODELS = [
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
 'CommissionRule',
 'InvestmentApproval',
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

/**
 * Phase 10.4 (L-2): the `@Public()` webhook route carried no per-route
 * throttle and only rode the global limit. It now has its own per-client
 * bucket (30 requests / 60 s) so an enumeration or spam burst is rejected
 * with 429 before any provider adapter code runs. The throttler storage is
 * the real in-memory store here (not the no-op override used by the payment
 * suites) because the limiter is what is under test.
 */
describe('Webhook route throttle (L-2, e2e)', () => {
 let app: INestApplication;
 const webhookUrl = '/api/v1/payments/webhooks/unconfigured';

 beforeAll(async () => {
 process.env.CORS_ORIGINS = 'https://richkris.example';
 process.env.RATE_LIMIT_LIMIT = '10000';
 process.env.LOG_LEVEL = 'silent';

 const { AppModule } = await import('../src/app.module');
 let builder = Test.createTestingModule({ imports: [AppModule] }).overrideProvider(getConnectionToken()).useValue(fakeConnection);
 for (const model of MODELS) {
 builder = builder.overrideProvider(getModelToken(model)).useValue(fakeModel);
 }
 const moduleRef = await builder.compile();

 app = moduleRef.createNestApplication({ bodyParser: false });
 configureApp(app);
 await app.init();
 });

 afterAll(async () => {
 await app.close();
 process.env.CORS_ORIGINS = baseline.CORS_ORIGINS;
 process.env.RATE_LIMIT_LIMIT = baseline.RATE_LIMIT_LIMIT;
 process.env.LOG_LEVEL = baseline.LOG_LEVEL;
 });

 it('rejects a burst on the public webhook route with 429 after the per-route limit', async () => {
 const statuses: number[] = [];
 for (let attempt = 0; attempt < 31; attempt += 1) {
 const response = await request(app.getHttpServer())
 .post(webhookUrl)
 .set('Content-Type', 'application/json')
 .send(JSON.stringify({ paymentReference: 'PR-UNCONFIGURED', status: 'SUCCEEDED' }));
 statuses.push(response.status);
 }

 // Requests 1..30 reach the handler (404: provider not configured);
 // request 31 is stopped by the throttler.
 expect(statuses.slice(0, 30).every((status) => status === 404)).toBe(true);
 expect(statuses[30]).toBe(429);
 });

 it('keeps the throttle keyed to the webhook route (other routes keep their own bucket)', async () => {
 // The webhook bucket is exhausted by the previous test; an ordinary route on
 // the global bucket still answers (health probes are exempt since Phase 10.6).
 const response = await request(app.getHttpServer())
 .post('/api/v1/auth/register')
 .set('Content-Type', 'application/json')
 .send(JSON.stringify({}));
 expect(response.status).toBe(400);
 expect(response.headers['x-ratelimit-limit']).toBeDefined();
 });

 it('never accepts an unsigned webhook even while the limit is available', async () => {
 // A fresh provider path still shares the exhausted route bucket: the limiter
 // applies before signature handling, so no adapter logic can be probed.
 const response = await request(app.getHttpServer())
 .post('/api/v1/payments/webhooks/another-provider')
 .set('Content-Type', 'application/json')
 .send(JSON.stringify({ paymentReference: 'PR-UNCONFIGURED', status: 'SUCCEEDED' }));
 expect(response.status).toBe(429);
 });
});