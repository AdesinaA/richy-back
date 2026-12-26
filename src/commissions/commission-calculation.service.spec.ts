import { Types } from 'mongoose';
import { AccountStatus } from '../common/enums/account-status.enum';
import { MembershipPaymentStatus } from '../payments/enums/membership-payment-status.enum';
import { CommissionCalculationService } from './commission-calculation.service';
import { CommissionSkipReason } from './enums/commission-status.enum';
import type { CommissionRuleDocument } from './schemas/commission-rule.schema';

interface FakeMember {
  _id: Types.ObjectId;
  memberId: string;
  status: AccountStatus;
  membershipPaymentStatus: MembershipPaymentStatus;
}

const objectId = (): Types.ObjectId => new Types.ObjectId();

const makeMember = (
  memberId: string,
  overrides: Partial<FakeMember> = {},
): FakeMember => ({
  _id: objectId(),
  memberId,
  status: AccountStatus.Active,
  membershipPaymentStatus: MembershipPaymentStatus.Paid,
  ...overrides,
});

const makeRule = (overrides: Partial<CommissionRuleDocument> = {}): CommissionRuleDocument =>
  ({
    versionId: 'CR-1',
    versionNumber: 1,
    currency: 'USD',
    rates: [
      { generation: 1, rateBps: 1000 },
      { generation: 2, rateBps: 500 },
      { generation: 3, rateBps: 500 },
      { generation: 4, rateBps: 100 },
    ],
    maxGeneration: 13,
    maxAggregateBps: 3000,
    ...overrides,
  }) as unknown as CommissionRuleDocument;

/**
 * Builds a sponsor chain: `chain[0]` is the direct sponsor of the investor
 * (generation 1), `chain[1]` generation 2, and so on. A missing entry means
 * the chain ends there.
 */
const buildService = (chain: FakeMember[], investorId: Types.ObjectId) => {
  const links = new Map<string, { sponsorRef: Types.ObjectId; sponsorPublicId: string }>();
  let previous = String(investorId);
  for (const member of chain) {
    links.set(previous, { sponsorRef: member._id, sponsorPublicId: member.memberId });
    previous = String(member._id);
  }

  const genealogy = {
    getActiveLink: jest.fn(async (memberInternalId: string) => links.get(memberInternalId) ?? null),
  };
  const membersById = new Map<string, FakeMember>(chain.map((member) => [String(member._id), member]));
  const members = {
    findById: jest.fn(async (memberId: string) => membersById.get(memberId) ?? null),
  };

  const service = new CommissionCalculationService(
    genealogy as never,
    members as never,
  );
  return { service, links };
};

