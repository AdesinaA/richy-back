import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Per-request audit context (Phase 10.2).
 *
 * The HTTP request id is stored in an `AsyncLocalStorage` store by the
 * `RequestIdInterceptor`, so any service deeper in the call stack can attach
 * the same correlation id to its persisted audit events without threading a
 * parameter through every signature.
 */
export interface AuditRequestContext {
  correlationId?: string;
}

const storage = new AsyncLocalStorage<AuditRequestContext>();

/** Runs `callback` with the given audit context bound to the async scope. */
export function runWithAuditContext<T>(context: AuditRequestContext, callback: () => T): T {
  return storage.run(context, callback);
}

/** Correlation id of the current request, when one is bound. */
export function currentCorrelationId(): string | null {
  const correlationId = storage.getStore()?.correlationId;
  return typeof correlationId === 'string' && correlationId.length > 0 ? correlationId : null;
}