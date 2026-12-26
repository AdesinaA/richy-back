import {
  isDuplicateKeyError,
  isNetworkRelationshipConflict,
  isPlacementConflictError,
  isPlacementSlotConflict,
  isRetryableNetworkConflict,
  isTransactionUnsupportedError,
} from './network-errors.util';

const duplicate = (keyPattern: Record<string, unknown>) => ({ code: 11000, keyPattern });

describe('network-errors.util', () => {
  it('classifies duplicate key errors by collection and index', () => {
    expect(isDuplicateKeyError(duplicate({ email: 1 }))).toBe(true);
    expect(isDuplicateKeyError(new Error('boom'))).toBe(false);

    expect(isPlacementSlotConflict(duplicate({ parentRef: 1, side: 1 }))).toBe(true);
    expect(isPlacementSlotConflict(duplicate({ memberRef: 1 }))).toBe(false);

    expect(isNetworkRelationshipConflict(duplicate({ memberRef: 1 }))).toBe(true);
    expect(isNetworkRelationshipConflict(duplicate({ sponsorRef: 1 }))).toBe(true);
    expect(isNetworkRelationshipConflict(duplicate({ email: 1 }))).toBe(false);
    expect(isNetworkRelationshipConflict(duplicate({ memberId: 1 }))).toBe(false);
  });

  it('treats the placement conflict exception as retryable', () => {
    const conflict = { code: 'PLACEMENT_CONFLICT' };
    expect(isPlacementConflictError(conflict)).toBe(true);
    expect(isRetryableNetworkConflict(conflict)).toBe(true);
    expect(isRetryableNetworkConflict(duplicate({ parentRef: 1, side: 1 }))).toBe(true);
    expect(isRetryableNetworkConflict({ code: 'EMAIL_IN_USE' })).toBe(false);
  });

  it('detects deployments without transaction support', () => {
    expect(isTransactionUnsupportedError({ code: 20 })).toBe(true);
    expect(isTransactionUnsupportedError({ codeName: 'IllegalOperation' })).toBe(true);
    expect(
      isTransactionUnsupportedError(new Error('Transaction numbers are only allowed on a replica set member or mongos')),
    ).toBe(true);
    expect(isTransactionUnsupportedError(new Error('some other failure'))).toBe(false);
    expect(isTransactionUnsupportedError(null)).toBe(false);
  });
});