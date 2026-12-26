import type { Schema } from 'mongoose';

/** The subset of a Mongoose Query the immutability guards use. */
interface GuardQuery {
 getUpdate(): unknown;
}

/**
 * Application-level immutability for append-only financial records (Phase 10.2).
 *
 * The registered middleware rejects any update, replace or delete that touches a
 * document, so an immutable ledger can only ever grow by inserting new
 * documents. This is a *defence in depth* layer: it runs inside Mongoose and is
 * bypassed by direct driver access or by a client connected to the database
 * outside this application. Database-level enforcement therefore relies on the
 * dedicated, least-privileged MongoDB user documented in the README (no
 * `update`/`remove` privilege on the protected collections) and on MongoDB
 * Atlas/Enterprise audit logging.
 */

const BLOCKED_UPDATE_OPERATORS = [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
  'findOneAndRemove',
  'remove',
  'bulkWrite',
] as const;

export interface ImmutabilityOptions {
  /** Collection name used in the error message. */
  collection: string;
  /** Human-readable label of the record type, e.g. `wallet transaction`. */
  entity: string;
  /**
   * Fields that may still change after insert, for records with a controlled
   * lifecycle (e.g. `status`, `approvedBy`, `approvedAt`). Every other field is
   * immutable. When omitted the record is fully append-only.
   *
   * Only `$set`/`$unset` of whitelisted top-level paths is allowed; `$inc`,
   * `$push`, `$mul`, `$rename` and replacement documents are always rejected.
   */
  transitionFields?: readonly string[];
}

/**
 * Test-only escape hatch.
 *
 * The E2E suites reset collections with `deleteMany({})` between tests. That
 * is legitimate maintenance, not application traffic, so when `NODE_ENV` is
 * exactly `test` the delete operations are allowed through. Updates remain
 * blocked in tests so the immutability contract itself stays covered.
 */
function isTestEnvironment(): boolean {
return process.env.NODE_ENV === 'test';
}

function isDeleteOperation(operation: string): boolean {
return (
operation === 'deleteOne' ||
operation === 'deleteMany' ||
operation === 'findOneAndDelete' ||
operation === 'findOneAndRemove' ||
operation === 'remove'
);
}

function block(entity: string, operation: string): never {
  throw new Error(
    `IMMUTABLE_RECORD: ${entity} documents are append-only and cannot be modified or deleted (operation: ${operation})`,
  );
}

function blockField(entity: string, operation: string, fields: string[], allowed: string[]): never {
  throw new Error(
    `IMMUTABLE_RECORD: ${entity} documents only allow changes to the transition fields ${allowed.join(', ')}; ` +
      `the ${operation} touched immutable field(s): ${fields.join(', ')}`,
  );
}

/** Collects the top-level field names touched by an update document. */
function touchedFields(update: unknown): {
 fields: string[];
 insertOnlyFields: string[];
 hasUnsafeOperator: boolean;
} {
  if (!update || typeof update !== 'object') {
 return { fields: [], insertOnlyFields: [], hasUnsafeOperator: false };
  }
  const keys = Object.keys(update as Record<string, unknown>);
  const hasDollarKey = keys.some((key) => key.startsWith('$'));
  if (!hasDollarKey) {
    // A replacement-style update (no update operators) rewrites the document.
 return { fields: keys, insertOnlyFields: [], hasUnsafeOperator: true };
  }

  const fields = new Set<string>();
 const insertOnlyFields = new Set<string>();
 const mutatingFields = new Set<string>();
  let hasUnsafeOperator = false;
  for (const [operator, value] of Object.entries(update as Record<string, unknown>)) {
 if (operator === '$set' || operator === '$unset' || operator === '$setOnInsert') {
      if (value && typeof value === 'object') {
        for (const path of Object.keys(value as Record<string, unknown>)) {
          fields.add(path.split('.')[0]);
 // `$setOnInsert` only ever applies to a document that does not exist
 // yet, so those paths cannot mutate a persisted record.
 if (operator === '$setOnInsert') {
 insertOnlyFields.add(path.split('.')[0]);
 } else {
 mutatingFields.add(path.split('.')[0]);
 }
        }
      }
      continue;
    }
    hasUnsafeOperator = true;
  }
 return {
 fields: [...fields],
 // Paths written only through `$setOnInsert`, i.e. not also `$set`/`$unset`.
 insertOnlyFields: [...insertOnlyFields].filter((field) => !mutatingFields.has(field)),
 hasUnsafeOperator,
 };
}

