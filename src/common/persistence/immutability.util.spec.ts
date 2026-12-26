import { Schema } from 'mongoose';
import {
  applyAppendOnlyImmutability,
  assertMutationAllowed,
  type ImmutabilityOptions,
} from './immutability.util';

const appendOnly: ImmutabilityOptions = {
  collection: 'ledger_spec',
  entity: 'ledger entry',
};

const withTransitions: ImmutabilityOptions = {
  collection: 'entry_spec',
  entity: 'financial entry',
  transitionFields: ['status', 'approvedBy', 'approvedAt'],
};

describe('append-only immutability policy', () => {
 it('tolerates the timestamps and $setOnInsert paths Mongoose adds itself', () => {
 expect(() =>
 assertMutationAllowed(withTransitions, 'findOneAndUpdate', {
 $set: { status: 'APPROVED', updatedAt: new Date() },
 $setOnInsert: { createdAt: new Date() },
 }),
 ).not.toThrow();
 // A path written by `$set` still has to be whitelisted, even if the same
 // path is also offered through `$setOnInsert`.
 expect(() =>
 assertMutationAllowed(withTransitions, 'findOneAndUpdate', {
 $set: { amountMinor: 1 },
 $setOnInsert: { amountMinor: 1 },
 }),
 ).toThrow(/IMMUTABLE_RECORD/);
 });

  it('rejects every update when no transition fields are configured', () => {
    expect(() =>
      assertMutationAllowed(appendOnly, 'updateOne', { $set: { amountMinor: 1 } }),
    ).toThrow(/IMMUTABLE_RECORD/);
    expect(() => assertMutationAllowed(appendOnly, 'deleteOne', undefined)).toThrow(
      /IMMUTABLE_RECORD/,
    );
    expect(() => assertMutationAllowed(appendOnly, 'findOneAndUpdate', {})).toThrow(
      /IMMUTABLE_RECORD/,
    );
  });

  it('allows $set of whitelisted transition fields only', () => {
    expect(() =>
      assertMutationAllowed(withTransitions, 'findOneAndUpdate', {
        $set: { status: 'APPROVED', approvedBy: 'RK1', approvedAt: new Date() },
      }),
    ).not.toThrow();
    expect(() =>
      assertMutationAllowed(withTransitions, 'updateOne', { $unset: { approvedBy: '' } }),
    ).not.toThrow();
  });

  it('rejects non-whitelisted fields, including when mixed with allowed ones', () => {
    expect(() =>
      assertMutationAllowed(withTransitions, 'updateOne', { $set: { amountMinor: 99 } }),
    ).toThrow(/IMMUTABLE_RECORD/);
    expect(() =>
      assertMutationAllowed(withTransitions, 'updateOne', {
        $set: { status: 'APPROVED', amountMinor: 1 },
      }),
    ).toThrow(/immutable field\(s\): amountMinor/);
    expect(() =>
      assertMutationAllowed(withTransitions, 'updateOne', {
        $set: { 'nested.amountMinor': 1 },
      }),
    ).toThrow(/IMMUTABLE_RECORD/);
  });

  it('rejects unsafe operators and replacement documents even with transitions', () => {
    expect(() =>
      assertMutationAllowed(withTransitions, 'updateOne', { $inc: { amountMinor: 1 } }),
    ).toThrow(/IMMUTABLE_RECORD/);
    expect(() =>
      assertMutationAllowed(withTransitions, 'updateOne', { $push: { history: 'x' } }),
    ).toThrow(/IMMUTABLE_RECORD/);
    expect(() =>
      assertMutationAllowed(withTransitions, 'replaceOne', { reference: 'X', amountMinor: 1 }),
    ).toThrow(/IMMUTABLE_RECORD/);
  });
});

describe('append-only immutability middleware wiring', () => {
  type HookMap = Map<string, Array<{ fn: (this: Record<string, unknown>, update?: unknown) => void }>>;

  function presOf(schema: Schema): HookMap {
    return (schema as unknown as { s: { hooks: { _pres: HookMap } } }).s.hooks._pres;
  }

  it('registers pre-hooks for every mutating operation and for save', () => {
    const schema = new Schema({ reference: String, amountMinor: Number });
    applyAppendOnlyImmutability(schema, withTransitions);

    expect([...presOf(schema).keys()]).toEqual(
      expect.arrayContaining([
        'updateOne',
        'updateMany',
        'findOneAndUpdate',
        'replaceOne',
        'deleteOne',
        'deleteMany',
        'bulkWrite',
        'save',
      ]),
    );
  });

  it('the registered update hook enforces the transition-field whitelist', () => {
    const schema = new Schema({ reference: String, amountMinor: Number, status: String });
    applyAppendOnlyImmutability(schema, withTransitions);

    const hook = presOf(schema).get('updateOne')?.[0]?.fn;
    expect(hook).toBeDefined();
 const query = (update: unknown) => ({ getUpdate: () => update });
 expect(() => hook?.call(query({ $set: { status: 'APPROVED' } }))).not.toThrow();
 expect(() => hook?.call(query({ $set: { amountMinor: 1 } }))).toThrow(/IMMUTABLE_RECORD/);
  });

 it('registers zero-arity query hooks so Kareem does not treat them as callback-style', () => {
 const schema = new Schema({ reference: String });
 applyAppendOnlyImmutability(schema, appendOnly);

 for (const operation of ['updateOne', 'updateMany', 'deleteOne', 'deleteMany', 'bulkWrite']) {
 const hook = presOf(schema).get(operation)?.[0]?.fn;
 expect(hook).toBeDefined();
 // A hook declaring parameters receives `next` as its first argument and
 // hangs the query unless `next()` is called, so the arity must stay 0.
 expect(hook?.length).toBe(0);
 }
 });

  it('blocks save() on an existing document but allows a new document', () => {
    const schema = new Schema({ reference: String, amountMinor: Number });
    applyAppendOnlyImmutability(schema, appendOnly);

    const saveHook = presOf(schema).get('save')?.[0]?.fn;
    expect(saveHook).toBeDefined();
    expect(() => saveHook?.call({ isNew: true })).not.toThrow();
    expect(() => saveHook?.call({ isNew: false })).toThrow(/IMMUTABLE_RECORD/);
  });
});