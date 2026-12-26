import type { Connection } from 'mongoose';

/**
 * Index bootstrap (Phase 10.3, M-2).
 *
 * The application schemas declare every index (including the unique indexes
 * that are the concurrency and idempotency guarantees). With
 * `MONGODB_AUTO_INDEX=false` Mongoose does not build them at connection time,
 * so a deployment that disables auto-indexing must run this bootstrap to build
 * the declared indexes explicitly.
 *
 * Non-destructive by construction: it calls `Model.createIndexes()` (which
 * issues `createIndex` for each index declared on the schema) and never
 * `syncIndexes()`, `dropIndex` or `dropIndexes` — an operator-created index is
 * never removed and a strict index mismatch never drops data-bearing indexes.
 */

export interface ModelIndexBootstrapResult {
  model: string;
  collection: string;
  /** Number of schema-declared indexes ensured for this model. */
  declaredIndexes: number;
}

export interface IndexBootstrapReport {
  collections: ModelIndexBootstrapResult[];
  totalIndexes: number;
}

export interface IndexBootstrapFailure {
  model: string;
  message: string;
}

export class IndexBootstrapError extends Error {
  constructor(readonly failures: IndexBootstrapFailure[]) {
    super(
      `Index bootstrap failed for ${failures.length} collection(s): ${failures
        .map((failure) => `${failure.model} (${failure.message})`)
        .join('; ')}`,
    );
    this.name = 'IndexBootstrapError';
  }
}

type ErrorEventEmitter = {
  on?: (event: 'error', listener: (error: Error) => void) => unknown;
  removeListener?: (event: 'error', listener: (error: Error) => void) => unknown;
};

type RegisteredModel = Connection['models'][string];

/**
 * Ensures every schema-declared index of every registered model exists.
 * Models without declared indexes are skipped. All models are attempted; the
 * call rejects with `IndexBootstrapError` after the pass if any model failed so
 * an operator sees every problem in one run.
 */
export async function bootstrapIndexes(connection: Connection): Promise<IndexBootstrapReport> {
  const models = Object.values(connection.models ?? {}) as RegisteredModel[];
  const collections: ModelIndexBootstrapResult[] = [];
  const failures: IndexBootstrapFailure[] = [];

  for (const model of models) {
    const declared = model.schema?.indexes?.() ?? [];
    if (declared.length === 0) continue;

    const emitter = model as unknown as ErrorEventEmitter;
    // Mongoose re-emits a failed index build as a model `error` event; without
    // a listener that would crash the process before our rejection is handled.
    const onError = (): void => undefined;
    emitter.on?.('error', onError);
    try {
      await model.createIndexes();
      collections.push({
        model: model.modelName,
        collection: model.collection?.name ?? model.modelName,
        declaredIndexes: declared.length,
      });
    } catch (error) {
      failures.push({ model: model.modelName, message: (error as Error).message });
    } finally {
      emitter.removeListener?.('error', onError);
    }
  }

  if (failures.length > 0) {
    throw new IndexBootstrapError(failures);
  }

  return {
    collections,
    totalIndexes: collections.reduce((sum, entry) => sum + entry.declaredIndexes, 0),
  };
}