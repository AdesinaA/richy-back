import {
  COMMISSION_TRANSITIONS,
  CommissionSkipReason,
  CommissionStatus,
  canTransitionCommission,
  isTerminalCommissionStatus,
} from './commission-status.enum';

describe('commission ledger transitions', () => {
  it('allows PENDING to move to APPROVED or REVERSED only', () => {
    expect(COMMISSION_TRANSITIONS[CommissionStatus.Pending]).toEqual([
      CommissionStatus.Approved,
      CommissionStatus.Reversed,
    ]);
    expect(canTransitionCommission(CommissionStatus.Pending, CommissionStatus.Approved)).toBe(true);
  });

  it('never allows a commission to be paid directly from PENDING', () => {
    expect(canTransitionCommission(CommissionStatus.Pending, CommissionStatus.Paid)).toBe(false);
  });

  it('allows APPROVED to move to PAID or be reversed', () => {
    expect(canTransitionCommission(CommissionStatus.Approved, CommissionStatus.Paid)).toBe(true);
    expect(canTransitionCommission(CommissionStatus.Approved, CommissionStatus.Reversed)).toBe(true);
    expect(canTransitionCommission(CommissionStatus.Approved, CommissionStatus.Pending)).toBe(false);
  });

  it('only allows a PAID commission to leave via an audited reversal', () => {
    expect(COMMISSION_TRANSITIONS[CommissionStatus.Paid]).toEqual([CommissionStatus.Reversed]);
    for (const target of [CommissionStatus.Pending, CommissionStatus.Approved, CommissionStatus.Paid]) {
      expect(canTransitionCommission(CommissionStatus.Paid, target)).toBe(false);
    }
  });

  it('treats REVERSED as terminal', () => {
    expect(isTerminalCommissionStatus(CommissionStatus.Reversed)).toBe(true);
    for (const target of Object.values(CommissionStatus)) {
      expect(canTransitionCommission(CommissionStatus.Reversed, target)).toBe(false);
    }
  });

  it('exposes machine readable skip reasons for generations without a commission', () => {
    expect(Object.values(CommissionSkipReason)).toEqual(
      expect.arrayContaining([
        'NO_SPONSOR',
        'SPONSOR_INELIGIBLE',
        'CYCLIC_GENEALOGY',
        'DUPLICATE_GENERATION',
        'AGGREGATE_CAP_REACHED',
        'RATE_NOT_CONFIGURED',
        'ROUNDING_ZERO',
      ]),
    );
  });
});