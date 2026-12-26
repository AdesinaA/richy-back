import { Test } from '@nestjs/testing';
import mongoose from 'mongoose';

const baseline = { ...process.env };

describe('Database connection failure handling (e2e)', () => {
  beforeAll(() => {
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27099/richkris_unreachable';
    process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS = '200';
    process.env.MONGODB_RETRY_ATTEMPTS = '0';
    process.env.MONGODB_RETRY_DELAY_MS = '100';
  });

  afterAll(() => {
    process.env.MONGODB_URI = baseline.MONGODB_URI;
    process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS = baseline.MONGODB_SERVER_SELECTION_TIMEOUT_MS;
    process.env.MONGODB_RETRY_ATTEMPTS = baseline.MONGODB_RETRY_ATTEMPTS;
    process.env.MONGODB_RETRY_DELAY_MS = baseline.MONGODB_RETRY_DELAY_MS;
  });

  it('prevents startup when MongoDB cannot be reached and retries are exhausted', async () => {
    const bootstrap = async (): Promise<void> => {
      const { AppModule } = await import('../src/app.module');
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
      await moduleRef.init();
      await moduleRef.close();
    };

    await expect(bootstrap()).rejects.toThrow(/ECONNREFUSED|connect|Server selection/i);
  });

  it('fails a raw Mongoose connection within the configured selection timeout', async () => {
    const startedAt = Date.now();
    const attempt = mongoose
      .createConnection('mongodb://127.0.0.1:27099/richkris_unreachable', {
        serverSelectionTimeoutMS: 200,
      })
      .asPromise();

    await expect(attempt).rejects.toThrow();
    expect(Date.now() - startedAt).toBeLessThan(5_000);
  });
});