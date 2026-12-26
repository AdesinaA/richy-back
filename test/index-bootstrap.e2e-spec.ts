import { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { getStorageToken } from '@nestjs/throttler';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import type { Connection } from 'mongoose';
import { configureApp } from '../src/app.setup';
import { bootstrapIndexes } from '../src/database/index-bootstrap.util';

jest.setTimeout(180_000);

const uniqueIndexNames = async (connection: Connection, collection: string): Promise<string[]> => {
  const indexes = await connection.collection(collection).indexes();
  return indexes.map((index) => String(index.name));
};

/**
 * Phase 10.3 — M-2: index bootstrap command. With `MONGODB_AUTO_INDEX=false`
 * the application leaves the unique indexes uncreated; `bootstrapIndexes`
 * (the function behind `npm run db:indexes`) must create every schema-declared
 * index without ever dropping an existing one.
 */
describe('Index bootstrap (e2e, M-2)', () => {
  let app: INestApplication;
  let mongo: MongoMemoryReplSet;
  let connection: Connection;

  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    process.env.MONGODB_URI = mongo.getUri('richkris_index_bootstrap_test');
    process.env.MONGODB_AUTO_INDEX = 'false';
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
    delete process.env.MONGODB_AUTO_INDEX;
  });

  it('leaves the declared unique indexes uncreated when auto-index is disabled', async () => {
    // Reproduces the original M-2 risk: the app starts fine, but the unique
    // guarantees on financial collections do not exist yet.
    await connection.collection('wallet_transactions').insertOne({
      reference: 'WT-IDX-BOOT-1',
      idempotencyKey: 'IDEM-BOOT-1',
      sourceType: 'ADJUSTMENT',
      sourceReference: 'SRC-BOOT-1',
      type: 'ADMIN_CREDIT',
    });

    expect(await uniqueIndexNames(connection, 'wallet_transactions')).not.toContain(
      'uniq_public_wallet_transaction_reference',
    );
  });

  it('creates the declared indexes, including the unique ones', async () => {
    const report = await bootstrapIndexes(connection);

    expect(report.collections.length).toBeGreaterThan(0);
    expect(report.totalIndexes).toBeGreaterThan(100);
    const walletIndexes = await uniqueIndexNames(connection, 'wallet_transactions');
    expect(walletIndexes).toContain('uniq_public_wallet_transaction_reference');
    expect(walletIndexes).toContain('uniq_wallet_transaction_idempotency');
    expect(walletIndexes).toContain('wallet_transaction_wallet_recent');
  });

  it('enforces a unique financial index after the bootstrap', async () => {
    const collection = connection.collection('wallet_transactions');
    await expect(
      collection.insertOne({
        reference: 'WT-IDX-BOOT-1',
        idempotencyKey: 'IDEM-BOOT-2',
        sourceType: 'ADJUSTMENT',
        sourceReference: 'SRC-BOOT-2',
        type: 'ADMIN_CREDIT',
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('is idempotent and never drops an operator-created index', async () => {
    await connection.collection('wallet_transactions').createIndex({ custom: 1 }, { name: 'ops_custom_index' });

    const first = await bootstrapIndexes(connection);
    const second = await bootstrapIndexes(connection);

    expect(second.totalIndexes).toBe(first.totalIndexes);
    const names = await uniqueIndexNames(connection, 'wallet_transactions');
    expect(names).toContain('ops_custom_index');
    expect(names).toContain('uniq_public_wallet_transaction_reference');
  });
});