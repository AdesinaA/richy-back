import { Controller, Get, INestApplication, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { HealthController } from '../src/health/health.controller';
import { HealthService } from '../src/health/health.service';

@Controller('throttled')
class ThrottledProbeController {
  @Get()
  ping(): { ok: boolean } {
    return { ok: true };
  }
}

const LIMIT = 3;

/**
 * Phase 10.6 (F-2): infrastructure probes are exempt from the global throttler
 * while ordinary routes keep their limit.
 */
describe('Health probe throttling (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    @Module({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              app: { env: 'production', name: 'richkris-api', version: '0.1.0-test', port: 0 },
              http: { apiPrefix: 'api/v1' },
            }),
          ],
        }),
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: LIMIT }]),
      ],
      controllers: [HealthController, ThrottledProbeController],
      providers: [
        HealthService,
        { provide: getConnectionToken(), useValue: { readyState: 1, name: 'richkris_test' } },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
      ],
    })
    class HealthThrottlingModule {}

    const moduleRef = await Test.createTestingModule({ imports: [HealthThrottlingModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers repeated liveness probes beyond the global limit', async () => {
    for (let i = 0; i < LIMIT + 4; i += 1) {
      const response = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
      expect(response.body.status).toBe('ok');
    }
  });

  it('answers repeated readiness probes beyond the global limit', async () => {
    for (let i = 0; i < LIMIT + 4; i += 1) {
      const response = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
      expect(response.body.status).toBe('ready');
    }
  });

  it('keeps the global limit on ordinary routes from the same client', async () => {
    for (let i = 0; i < LIMIT; i += 1) {
      await request(app.getHttpServer()).get('/api/v1/throttled').expect(200);
    }
    await request(app.getHttpServer()).get('/api/v1/throttled').expect(429);
  });

  it('exposes no connection string or credential in the probe payloads', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    const body = JSON.stringify(response.body);
    expect(body).not.toMatch(/mongodb:\/\//);
    expect(Object.keys(response.body as Record<string, unknown>)).toEqual(
      expect.arrayContaining(['status', 'database', 'timestamp']),
    );
  });
});