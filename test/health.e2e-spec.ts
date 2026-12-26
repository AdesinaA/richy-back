import { INestApplication } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { REQUEST_ID_HEADER } from '../src/common/interceptors/request-id.interceptor';

const fakeConnection = {
  readyState: 0,
  name: 'richkris_test',
  models: {},
  close: jest.fn().mockResolvedValue(undefined),
};

/**
 * Stand-in for a Mongoose model when the fake connection is used. Guards and
 * services only touch models on requests that reach them; the health routes do
 * not, so a minimal stub is sufficient here.
 */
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

describe('Health endpoint (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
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

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('starts the application and reports liveness with a disconnected database', async () => {
    fakeConnection.readyState = 0;

    const response = await request(app.getHttpServer()).get('/api/v1/health').expect(200);

    expect(response.body).toMatchObject({
      success: true,
      data: {
      status: 'degraded',
      application: { name: 'richkris-api', status: 'running', version: '0.1.0-test' },
      api: { status: 'up', prefix: '/api/v1' },
      database: { status: 'disconnected' },
      },
    });
    const health = response.body.data as { timestamp: string };
    expect(new Date(health.timestamp).toISOString()).toBe(health.timestamp);
    expect(response.headers[REQUEST_ID_HEADER]).toBeDefined();
    expect(JSON.stringify(response.body)).not.toMatch(/mongodb:\/\//);
  });

  it('reports ok when the database connection is ready', async () => {
    fakeConnection.readyState = 1;

    const response = await request(app.getHttpServer()).get('/api/v1/health').expect(200);

    expect(response.body.data.status).toBe('ok');
    expect(response.body.data.database.status).toBe('connected');

    fakeConnection.readyState = 0;
  });

  it('echoes a caller supplied request id', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set(REQUEST_ID_HEADER, 'caller-supplied-id')
      .expect(200);

    expect(response.headers[REQUEST_ID_HEADER]).toBe('caller-supplied-id');
  });

  it('returns the standard error envelope for unknown routes', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/does-not-exist').expect(404);

    expect(response.body).toMatchObject({
      success: false,
      error: {
        code: 'NOT_FOUND',
        message: 'Cannot GET /api/v1/does-not-exist',
        requestId: expect.any(String),
      },
      path: '/api/v1/does-not-exist',
      method: 'GET',
      timestamp: expect.any(String),
    });
    expect(response.body.error.stack).toBeUndefined();
  });

  it('does not serve the API without the versioned prefix', async () => {
    await request(app.getHttpServer()).get('/health').expect(404);
  });

describe('Readiness probe (M-7)', () => {
  it('answers 503 with the standard error envelope while the database is disconnected', async () => {
    fakeConnection.readyState = 0;

    const response = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(503);

    expect(response.body).toMatchObject({
      success: false,
      error: {
        code: 'NOT_READY',
        message: 'Service is not ready: the database connection is unavailable',
        requestId: expect.any(String),
      },
    });
  });

  it('answers 200 when the database connection is ready', async () => {
    fakeConnection.readyState = 1;

    const response = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);

    expect(response.body.data).toMatchObject({
      status: 'ready',
      database: { status: 'connected' },
    });
    expect(JSON.stringify(response.body)).not.toMatch(/mongodb:\/\//);

    fakeConnection.readyState = 0;
  });

  it('keeps the combined health snapshot available for liveness checks', async () => {
    fakeConnection.readyState = 0;

    const response = await request(app.getHttpServer()).get('/api/v1/health').expect(200);

    expect(response.body.data.status).toBe('degraded');
  });

 /**
 * Phase 10.4 (L-3): both probes are `@Public()` because a load balancer
 * cannot authenticate. The payload is therefore locked to an allow-list of
 * non-sensitive fields: connection state, version and a timestamp only —
 * never the URI, credentials, host names or environment values.
 */
 it('exposes only the allow-listed public fields on both probes', async () => {
 fakeConnection.readyState = 1;

 const ready = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
 expect(Object.keys(ready.body.data).sort()).toEqual(['database', 'status', 'timestamp']);
 expect(Object.keys(ready.body.data.database)).toEqual(['status']);

 const health = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
 expect(Object.keys(health.body.data).sort()).toEqual(['api', 'application', 'database', 'status', 'timestamp']);
 expect(Object.keys(health.body.data.application).sort()).toEqual(['name', 'status', 'version']);
 expect(Object.keys(health.body.data.api).sort()).toEqual(['prefix', 'status']);
 expect(Object.keys(health.body.data.database)).toEqual(['status']);

 const serialised = `${JSON.stringify(ready.body)}${JSON.stringify(health.body)}`;
 expect(serialised).not.toMatch(/mongodb(\+srv)?:\/\//);
 expect(serialised).not.toMatch(/password|secret|token|uri/i);

 fakeConnection.readyState = 0;
 });
});
});