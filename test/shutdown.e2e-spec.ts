import { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { getStorageToken } from '@nestjs/throttler';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { configureApp } from '../src/app.setup';

jest.setTimeout(180_000);

/**
 * Phase 10.3 — M-7: graceful shutdown smoke test. Nest's Mongoose module
 * implements `onApplicationShutdown` and closes the connection when
 * `app.close()` runs (triggered by the SIGTERM/SIGINT hooks registered by
 * `app.enableShutdownHooks()` in `main.ts`). This proves the close path
 * resolves promptly against a real connection and leaves it closed, and that
 * the readiness probe answers 200 while the connection is usable.
 */
describe('Graceful shutdown and readiness (e2e, M-7)', () => {
  let app: INestApplication | undefined;
  let mongo: MongoMemoryReplSet;
  let connection: Connection;

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    process.env.MONGODB_URI = mongo.getUri('richkris_shutdown_test');
    process.env.MONGODB_RETRY_ATTEMPTS = '0';

    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(getStorageToken())
      .useValue({
        increment: async () => ({ totalHits: 1, timeToExpire: 60, isBlocked: false, timeToBlockExpire: 0 }),
      })
      .compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    configureApp(app);
    await app.init();

    connection = app.get<Connection>(getConnectionToken());
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.stop();
  });

  it('reports ready while the database connection is open', async () => {
    expect(connection.readyState).toBe(1);

    const response = await request(app!.getHttpServer()).get('/api/v1/health/ready').expect(200);

    expect(response.body.data).toMatchObject({
      status: 'ready',
      database: { status: 'connected' },
    });
  });

  it('closes the Mongoose connection on application shutdown without hanging', async () => {
    const startedAt = Date.now();

    const outcome = await Promise.race([
      app!.close().then(() => 'closed'),
      new Promise<string>((resolve) => setTimeout(() => resolve('timeout'), 15_000)),
    ]);
    app = undefined;

    expect(outcome).toBe('closed');
    expect(Date.now() - startedAt).toBeLessThan(15_000);
    expect(connection.readyState).toBe(0);
  });
});