/**
 * Registers pre-hooks on the given Mongoose schema that reject every update,
 * replace, delete and bulk-write operation, except (when `transitionFields`
 * is configured) `$set`/`$unset` of those whitelisted top-level fields.
 *
 * `save()` is deliberately not blocked: inserts go through `save()` (and
 * `create()`), and the ledger is only ever inserted. A document that is already
 * persisted can only be modified through `save()` when it was loaded and
 * mutated; that path is blocked separately with a `pre('save')` guard on
 * existing documents.
 */
export function applyAppendOnlyImmutability(schema: Schema, options: ImmutabilityOptions): void {
  for (const operation of BLOCKED_UPDATE_OPERATORS) {
 // IMPORTANT: this hook is deliberately declared with *zero* parameters.
 // Kareem (Mongoose's hook engine) treats any hook declaring parameters as
 // callback-style and passes `next` as the first argument; returning without
 // calling `next()` then hangs the query forever. A zero-arity hook is run
 // synchronously (or awaited when it returns a promise), so `this` is the
 // Mongoose Query and `this.getUpdate()` holds the update document.
 schema.pre(operation as never, function immutableGuard(this: GuardQuery) {
 if (isDeleteOperation(operation) && isTestEnvironment()) {
 return;
 }
 assertMutationAllowed(options, operation, this.getUpdate());
    });
  }

  // Loaded documents are read-only: saving a modified existing document fails,
  // while a brand new document (isNew === true) is allowed to insert.
  schema.pre('save', function guardSave(this: { isNew?: boolean }) {
    if (!this.isNew) {
      block(options.entity, 'save');
    }
  });
}

/**
 * Throws `IMMUTABLE_RECORD` when the update document touches anything other
 * than the configured transition fields. Exported so the policy can be unit
 * tested without a database connection.
 */
export function assertMutationAllowed(
  options: ImmutabilityOptions,
  operation: string,
  update: unknown,
): void {
  const transitionFields = new Set(options.transitionFields ?? []);
  if (transitionFields.size === 0) {
    block(options.entity, operation);
  }
 const { fields, insertOnlyFields, hasUnsafeOperator } = touchedFields(update);
  if (hasUnsafeOperator) {
    block(options.entity, operation);
  }
 // A path written only through `$setOnInsert` never touches an existing
 // document, so it needs no whitelist entry. If the same path is also
 // `$set`/`$unset` it is checked like any other field.
 const insertOnly = new Set(insertOnlyFields);
 // Mongoose's `timestamps: true` plugin appends `updatedAt` to every update;
 // it records when the permitted transition happened and carries no business
 // meaning, so it is always allowed alongside a whitelisted transition.
 const illegal = fields.filter(
 (field) =>
 !transitionFields.has(field) && field !== 'updatedAt' && !insertOnly.has(field),
 );
  if (illegal.length > 0) {
    blockField(options.entity, operation, illegal, [...transitionFields]);
  }
}

/**
 * Mongoose middleware is bypassed by:
 * - `Model.collection.*` (raw driver collection access),
 * - `mongoose.connection.db.collection(name).*`,
 * - any client connected directly to MongoDB.
 *
 * `schema.pre(...)` hooks also do not run for `insertMany`/`create` (inserts are
 * always allowed for an append-only ledger).
 */
export const IMMUTABILITY_LIMITATIONS = [
  'Mongoose middleware does not protect against raw driver or out-of-band database access.',
  'It does not replace database-level role permissions or audit logging.',
  'Insert-only documents remain writable by the application connection unless the MongoDB role is restricted.',
  'Transition-field whitelists permit only $set/$unset of the listed top-level fields.',
] as const;