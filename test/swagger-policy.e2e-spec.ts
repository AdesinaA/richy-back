import { Controller, Get, INestApplication, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { configureApp } from '../src/app.setup';

@Controller('probe')
class ProbeController {
  @Get()
  ping(): { ok: boolean } {
    return { ok: true };
  }
}

/**
 * Builds the HTTP surface exactly as `main.ts` does (`configureApp`) for a
 * given Swagger decision, so the exposure policy for both `/api/docs` and the
 * OpenAPI JSON document is asserted at HTTP level (Phase 10.6, F-1).
 */
async function createApp(env: string, swaggerEnabled: boolean): Promise<INestApplication> {
  @Module({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        cache: true,
        load: [
          () => ({
            app: { env, name: 'richkris-api', version: '0.1.0-test', port: 0 },
            http: {
              apiPrefix: 'api/v1',
              corsOrigins: ['http://localhost:3000'],
              bodyLimit: '1mb',
            },
            swagger: { enabled: swaggerEnabled, path: 'api/docs' },
            rateLimit: { trustProxy: false, ttlMs: 60_000, limit: 1000 },
          }),
        ],
      }),
    ],
    controllers: [ProbeController],
  })
  class SwaggerPolicyModule {}

  const moduleRef = await Test.createTestingModule({ imports: [SwaggerPolicyModule] }).compile();
  const app = moduleRef.createNestApplication({ bodyParser: false });
  configureApp(app);
  await app.init();
  return app;
}

describe('Swagger exposure policy (e2e)', () => {
  let disabled: INestApplication;
  let enabled: INestApplication;

  beforeAll(async () => {
    disabled = await createApp('production', false);
    enabled = await createApp('production', true);
  });

  afterAll(async () => {
    await disabled.close();
    await enabled.close();
  });

  it('serves neither the UI nor the JSON document when Swagger is disabled', async () => {
    await request(disabled.getHttpServer()).get('/api/docs').expect(404);
    await request(disabled.getHttpServer()).get('/api/docs-json').expect(404);
  });

  it('keeps the ordinary API routes working while Swagger is disabled', async () => {
    await request(disabled.getHttpServer()).get('/api/v1/probe').expect(200);
  });

  it('serves the UI and the JSON document only when explicitly enabled', async () => {
    const ui = await request(enabled.getHttpServer()).get('/api/docs').expect(200);
    expect(ui.text).toContain('swagger-ui');
    const json = await request(enabled.getHttpServer()).get('/api/docs-json').expect(200);
    expect(json.body.openapi).toBeDefined();
  });
});