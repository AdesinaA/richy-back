/**
 * Cursor streaming helper (Phase 10.3, M-4).
 *
 * Administrative reconciliation reports used to load whole collections into
 * memory (`find({})`). They now iterate a Mongoose cursor in fixed-size
 * batches so memory stays bounded by the batch size instead of the collection
 * size. Nothing is written: this helper only groups streamed documents.
 */

/** Batch size used by the accounting reconciliation scans. */
export const RECONCILIATION_BATCH_SIZE = 200;

/**
 * Drains an async iterable (e.g. a Mongoose cursor) in batches and awaits the
 * consumer for each batch. Returns the number of batches processed. An error
 * thrown by the source or the consumer rejects; callers decide how to report
 * an interrupted scan.
 */
export async function streamInBatches<T>(
  source: AsyncIterable<T>,
  batchSize: number,
  onBatch: (batch: T[]) => void | Promise<void>,
): Promise<number> {
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new RangeError('batchSize must be a positive integer');
  }

  let batches = 0;
  let batch: T[] = [];
  for await (const item of source) {
    batch.push(item);
    if (batch.length < batchSize) continue;
    await onBatch(batch);
    batches += 1;
    batch = [];
  }
  if (batch.length > 0) {
    await onBatch(batch);
    batches += 1;
  }
  return batches;
}