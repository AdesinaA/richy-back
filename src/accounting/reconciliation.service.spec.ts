import { DistributionBatchStatus, EntitlementStatus } from './enums/distribution.enum';
import { FinancialEntryStatus } from './enums/financial-entry.enum';
import { ReconciliationService } from './reconciliation.service';
import { WalletTransactionType } from '../wallets/enums/wallet-transaction-type.enum';

type Doc = Record<string, unknown>;
type Filter = Record<string, unknown>;

interface FakeModel {
  find: jest.Mock;
  cursorOpens: number;
  execCalls: number;
}

interface FindChain {
  sort: () => FindChain;
  batchSize: () => FindChain;
  cursor: () => AsyncIterable<Doc>;
  exec: () => Promise<Doc[]>;
}

/**
 * Minimal Mongoose model stand-in. `find()` returns a chainable that supports
 * both the streamed path (`.sort().batchSize().cursor()`) and the filtered
 * path (`.exec()`); `cursorError` simulates a connection drop mid-stream.
 */
const fakeModel = (
  resolve: (filter: Filter) => Doc[],
  options: { cursorError?: Error } = {},
): FakeModel => {
  const model: FakeModel = {
    cursorOpens: 0,
    execCalls: 0,
    find: jest.fn((filter: Filter = {}) => {
      const matched = resolve(filter);
      const chain: FindChain = {
        sort: jest.fn(() => chain),
        batchSize: jest.fn(() => chain),
        cursor: jest.fn((): AsyncIterable<Doc> => {
          model.cursorOpens += 1;
          return {
            async *[Symbol.asyncIterator](): AsyncGenerator<Doc> {
              for (const doc of matched) yield doc;
              if (options.cursorError) throw options.cursorError;
            },
          };
        }),
        exec: jest.fn(async () => {
          model.execCalls += 1;
          return matched;
        }),
      };
      return chain;
    }),
  };
  return model;
};

const actor = { memberId: 'MBR-ADMIN-1', role: 'ADMIN' } as never;

const buildService = (overrides: {
  project?: FakeModel;
  period?: FakeModel;
  entry?: FakeModel;
  snapshot?: FakeModel;
  batch?: FakeModel;
  entitlement?: FakeModel;
  allocation?: FakeModel;
  walletTransaction?: FakeModel;
  payout?: FakeModel;
} = {}) => {
  const audit = { record: jest.fn() };
  const models = {
    project: overrides.project ?? fakeModel(() => []),
    period: overrides.period ?? fakeModel(() => []),
    entry: overrides.entry ?? fakeModel(() => []),
    snapshot: overrides.snapshot ?? fakeModel(() => []),
    batch: overrides.batch ?? fakeModel(() => []),
    entitlement: overrides.entitlement ?? fakeModel(() => []),
    allocation: overrides.allocation ?? fakeModel(() => []),
    walletTransaction: overrides.walletTransaction ?? fakeModel(() => []),
    payout: overrides.payout ?? fakeModel(() => []),
  };
  const service = new ReconciliationService(
    models.project as never,
    models.period as never,
    models.entry as never,
    models.snapshot as never,
    models.batch as never,
    models.entitlement as never,
    models.allocation as never,
    models.walletTransaction as never,
    models.payout as never,
    audit as never,
  );
  return { service, audit, models };
};

const batchDoc = (overrides: Doc = {}): Doc => ({
  reference: 'BATCH-1',
  status: DistributionBatchStatus.Approved,
  projectReference: 'PRJ-1',
  periodReference: 'PER-1',
  policyVersion: 1,
  currency: 'USD',
  totalAllocatedMinor: 300,
  remainingUnallocatedMinor: 0,
  totalDistributableAmountMinor: 300,
  entitlementCount: 2,
  ...overrides,
});

