import type { Connection, Model } from 'mongoose';
import { bootstrapIndexes, IndexBootstrapError } from './index-bootstrap.util';

interface FakeModel {
  modelName: string;
  collection: { name: string };
  schema: { indexes: () => unknown[] };
  createIndexes: jest.Mock;
  syncIndexes: jest.Mock;
  dropIndexes: jest.Mock;
  on: jest.Mock;
  removeListener: jest.Mock;
}

const fakeModel = (name: string, indexCount: number, createIndexes?: jest.Mock): FakeModel => ({
  modelName: name,
  collection: { name: `${name.toLowerCase()}s` },
  schema: { indexes: () => Array.from({ length: indexCount }, () => [{ field: 1 }, {}]) },
  createIndexes: createIndexes ?? jest.fn().mockResolvedValue(['index_1']),
  syncIndexes: jest.fn(),
  dropIndexes: jest.fn(),
  on: jest.fn(),
  removeListener: jest.fn(),
});

const connectionWith = (...models: FakeModel[]): Connection =>
  ({ models: Object.fromEntries(models.map((model) => [model.modelName, model])) }) as unknown as Connection;

describe('bootstrapIndexes (M-2)', () => {
  it('ensures the declared indexes of every registered model', async () => {
    const wallet = fakeModel('WalletTransaction', 7);
    const member = fakeModel('Member', 8);

    const report = await bootstrapIndexes(connectionWith(wallet, member));

    expect(wallet.createIndexes).toHaveBeenCalledTimes(1);
    expect(member.createIndexes).toHaveBeenCalledTimes(1);
    expect(report.totalIndexes).toBe(15);
    expect(report.collections).toEqual([
      { model: 'WalletTransaction', collection: 'wallettransactions', declaredIndexes: 7 },
      { model: 'Member', collection: 'members', declaredIndexes: 8 },
    ]);
  });

  it('skips models that declare no indexes', async () => {
    const audit = fakeModel('Audit', 0);

    const report = await bootstrapIndexes(connectionWith(audit));

    expect(audit.createIndexes).not.toHaveBeenCalled();
    expect(report).toEqual({ collections: [], totalIndexes: 0 });
  });

  it('is non-destructive: never syncs or drops indexes', async () => {
    const wallet = fakeModel('WalletTransaction', 2);

    await bootstrapIndexes(connectionWith(wallet));

    expect(wallet.syncIndexes).not.toHaveBeenCalled();
    expect(wallet.dropIndexes).not.toHaveBeenCalled();
    expect(wallet.createIndexes).toHaveBeenCalledWith();
  });

  it('attaches and removes a temporary model error listener around the build', async () => {
    const wallet = fakeModel('WalletTransaction', 1);

    await bootstrapIndexes(connectionWith(wallet));

    expect(wallet.on).toHaveBeenCalledWith('error', expect.any(Function));
    expect(wallet.removeListener).toHaveBeenCalledWith('error', expect.any(Function));
    const attached = wallet.on.mock.calls[0][1] as (error: Error) => void;
    expect(() => attached(new Error('index build failed'))).not.toThrow();
  });

  it('attempts every model and reports all failures together', async () => {
    const failing = fakeModel('WalletTransaction', 2, jest.fn().mockRejectedValue(new Error('duplicate key')));
    const healthy = fakeModel('Member', 3);

    const attempt = bootstrapIndexes(connectionWith(failing, healthy));

    await expect(attempt).rejects.toBeInstanceOf(IndexBootstrapError);
    await expect(bootstrapIndexes(connectionWith(failing, healthy))).rejects.toThrow(
      /WalletTransaction \(duplicate key\)/,
    );
    expect(healthy.createIndexes).toHaveBeenCalled();
    expect(failing.removeListener).toHaveBeenCalled();
  });

  it('tolerates a connection without registered models', async () => {
    await expect(bootstrapIndexes({} as unknown as Connection)).resolves.toEqual({
      collections: [],
      totalIndexes: 0,
    });
  });
});