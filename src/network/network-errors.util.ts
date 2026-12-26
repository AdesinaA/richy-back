/** Structural guard for MongoDB duplicate-key (E11000) errors. */
export function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

/** Key pattern of a duplicate-key error (`{ parentRef: 1, side: 1 }`, …). */
export function duplicateKeyPattern(error: unknown): Record<string, unknown> {
  if (typeof error === 'object' && error !== null && 'keyPattern' in error) {
    return ((error as { keyPattern?: Record<string, unknown> }).keyPattern ?? {}) as Record<string, unknown>;
  }
  return {};
}

/** True when the duplicate key was raised by the binary slot uniqueness index. */
export function isPlacementSlotConflict(error: unknown): boolean {
  if (!isDuplicateKeyError(error)) {
    return false;
  }
  const pattern = duplicateKeyPattern(error);
  return pattern.parentRef !== undefined || pattern.side !== undefined;
}

/** True when the duplicate key came from a network relationship collection. */
export function isNetworkRelationshipConflict(error: unknown): boolean {
  if (!isDuplicateKeyError(error)) {
    return false;
  }
  const pattern = duplicateKeyPattern(error);
  return (
    pattern.parentRef !== undefined ||
    pattern.side !== undefined ||
    pattern.sponsorRef !== undefined ||
    pattern.memberRef !== undefined
  );
}

/**
 * True when the deployment cannot run multi-document transactions
 * (standalone `mongod`). Detected from the driver error code/message so no
 * topology inspection is required.
 */
export function isTransactionUnsupportedError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const candidate = error as { code?: unknown; codeName?: unknown; message?: unknown };
  if (candidate.code === 20 || candidate.codeName === 'IllegalOperation') {
    return true;
  }
  const message = typeof candidate.message === 'string' ? candidate.message : '';
  return /Transaction numbers are only allowed/i.test(message) || /does not support transactions/i.test(message);
}

/** True when the placement service reported a contested binary slot. */
export function isPlacementConflictError(error: unknown): boolean {
  if (isPlacementSlotConflict(error)) {
    return true;
  }
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'PLACEMENT_CONFLICT'
  );
}

/**
 * Retryable network conflict: a concurrent registration claimed the same
 * sponsor link or binary slot, so the enrolment can be re-planned from fresh
 * state.
 */
export function isRetryableNetworkConflict(error: unknown): boolean {
  return isPlacementConflictError(error) || isNetworkRelationshipConflict(error);
}