const entitlementDoc = (overrides: Doc = {}): Doc => ({
  reference: 'ENT-1',
  batchReference: 'BATCH-1',
  projectReference: 'PRJ-1',
  periodReference: 'PER-1',
  policyVersion: 1,
  currency: 'USD',
  memberId: 'MBR-1',
  status: EntitlementStatus.Approved,
  amountMinor: 100,
  originalEligibleCapitalMinor: 1_000,
  allocationReferences: ['ALLOC-1'],
  walletTransactionReference: null,
  payoutReference: null,
  ...overrides,
});

const allocationDoc = (overrides: Doc = {}): Doc => ({
  reference: 'ALLOC-1',
  projectReference: 'PRJ-1',
  memberId: 'MBR-1',
  currency: 'USD',
  amountMinor: 1_000,
  ...overrides,
});

/**
 * Phase 10.3 — M-4: reconciliation scans stream cursors in bounded batches and
 * report an interrupted scan as truncated instead of asserting mismatches from
 * an incomplete read.
 */
describe('ReconciliationService streaming (M-4)', () => {
  describe('reconcileDistributions', () => {
    it('streams the batch collection and reports a clean distribution', async () => {
      const batch = fakeModel(() => [batchDoc()]);
      const entitlement = fakeModel((filter) =>
        [
          entitlementDoc({ reference: 'ENT-1', batchReference: 'BATCH-1', amountMinor: 100 }),
          entitlementDoc({
            reference: 'ENT-2',
            batchReference: 'BATCH-1',
            amountMinor: 200,
            memberId: 'MBR-2',
            allocationReferences: ['ALLOC-2'],
          }),
        ].filter((doc) => doc.batchReference === filter.batchReference),
      );
      const allocation = fakeModel((filter) =>
        [
          allocationDoc({ reference: 'ALLOC-1' }),
          allocationDoc({ reference: 'ALLOC-2', memberId: 'MBR-2' }),
        ].filter((doc) => (filter.reference as { $in: string[] }).$in.includes(doc.reference as string)),
      );
      const { service } = buildService({ batch, entitlement, allocation });

      const report = await service.reconcileDistributions(actor);

      expect(report).toMatchObject({ ok: true, scope: 'distribution', truncated: false, issues: [] });
      expect(report.checkedRecords).toBe(3);
      expect(report.processedBatches).toBe(1);
      // The whole-collection read went through a cursor, not a buffered query.
      expect(batch.cursorOpens).toBe(1);
      expect(batch.execCalls).toBe(0);
    });

    it('still reports duplicate batch references and amount mismatches', async () => {
      const batch = fakeModel(() => [
        batchDoc({ totalAllocatedMinor: 300 }),
        batchDoc({ reference: 'BATCH-1', totalAllocatedMinor: 250 }),
      ]);
      const entitlement = fakeModel(() => []);
      const { service } = buildService({ batch, entitlement });

      const report = await service.reconcileDistributions(actor);

      const codes = report.issues.map((issue) => issue.code);
      expect(report.ok).toBe(false);
      expect(codes).toContain('DUPLICATE_BATCH_REFERENCE');
      expect(codes).toContain('BATCH_ENTITLEMENT_TOTAL_MISMATCH');
      expect(codes).toContain('BATCH_WITHOUT_ENTITLEMENTS');
    });

    it('marks the report truncated when the batch scan is interrupted', async () => {
      const batch = fakeModel(() => [batchDoc()], { cursorError: new Error('connection lost') });
      const entitlement = fakeModel(() => []);
      const { service, audit } = buildService({ batch, entitlement });

      const report = await service.reconcileDistributions(actor);

      expect(report.ok).toBe(false);
      expect(report.truncated).toBe(true);
      expect(report.interruptionReason).toBe('DISTRIBUTION_SCAN_INTERRUPTED:Error');
      expect(report.issues).toEqual([]);
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'failure', metadata: expect.objectContaining({ truncated: true }) }),
      );
    });
  });

  describe('reconcileWalletIntegration', () => {
    const credit = (overrides: Doc = {}): Doc => ({
      reference: 'WT-CREDIT-1',
      sourceReference: 'ENT-1',
      amountMinor: 100,
      currency: 'USD',
      memberId: 'MBR-1',
      type: WalletTransactionType.InvestmentDistributionCredit,
      ...overrides,
    });
    const settlement = (overrides: Doc = {}): Doc => ({
      reference: 'WT-SETTLE-1',
      sourceReference: 'PO-1',
      amountMinor: 100,
      currency: 'USD',
      memberId: 'MBR-1',
      type: WalletTransactionType.PayoutSettlement,
      ...overrides,
    });
    const payout = (overrides: Doc = {}): Doc => ({
      reference: 'PO-1',
      memberId: 'MBR-1',
      currency: 'USD',
      amountMinor: 100,
      distributionEntitlementReferences: ['ENT-1'],
      ...overrides,
    });

    it('streams every collection and reports a clean wallet integration', async () => {
      const entitlement = fakeModel(() => [
        entitlementDoc({
          reference: 'ENT-1',
          status: EntitlementStatus.Settled,
          walletTransactionReference: 'WT-CREDIT-1',
          payoutReference: 'PO-1',
        }),
      ]);
      const walletTransaction = fakeModel((filter) =>
        filter.type === WalletTransactionType.InvestmentDistributionCredit
          ? [credit()]
          : filter.type === WalletTransactionType.PayoutSettlement
            ? [settlement()]
            : [],
      );
      const payoutModel = fakeModel(() => [payout()]);
      const { service } = buildService({ entitlement, walletTransaction, payout: payoutModel });

      const report = await service.reconcileWalletIntegration(actor);

      expect(report).toMatchObject({ ok: true, scope: 'wallet-integration', truncated: false, issues: [] });
      expect(report.checkedRecords).toBe(3);
      expect(entitlement.cursorOpens).toBe(1);
      expect(payoutModel.cursorOpens).toBe(1);
      expect(walletTransaction.cursorOpens).toBe(2);
      expect(entitlement.execCalls + payoutModel.execCalls + walletTransaction.execCalls).toBe(0);
    });

    it('still reports credit and payout mismatches', async () => {
      const entitlement = fakeModel(() => [
        entitlementDoc({ reference: 'ENT-1', status: EntitlementStatus.Approved }),
        entitlementDoc({
          reference: 'ENT-2',
          memberId: 'MBR-2',
          status: EntitlementStatus.Settled,
          walletTransactionReference: 'WT-CREDIT-2',
          payoutReference: 'PO-1',
        }),
      ]);
      const walletTransaction = fakeModel((filter) =>
        filter.type === WalletTransactionType.InvestmentDistributionCredit
          ? [credit({ sourceReference: 'ENT-ORPHAN', reference: 'WT-ORPHAN' }), credit({ reference: 'WT-CREDIT-2', sourceReference: 'ENT-2', memberId: 'MBR-2' })]
          : [settlement({ sourceReference: 'PO-OTHER' })],
      );
      const payoutModel = fakeModel(() => [payout({ amountMinor: 50 })]);
      const { service } = buildService({ entitlement, walletTransaction, payout: payoutModel });

      const report = await service.reconcileWalletIntegration(actor);

      const codes = report.issues.map((issue) => issue.code);
      expect(report.ok).toBe(false);
      expect(codes).toContain('WALLET_CREDIT_WITHOUT_ENTITLEMENT');
      expect(codes).toContain('PAYOUT_AMOUNT_MISMATCH');
      expect(codes).toContain('PAYOUT_NOT_SETTLED_IN_LEDGER');
    });

    it('suppresses cross-record findings and marks the report truncated when a scan is interrupted', async () => {
      const entitlement = fakeModel(
        () => [entitlementDoc({ reference: 'ENT-1', status: EntitlementStatus.Approved })],
        { cursorError: new Error('socket closed') },
      );
      const walletTransaction = fakeModel((filter) =>
        filter.type === WalletTransactionType.InvestmentDistributionCredit ? [credit({ sourceReference: 'ENT-ORPHAN' })] : [],
      );
      const { service } = buildService({ entitlement, walletTransaction });

      const report = await service.reconcileWalletIntegration(actor);

      expect(report.ok).toBe(false);
      expect(report.truncated).toBe(true);
      expect(report.interruptionReason).toBe('ENTITLEMENT_SCAN_INTERRUPTED:Error');
      expect(report.issues).toEqual([]);
    });
  });

  describe('reconcileProject', () => {
    it('streams the project scan and reports a clean project', async () => {
      const project = fakeModel(() => [{ reference: 'PRJ-1', currency: 'USD' }]);
      const entry = fakeModel(() => []);
      const { service } = buildService({ project, entry });

      const report = await service.reconcileProject(actor, 'prj-1');

      expect(report).toMatchObject({ ok: true, scope: 'project', truncated: false, issues: [] });
      expect(project.cursorOpens).toBe(1);
      expect(project.execCalls).toBe(0);
    });

    it('reports a missing project only for a completed scan', async () => {
      const { service } = buildService();

      await expect(service.reconcileProject(actor, 'PRJ-MISSING')).rejects.toThrow('Project not found');
    });

    it('reports currency mismatches from streamed entries', async () => {
      const project = fakeModel(() => [{ reference: 'PRJ-1', currency: 'USD' }]);
      const entry = fakeModel((filter) =>
        filter.projectReference === 'PRJ-1'
          ? [
              {
                reference: 'PFE-1',
                projectReference: 'PRJ-1',
                periodReference: 'PER-1',
                sourceReference: 'SRC-1',
                entryType: 'REALIZED_INCOME',
                currency: 'EUR',
                status: FinancialEntryStatus.Pending,
                transactionDate: new Date('2026-02-01T00:00:00.000Z'),
              },
            ]
          : [],
      );
      const { service } = buildService({ project, entry });

      const report = await service.reconcileProject(actor, 'PRJ-1');

      expect(report.issues.map((issue) => issue.code)).toEqual(['ENTRY_CURRENCY_MISMATCH']);
      expect(report.ok).toBe(false);
    });
  });

  describe('reconcilePeriod', () => {
    it('streams the project currency map and periods and reports clean', async () => {
      const project = fakeModel(() => [{ reference: 'PRJ-1', currency: 'USD' }]);
      const period = fakeModel(() => [
        { reference: 'PER-1', startDate: new Date('2026-01-01'), endDate: new Date('2026-03-31') },
      ]);
      const entry = fakeModel(() => []);
      const batch = fakeModel(() => []);
      const { service } = buildService({ project, period, entry, batch });

      const report = await service.reconcilePeriod(actor, 'PER-1');

      expect(report).toMatchObject({ ok: true, scope: 'period', truncated: false, issues: [] });
      expect(project.cursorOpens).toBe(1);
      expect(period.cursorOpens).toBe(1);
    });

    it('skips currency comparison when the project scan was interrupted', async () => {
      const project = fakeModel(() => [{ reference: 'PRJ-1', currency: 'USD' }], {
        cursorError: new Error('connection reset'),
      });
      const period = fakeModel(() => [
        { reference: 'PER-1', startDate: new Date('2026-01-01'), endDate: new Date('2026-03-31') },
      ]);
      const entry = fakeModel((filter) =>
        filter.periodReference === 'PER-1'
          ? [{ reference: 'PFE-1', projectReference: 'PRJ-1', currency: 'EUR', transactionDate: new Date('2026-02-01') }]
          : [],
      );
      const { service } = buildService({ project, period, entry });

      const report = await service.reconcilePeriod(actor, 'PER-1');

      expect(report.truncated).toBe(true);
      expect(report.ok).toBe(false);
      expect(report.interruptionReason).toBe('PROJECT_SCAN_INTERRUPTED:Error');
      expect(report.issues).toEqual([]);
    });
  });
});