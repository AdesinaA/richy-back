import { INestApplication } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { REQUEST_ID_HEADER } from '../src/common/interceptors/request-id.interceptor';

const baseline = { ...process.env };

const fakeConnection = {
  readyState: 1,
  name: 'richkris_test',
  models: {},
  close: jest.fn().mockResolvedValue(undefined),
};

/** Minimal model stub; Phase 2 models are never queried by these routes. */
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

describe('HTTP baseline: security headers, CORS, payload limits, Swagger (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    process.env.CORS_ORIGINS = 'https://richkris.example';
    process.env.REQUEST_BODY_LIMIT = '1kb';
    process.env.SWAGGER_ENABLED = 'true';

    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(getConnectionToken())
      .useValue(fakeConnection)
    .overrideProvider(getModelToken('Member'))
    .useValue(fakeModel)
    .overrideProvider(getModelToken('RefreshSession'))
    .useValue(fakeModel)
    .overrideProvider(getModelToken('SponsorLink'))
    .useValue(fakeModel)
    .overrideProvider(getModelToken('BinaryPlacement'))
    .useValue(fakeModel)
  .overrideProvider(getModelToken('Payment'))
  .useValue(fakeModel)
  .overrideProvider(getModelToken('PaymentEvent'))
  .useValue(fakeModel)
 .overrideProvider(getModelToken('InvestmentPackage'))
 .useValue(fakeModel)
 .overrideProvider(getModelToken('Investment'))
 .useValue(fakeModel)
 .overrideProvider(getModelToken('InvestmentEvent'))
 .useValue(fakeModel)
      .overrideProvider(getModelToken('InvestmentCycle'))
      .useValue(fakeModel)
      .overrideProvider(getModelToken('CommissionRule'))
      .useValue(fakeModel)
      .overrideProvider(getModelToken('InvestmentApproval'))
      .useValue(fakeModel)
      .overrideProvider(getModelToken('Commission'))
      .useValue(fakeModel)
      .overrideProvider(getModelToken('CommissionReversal'))
      .useValue(fakeModel)
      .overrideProvider(getModelToken('CommissionEvent'))
      .useValue(fakeModel)
  .overrideProvider(getModelToken('Wallet'))
  .useValue(fakeModel)
  .overrideProvider(getModelToken('WalletTransaction'))
  .useValue(fakeModel)
  .overrideProvider(getModelToken('PayoutRecord'))
  .useValue(fakeModel)
  .overrideProvider(getModelToken('PayoutRequest'))
  .useValue(fakeModel)
  .overrideProvider(getModelToken('RewardsAccount'))
  .useValue(fakeModel)
  .overrideProvider(getModelToken('RewardsTransaction'))
  .useValue(fakeModel)
 .overrideProvider(getModelToken('InvestmentProject'))
 .useValue(fakeModel)
 .overrideProvider(getModelToken('InvestmentAllocation'))
 .useValue(fakeModel)
 .overrideProvider(getModelToken('ProjectFinancialEntry'))
 .useValue(fakeModel)
 .overrideProvider(getModelToken('AccountingPeriod'))
 .useValue(fakeModel)
 .overrideProvider(getModelToken('ProjectPerformanceSnapshot'))
 .useValue(fakeModel)
 .overrideProvider(getModelToken('DistributionPolicy'))
 .useValue(fakeModel)
 .overrideProvider(getModelToken('DistributionBatch'))
 .useValue(fakeModel)
 .overrideProvider(getModelToken('DistributionEntitlement'))
 .useValue(fakeModel)
  .overrideProvider(getModelToken('GlobalEliteProject'))
  .useValue(fakeModel)
  .overrideProvider(getModelToken('GlobalEliteApplication'))
  .useValue(fakeModel)
  .overrideProvider(getModelToken('GlobalEliteDocument'))
  .useValue(fakeModel)
  .overrideProvider(getModelToken('GlobalEliteProgressReport'))
  .useValue(fakeModel)
  .overrideProvider(getModelToken('FinancialAuditEvent'))
  .useValue(fakeModel)
      .compile();

    app = moduleRef.createNestApplication({ bodyParser: false });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    process.env.CORS_ORIGINS = baseline.CORS_ORIGINS;
    process.env.REQUEST_BODY_LIMIT = baseline.REQUEST_BODY_LIMIT;
  });

  it('applies helmet security headers', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health').expect(200);

    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(response.headers['strict-transport-security']).toBeDefined();
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('allows the configured origin and rejects unknown origins', async () => {
    const allowed = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('Origin', 'https://richkris.example')
      .expect(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('https://richkris.example');

    const blocked = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('Origin', 'https://attacker.example')
      .expect(200);
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects payloads above the configured limit with the standard envelope', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ padding: 'x'.repeat(4096) }))
      .expect(413);

    expect(response.body).toMatchObject({
      success: false,
      error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request payload too large' },
      path: '/api/v1/health',
      method: 'POST',
    });
    expect(response.headers[REQUEST_ID_HEADER]).toBeDefined();
  });

  it('serves the OpenAPI document and Swagger UI', async () => {
    const json = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
    expect(json.body.openapi).toBeDefined();
    expect(json.body.info.title).toBe('RICHKRIS API');
    expect(json.body.info.version).toBe('0.1.0-test');
    expect(json.body.paths['/api/v1/health']).toBeDefined();
    expect(JSON.stringify(json.body)).not.toMatch(/mongodb:\/\//);

    const html = await request(app.getHttpServer()).get('/api/docs').expect(200);
    expect(html.text).toContain('swagger-ui');
    expect(html.text).toContain('RICHKRIS API — Documentation');
  });
});