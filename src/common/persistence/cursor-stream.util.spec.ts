import { RECONCILIATION_BATCH_SIZE, streamInBatches } from './cursor-stream.util';

async function* source<T>(items: T[]): AsyncGenerator<T> {
  for (const item of items) yield item;
}

describe('streamInBatches', () => {
  it('groups items into full batches plus the trailing partial batch', async () => {
    const batches: number[][] = [];

    const count = await streamInBatches(source([1, 2, 3, 4, 5]), 2, (batch) => {
      batches.push(batch);
    });

    expect(count).toBe(3);
    expect(batches).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('never calls the consumer for an empty source', async () => {
    const onBatch = jest.fn();

    expect(await streamInBatches(source([]), 10, onBatch)).toBe(0);
    expect(onBatch).not.toHaveBeenCalled();
  });

  it('awaits an asynchronous consumer before reading the next batch', async () => {
    const order: string[] = [];

    await streamInBatches(source([1, 2, 3]), 1, async (batch) => {
      order.push(`start:${batch[0]}`);
      await Promise.resolve();
      order.push(`end:${batch[0]}`);
    });

    expect(order).toEqual(['start:1', 'end:1', 'start:2', 'end:2', 'start:3', 'end:3']);
  });

  it('propagates an error thrown while reading the cursor', async () => {
    async function* failing(): AsyncGenerator<number> {
      yield 1;
      throw new Error('connection lost');
    }

    await expect(streamInBatches(failing(), 10, () => undefined)).rejects.toThrow('connection lost');
  });

  it('propagates an error thrown by the consumer', async () => {
    await expect(
      streamInBatches(source([1, 2]), 1, () => {
        throw new Error('consumer failed');
      }),
    ).rejects.toThrow('consumer failed');
  });

  it('rejects an invalid batch size', async () => {
    await expect(streamInBatches(source([1]), 0, () => undefined)).rejects.toThrow(RangeError);
    await expect(streamInBatches(source([1]), 1.5, () => undefined)).rejects.toThrow(RangeError);
  });

  it('uses a bounded default batch size', () => {
    expect(RECONCILIATION_BATCH_SIZE).toBeGreaterThan(0);
    expect(RECONCILIATION_BATCH_SIZE).toBeLessThanOrEqual(1_000);
  });
});