describe('CommissionCalculationService', () => {
  it('pays generation 1 at 10%, 2 at 5%, 3 at 5% and 4 onward at 1% of the original amount', async () => {
    const investorId = objectId();
    const chain = [makeMember('RK1'), makeMember('RK2'), makeMember('RK3'), makeMember('RK4'), makeMember('RK5')];
    const { service } = buildService(chain, investorId);

    const result = await service.calculate({
      investorRef: investorId,
      amountMinor: 25_000,
      currency: 'USD',
      rule: makeRule(),
    });

    expect(result.entries.map((entry) => [entry.generation, entry.rateBps, entry.commissionAmountMinor])).toEqual([
      [1, 1000, 2_500],
      [2, 500, 1_250],
      [3, 500, 1_250],
      [4, 100, 250],
      [5, 100, 250],
    ]);
    expect(result.aggregateCommissionMinor).toBe(5_500);
    expect(result.aggregateCapMinor).toBe(7_500);
    expect(result.remainingCapMinor).toBe(2_000);
    expect(result.generationsTraversed).toBe(5);
    expect(result.originalAmountMinor).toBe(25_000);
    expect(result.entries.map((entry) => entry.beneficiaryMemberId)).toEqual(['RK1', 'RK2', 'RK3', 'RK4', 'RK5']);
  });

  it('uses the original investment amount for every generation, never another commission', async () => {
    const investorId = objectId();
    const chain = [makeMember('RK1'), makeMember('RK2')];
    const { service } = buildService(chain, investorId);

    const result = await service.calculate({
      investorRef: investorId,
      amountMinor: 100_000,
      currency: 'USD',
      rule: makeRule(),
    });

    // 5% of 100000.00, not 5% of generation one's 10000.00 commission.
    expect(result.entries[1].commissionAmountMinor).toBe(5_000);
  });

  it('caps the aggregate at 30% and pays nothing beyond generation 13', async () => {
    const investorId = objectId();
    const chain = Array.from({ length: 16 }, (_value, index) => makeMember(`RK${index + 1}`));
    const { service } = buildService(chain, investorId);

    const result = await service.calculate({
      investorRef: investorId,
      amountMinor: 25_000,
      currency: 'USD',
      rule: makeRule(),
    });

    expect(result.aggregateCommissionMinor).toBe(7_500);
    expect(result.remainingCapMinor).toBe(0);
    expect(result.entries).toHaveLength(13);
    expect(result.entries.every((entry) => entry.generation <= 13)).toBe(true);
    // The 30% cap is exhausted by generation 13, so generation 14 is paid nothing.
    expect(result.skipped).toEqual([]);
  });

  it('stops the chain when a sponsor is missing and never reroutes or compresses generations', async () => {
    const investorId = objectId();
    // The investor has a direct sponsor, but that sponsor has no sponsor of their own.
    const chain = [makeMember('RK1')];
    const { service } = buildService(chain, investorId);

    const result = await service.calculate({
      investorRef: investorId,
      amountMinor: 25_000,
      currency: 'USD',
      rule: makeRule({ maxGeneration: 4 }),
    });

    expect(result.entries).toHaveLength(1);
    expect(result.entries[0].generation).toBe(1);
    expect(result.skipped).toEqual([
      { generation: 2, reason: CommissionSkipReason.NoSponsor, sponsorMemberId: null },
      { generation: 3, reason: CommissionSkipReason.NoSponsor, sponsorMemberId: null },
      { generation: 4, reason: CommissionSkipReason.NoSponsor, sponsorMemberId: null },
    ]);
  });

  it('skips an ineligible sponsor without compressing and keeps paying the next generation', async () => {
    const investorId = objectId();
    const suspended = makeMember('RK2', { status: AccountStatus.Suspended });
    const chain = [makeMember('RK1'), suspended, makeMember('RK3')];
    const { service } = buildService(chain, investorId);

    const result = await service.calculate({
      investorRef: investorId,
      amountMinor: 25_000,
      currency: 'USD',
      rule: makeRule({ maxGeneration: 3 }),
    });

    expect(result.entries.map((entry) => entry.generation)).toEqual([1, 3]);
    expect(result.entries.map((entry) => entry.beneficiaryMemberId)).toEqual(['RK1', 'RK3']);
    // Generation 3 keeps its own 5% rate; the skipped sponsor is not compensated elsewhere.
    expect(result.entries[1].commissionAmountMinor).toBe(1_250);
    expect(result.skipped).toEqual([
      { generation: 2, reason: CommissionSkipReason.SponsorIneligible, sponsorMemberId: 'RK2' },
    ]);
  });

  it('skips a sponsor whose membership registration fee is unpaid', async () => {
    const investorId = objectId();
    const unpaid = makeMember('RK1', { membershipPaymentStatus: MembershipPaymentStatus.Unpaid });
    const { service } = buildService([unpaid], investorId);

    const result = await service.calculate({
      investorRef: investorId,
      amountMinor: 25_000,
      currency: 'USD',
      rule: makeRule({ maxGeneration: 1 }),
    });

    expect(result.entries).toHaveLength(0);
    expect(result.skipped).toEqual([
      { generation: 1, reason: CommissionSkipReason.SponsorIneligible, sponsorMemberId: 'RK1' },
    ]);
  });

  it('terminates safely on cyclic genealogy instead of looping forever', async () => {
    const investorId = objectId();
    const a = makeMember('RKA');
    const b = makeMember('RKB');
    const links = new Map<string, { sponsorRef: Types.ObjectId; sponsorPublicId: string }>([
      [String(investorId), { sponsorRef: a._id, sponsorPublicId: a.memberId }],
      [String(a._id), { sponsorRef: b._id, sponsorPublicId: b.memberId }],
      // Corruption: b points back at a.
      [String(b._id), { sponsorRef: a._id, sponsorPublicId: a.memberId }],
    ]);
    const genealogy = {
      getActiveLink: jest.fn(async (memberInternalId: string) => links.get(memberInternalId) ?? null),
    };
    const membersById = new Map<string, FakeMember>([
      [String(a._id), a],
      [String(b._id), b],
    ]);
    const members = { findById: jest.fn(async (id: string) => membersById.get(id) ?? null) };
    const service = new CommissionCalculationService(genealogy as never, members as never);

    const result = await service.calculate({
      investorRef: investorId,
      amountMinor: 25_000,
      currency: 'USD',
      rule: makeRule({ maxGeneration: 13 }),
    });

    expect(result.entries.map((entry) => entry.generation)).toEqual([1, 2]);
    expect(result.skipped).toEqual(
      expect.arrayContaining([
        { generation: 3, reason: CommissionSkipReason.CyclicGenealogy, sponsorMemberId: 'RKA' },
      ]),
    );
    // Generations after the cycle stops are not paid and traversal is bounded.
    expect(result.generationsTraversed).toBe(2);
    expect(genealogy.getActiveLink).toHaveBeenCalledTimes(3);
  });

  it('does not pay when no sponsor exists at all', async () => {
    const investorId = objectId();
    const { service } = buildService([], investorId);

    const result = await service.calculate({
      investorRef: investorId,
      amountMinor: 25_000,
      currency: 'USD',
      rule: makeRule({ maxGeneration: 2 }),
    });

    expect(result.entries).toHaveLength(0);
    expect(result.aggregateCommissionMinor).toBe(0);
    expect(result.remainingCapMinor).toBe(7_500);
    expect(result.skipped).toEqual([
      { generation: 1, reason: CommissionSkipReason.NoSponsor, sponsorMemberId: null },
      { generation: 2, reason: CommissionSkipReason.NoSponsor, sponsorMemberId: null },
    ]);
  });

  it('skips a generation whose rounded commission is zero', async () => {
    const investorId = objectId();
    const { service } = buildService([makeMember('RK1')], investorId);

    const result = await service.calculate({
      investorRef: investorId,
      amountMinor: 5,
      currency: 'USD',
      rule: makeRule({ maxGeneration: 1 }),
    });

    expect(result.entries).toHaveLength(0);
    expect(result.skipped).toEqual([
      { generation: 1, reason: CommissionSkipReason.RoundingZero, sponsorMemberId: 'RK1' },
    ]);
  });

  it('rejects a non-integer investment amount', async () => {
    const investorId = objectId();
    const { service } = buildService([], investorId);
    await expect(
      service.calculate({ investorRef: investorId, amountMinor: 250.5, currency: 'USD', rule: makeRule() }),
    ).rejects.toThrow();
  });

  it('applies the existing account and membership eligibility rules', () => {
    const investorId = objectId();
    const { service } = buildService([], investorId);
    expect(service.isCommissionEligible(AccountStatus.Active, MembershipPaymentStatus.Paid)).toBe(true);
    expect(service.isCommissionEligible(AccountStatus.PendingVerification, MembershipPaymentStatus.Paid)).toBe(true);
    expect(service.isCommissionEligible(AccountStatus.Suspended, MembershipPaymentStatus.Paid)).toBe(false);
    expect(service.isCommissionEligible(AccountStatus.Deactivated, MembershipPaymentStatus.Paid)).toBe(false);
    expect(service.isCommissionEligible(AccountStatus.Active, MembershipPaymentStatus.Unpaid)).toBe(false);
  });
});