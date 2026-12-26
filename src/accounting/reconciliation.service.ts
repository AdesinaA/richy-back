import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedMember } from '../auth/interfaces/authenticated-member.interface';
import { AppException } from '../common/exceptions/app.exception';
import {
  RECONCILIATION_BATCH_SIZE,
  streamInBatches,
} from '../common/persistence/cursor-stream.util';
import { WalletTransactionType } from '../wallets/enums/wallet-transaction-type.enum';
import { PayoutRecord, PayoutRecordDocument } from '../wallets/schemas/payout.schema';
import {
  WalletTransaction,
  WalletTransactionDocument,
} from '../wallets/schemas/wallet-transaction.schema';
import type { ReconciliationIssueDto, ReconciliationReportDto } from './dto/accounting-response.dto';
import { EntitlementStatus } from './enums/distribution.enum';
import { FinancialEntryStatus } from './enums/financial-entry.enum';
import { aggregateEntries } from './performance.service';
import { AccountingPeriod, AccountingPeriodDocument } from './schemas/accounting-period.schema';
import { DistributionBatch, DistributionBatchDocument } from './schemas/distribution-batch.schema';
import {
  DistributionEntitlement,
  DistributionEntitlementDocument,
} from './schemas/distribution-entitlement.schema';
import { InvestmentAllocation, InvestmentAllocationDocument } from './schemas/investment-allocation.schema';
import { InvestmentProject, InvestmentProjectDocument } from './schemas/investment-project.schema';
import { ProjectFinancialEntry, ProjectFinancialEntryDocument } from './schemas/project-financial-entry.schema';
import {
  ProjectPerformanceSnapshot,
  ProjectPerformanceSnapshotDocument,
} from './schemas/project-performance-snapshot.schema';
import { computePerformance } from './util/accounting-math.util';

/** Compact cross-reference views kept in memory while a scan streams. */
interface PayoutView {
  reference: string;
  memberId: string;
  currency: string;
  amountMinor: number;
  distributionEntitlementReferences: string[];
}

interface CreditView {
  reference: string;
  sourceReference: string;
  amountMinor: number;
  currency: string;
  memberId: string;
}

interface EntitlementView {
  reference: string;
  amountMinor: number;
  currency: string;
  memberId: string;
  status: EntitlementStatus;
  walletTransactionReference: string | null;
  payoutReference: string | null;
}

/**
 * Read-only financial reconciliation (Phase 8). Reports missing records,
 * duplicate references, amount and currency mismatches and orphaned links
 * across projects, snapshots, batches, entitlements, wallet credits and payout
 * settlements. Never mutates financial data.
 *
 * Scale (Phase 10.3, M-4): every whole-collection read streams a database
 * cursor in bounded batches (`RECONCILIATION_BATCH_SIZE`) with a field
 * projection, so memory stays bounded by the batch size instead of the
 * collection size. If a scan is interrupted the report is marked `truncated`
 * with the machine-readable reason, `ok` is false and cross-record issues are
 * never asserted from an incomplete scan.
 */
@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);

  constructor(
    @InjectModel(InvestmentProject.name)
    private readonly projectModel: Model<InvestmentProjectDocument>,
    @InjectModel(AccountingPeriod.name)
    private readonly periodModel: Model<AccountingPeriodDocument>,
    @InjectModel(ProjectFinancialEntry.name)
    private readonly entryModel: Model<ProjectFinancialEntryDocument>,
    @InjectModel(ProjectPerformanceSnapshot.name)
    private readonly snapshotModel: Model<ProjectPerformanceSnapshotDocument>,
    @InjectModel(DistributionBatch.name)
    private readonly batchModel: Model<DistributionBatchDocument>,
    @InjectModel(DistributionEntitlement.name)
    private readonly entitlementModel: Model<DistributionEntitlementDocument>,
    @InjectModel(InvestmentAllocation.name)
    private readonly allocationModel: Model<InvestmentAllocationDocument>,
    @InjectModel(WalletTransaction.name)
    private readonly walletTransactionModel: Model<WalletTransactionDocument>,
    @InjectModel(PayoutRecord.name)
    private readonly payoutModel: Model<PayoutRecordDocument>,
    private readonly audit: AuditService,
  ) {}

  private report(
    actor: AuthenticatedMember,
    scope: string,
    checked: number,
    issues: ReconciliationIssueDto[],
    interrupted: string | null = null,
    batches = 0,
  ): ReconciliationReportDto {
    const truncated = interrupted !== null;
    this.audit.record({
      action: 'accounting.reconciliation.reported',
      outcome: truncated ? 'failure' : 'success',
      actorMemberId: actor.memberId,
      actorRole: actor.role,
      metadata: {
        scope,
        checkedRecords: checked,
        issues: issues.length,
        truncated,
        batches,
        ...(interrupted ? { interruption: interrupted } : {}),
      },
    });
    return {
      ok: !truncated && issues.length === 0,
      scope,
      checkedRecords: checked,
      truncated,
      processedBatches: batches,
      ...(interrupted ? { interruptionReason: interrupted } : {}),
      issues,
    };
  }

  async reconcileProject(
    actor: AuthenticatedMember,
    projectReference?: string,
  ): Promise<ReconciliationReportDto> {
    const issues: ReconciliationIssueDto[] = [];
    let checked = 0;
    let projectsFound = 0;
    let batches = 0;
    let interrupted: string | null = null;
    const projectFilter = projectReference?.trim()
      ? { reference: projectReference.trim().toUpperCase() }
      : {};

    try {
      const cursor = this.projectModel
        .find(projectFilter)
        .sort({ _id: 1 })
        .batchSize(RECONCILIATION_BATCH_SIZE)
        .cursor();
      batches += await streamInBatches(cursor, RECONCILIATION_BATCH_SIZE, async (streamBatch) => {
        for (const project of streamBatch) {
          projectsFound += 1;
          checked += 1;
          const entries = await this.entryModel.find({ projectReference: project.reference }).exec();
          const sourceCounts = new Map<string, number>();
          for (const entry of entries) {
            checked += 1;
            const key = `${entry.sourceReference}:${entry.entryType}`;
            sourceCounts.set(key, (sourceCounts.get(key) ?? 0) + 1);
            if (entry.currency !== project.currency) {
              issues.push({
                code: 'ENTRY_CURRENCY_MISMATCH',
                reference: entry.reference,
                detail: `Entry currency ${entry.currency} differs from project currency ${project.currency}`,
              });
            }
          }
          for (const [key, count] of sourceCounts) {
            if (count > 1) {
              issues.push({
                code: 'DUPLICATE_FINANCIAL_SOURCE',
                reference: project.reference,
                detail: `Source ${key} appears ${count} times in project ${project.reference}`,
              });
            }
          }
          const snapshots = await this.snapshotModel.find({ projectReference: project.reference }).exec();
          const approved = entries.filter((entry) => entry.status === FinancialEntryStatus.Approved);
          const approvedByPeriod = new Map<string, ProjectFinancialEntryDocument[]>();
          for (const entry of approved) {
            const bucket = approvedByPeriod.get(entry.periodReference) ?? [];
            bucket.push(entry);
            approvedByPeriod.set(entry.periodReference, bucket);
          }
          for (const snapshot of snapshots) {
            checked += 1;
            const refs = snapshot.financialEntryReferences ?? [];
            const docs = await this.entryModel.find({ reference: { $in: refs } }).exec();
            if (docs.length !== refs.length) {
              issues.push({
                code: 'SNAPSHOT_ENTRY_MISSING',
                reference: snapshot.reference,
                detail: 'The snapshot references financial entries that no longer exist',
              });
              continue;
            }
            const unverified = docs.filter((doc) => doc.status !== FinancialEntryStatus.Approved);
            if (unverified.length > 0) {
              issues.push({
                code: 'SNAPSHOT_USES_UNVERIFIED_ENTRY',
                reference: snapshot.reference,
                detail: `Snapshot includes unverified entries: ${unverified.map((e) => e.reference).join(',')}`,
              });
            }
            const totals = aggregateEntries(docs);
            const result = computePerformance(totals);
            if (
              snapshot.realizedIncomeMinor !== totals.realizedIncomeMinor ||
              snapshot.operatingExpensesMinor !== totals.operatingExpensesMinor ||
              snapshot.acquisitionExpensesMinor !== totals.acquisitionExpensesMinor ||
              snapshot.adjustmentsNetMinor !== totals.adjustmentsNetMinor ||
              snapshot.realizedNetOperatingResultMinor !== result.realizedNetOperatingResultMinor ||
              snapshot.netRealizedResultMinor !== result.netRealizedResultMinor
            ) {
              issues.push({
                code: 'SNAPSHOT_TOTAL_MISMATCH',
                reference: snapshot.reference,
                detail: 'Snapshot totals do not reproduce from their source entries',
              });
            }
          }
          for (const [periodReference, periodEntries] of approvedByPeriod) {
            const latest = snapshots
              .filter((s) => s.periodReference === periodReference)
              .sort((a, b) => b.version - a.version)[0];
            const expected = periodEntries.map((entry) => entry.reference).sort();
            const actual = [...(latest?.financialEntryReferences ?? [])].sort();
            if (!latest || expected.length !== actual.length || expected.some((ref, i) => ref !== actual[i])) {
              issues.push({
                code: 'APPROVED_ENTRIES_NOT_IN_LATEST_SNAPSHOT',
                reference: `${project.reference}/${periodReference}`,
                detail: 'Approved entries exist that are not reflected in the latest performance snapshot',
              });
            }
          }
          const allocations = await this.allocationModel.find({ projectReference: project.reference }).exec();
          for (const allocation of allocations) {
            checked += 1;
            if (allocation.currency !== project.currency) {
              issues.push({
                code: 'ALLOCATION_CURRENCY_MISMATCH',
                reference: allocation.reference,
                detail: `Allocation currency ${allocation.currency} differs from project currency ${project.currency}`,
              });
            }
          }
        }
      });
    } catch (error) {
      interrupted = `PROJECT_SCAN_INTERRUPTED:${(error as Error).name}`;
      this.logger.warn(`Project reconciliation scan interrupted: ${(error as Error).message}`);
    }

    if (!interrupted && projectReference?.trim() && projectsFound === 0) {
      throw new AppException('PROJECT_NOT_FOUND', 'Project not found', HttpStatus.NOT_FOUND);
    }
    return this.report(actor, 'project', checked, issues, interrupted, batches);
  }

  async reconcilePeriod(
    actor: AuthenticatedMember,
    periodReference?: string,
  ): Promise<ReconciliationReportDto> {
    const issues: ReconciliationIssueDto[] = [];
    let checked = 0;
    let periodsFound = 0;
    let batches = 0;
    let interrupted: string | null = null;
    const currencyByProject = new Map<string, string>();
    let projectsComplete = true;
    const periodFilter = periodReference?.trim()
      ? { reference: periodReference.trim().toUpperCase() }
      : {};

    // Project currency lookup — streamed with a projection so memory stays
    // bounded by the batch size.
    try {
      const projectCursor = this.projectModel
        .find({}, { reference: 1, currency: 1 })
        .sort({ _id: 1 })
        .batchSize(RECONCILIATION_BATCH_SIZE)
        .cursor();
      batches += await streamInBatches(projectCursor, RECONCILIATION_BATCH_SIZE, (streamBatch) => {
        for (const project of streamBatch) {
          currencyByProject.set(project.reference, project.currency);
        }
      });
    } catch (error) {
      projectsComplete = false;
      interrupted = `PROJECT_SCAN_INTERRUPTED:${(error as Error).name}`;
      this.logger.warn(`Period reconciliation project scan interrupted: ${(error as Error).message}`);
    }

    try {
      const periodCursor = this.periodModel
        .find(periodFilter)
        .sort({ _id: 1 })
        .batchSize(RECONCILIATION_BATCH_SIZE)
        .cursor();
      batches += await streamInBatches(periodCursor, RECONCILIATION_BATCH_SIZE, async (streamBatch) => {
        for (const period of streamBatch) {
          periodsFound += 1;
          checked += 1;
          const entries = await this.entryModel.find({ periodReference: period.reference }).exec();
          for (const entry of entries) {
            checked += 1;
            if (entry.transactionDate < period.startDate || entry.transactionDate > period.endDate) {
              issues.push({
                code: 'PERIOD_DATE_MISMATCH',
                reference: entry.reference,
                detail: `Entry transaction date falls outside ${period.reference}`,
              });
            }
            // Skipped when the project currency map is incomplete: an
            // interrupted scan never asserts a definitive mismatch.
            if (projectsComplete) {
              const currency = currencyByProject.get(entry.projectReference);
              if (currency && currency !== entry.currency) {
                issues.push({
                  code: 'ENTRY_CURRENCY_MISMATCH',
                  reference: entry.reference,
                  detail: `Entry currency ${entry.currency} differs from project currency ${currency}`,
                });
              }
            }
          }
          const periodBatches = await this.batchModel.find({ periodReference: period.reference }).exec();
          for (const distributionBatch of periodBatches) {
            checked += 1;
            const entitlements = await this.entitlementModel
              .find({ batchReference: distributionBatch.reference })
              .exec();
            const total = entitlements.reduce((sum, ent) => sum + ent.amountMinor, 0);
            if (total !== distributionBatch.totalAllocatedMinor) {
              issues.push({
                code: 'BATCH_ENTITLEMENT_TOTAL_MISMATCH',
                reference: distributionBatch.reference,
                detail: `Entitlements total ${total} differs from batch allocation ${distributionBatch.totalAllocatedMinor}`,
              });
            }
          }
        }
      });
    } catch (error) {
      interrupted = interrupted ?? `PERIOD_SCAN_INTERRUPTED:${(error as Error).name}`;
      this.logger.warn(`Period reconciliation scan interrupted: ${(error as Error).message}`);
    }

    if (!interrupted && periodReference?.trim() && periodsFound === 0) {
      throw new AppException('PERIOD_NOT_FOUND', 'Accounting period not found', HttpStatus.NOT_FOUND);
    }
    return this.report(actor, 'period', checked, issues, interrupted, batches);
  }

  async reconcileDistributions(actor: AuthenticatedMember): Promise<ReconciliationReportDto> {
    const issues: ReconciliationIssueDto[] = [];
    let checked = 0;
    let batches = 0;
    let interrupted: string | null = null;
    const batchCounts = new Map<string, number>();

    try {
      const cursor = this.batchModel
        .find({})
        .sort({ _id: 1 })
        .batchSize(RECONCILIATION_BATCH_SIZE)
        .cursor();
      batches += await streamInBatches(cursor, RECONCILIATION_BATCH_SIZE, async (streamBatch) => {
        for (const batch of streamBatch) {
          batchCounts.set(batch.reference, (batchCounts.get(batch.reference) ?? 0) + 1);
          checked += 1;
          const entitlements = await this.entitlementModel.find({ batchReference: batch.reference }).exec();
          const entitlement = entitlements.reduce((sum, ent) => sum + ent.amountMinor, 0);
          if (batch.totalAllocatedMinor + batch.remainingUnallocatedMinor !== batch.totalDistributableAmountMinor) {
            issues.push({
              code: 'BATCH_ALLOCATION_MISMATCH',
              reference: batch.reference,
              detail: 'Allocated plus unallocated remainder does not equal the distributable amount',
            });
          }
          if (entitlement !== batch.totalAllocatedMinor) {
            issues.push({
              code: 'BATCH_ENTITLEMENT_TOTAL_MISMATCH',
              reference: batch.reference,
              detail: `Entitlements total ${entitlement} differs from batch allocation ${batch.totalAllocatedMinor}`,
            });
          }
          if (entitlements.length > batch.entitlementCount) {
            issues.push({
              code: 'BATCH_ENTITLEMENT_COUNT_MISMATCH',
              reference: batch.reference,
              detail: `Found ${entitlements.length} entitlements but batch records ${batch.entitlementCount}`,
            });
          }
          if (batch.status === 'APPROVED' && entitlements.length === 0 && batch.entitlementCount > 0) {
            issues.push({
              code: 'BATCH_WITHOUT_ENTITLEMENTS',
              reference: batch.reference,
              detail: 'Approved batch has no member entitlement records',
            });
          }
          if (batch.status !== 'APPROVED' && entitlements.length > 0) {
            issues.push({
              code: 'ENTITLEMENTS_FOR_UNAPPROVED_BATCH',
              reference: batch.reference,
              detail: `Batch is ${batch.status} but has member entitlements`,
            });
          }
          const entitlementCounts = new Map<string, number>();
          for (const ent of entitlements) {
            checked += 1;
            entitlementCounts.set(ent.reference, (entitlementCounts.get(ent.reference) ?? 0) + 1);
            if (ent.currency !== batch.currency) {
              issues.push({
                code: 'ENTITLEMENT_CURRENCY_MISMATCH',
                reference: ent.reference,
                detail: `Entitlement currency ${ent.currency} differs from batch currency ${batch.currency}`,
              });
            }
            if (
              ent.projectReference !== batch.projectReference ||
              ent.periodReference !== batch.periodReference ||
              ent.policyVersion !== batch.policyVersion
            ) {
              issues.push({
                code: 'ENTITLEMENT_BATCH_MISMATCH',
                reference: ent.reference,
                detail: 'Entitlement project, period or policy version differs from its batch',
              });
            }
            const allocations = await this.allocationModel
              .find({ reference: { $in: ent.allocationReferences ?? [] } })
              .exec();
            if (allocations.length !== (ent.allocationReferences ?? []).length) {
              issues.push({
                code: 'ENTITLEMENT_ALLOCATION_MISSING',
                reference: ent.reference,
                detail: 'Entitlement references allocations that do not exist',
              });
            } else {
              const capital = allocations.reduce((sum, a) => sum + a.amountMinor, 0);
              if (capital !== ent.originalEligibleCapitalMinor) {
                issues.push({
                  code: 'ENTITLEMENT_CAPITAL_MISMATCH',
                  reference: ent.reference,
                  detail: `Original eligible capital ${ent.originalEligibleCapitalMinor} differs from allocation capital ${capital}`,
                });
              }
              const bad = allocations.find(
                (a) =>
                  a.memberId !== ent.memberId ||
                  a.currency !== ent.currency ||
                  a.projectReference !== ent.projectReference,
              );
              if (bad) {
                issues.push({
                  code: 'ENTITLEMENT_ALLOCATION_MISMATCH',
                  reference: ent.reference,
                  detail: `Allocation ${bad.reference} does not match the entitlement member, currency or project`,
                });
              }
            }
          }
          for (const [reference, count] of entitlementCounts) {
            if (count > 1) {
              issues.push({
                code: 'DUPLICATE_ENTITLEMENT_REFERENCE',
                reference,
                detail: `Entitlement reference appears ${count} times`,
              });
            }
          }
        }
      });
    } catch (error) {
      interrupted = `DISTRIBUTION_SCAN_INTERRUPTED:${(error as Error).name}`;
      this.logger.warn(`Distribution reconciliation scan interrupted: ${(error as Error).message}`);
    }

    // Duplicate batch references need the complete scan.
    if (!interrupted) {
      for (const [reference, count] of batchCounts) {
        if (count > 1) {
          issues.push({ code: 'DUPLICATE_BATCH_REFERENCE', reference, detail: `Batch reference appears ${count} times` });
        }
      }
    }
    return this.report(actor, 'distribution', checked, issues, interrupted, batches);
  }

  async reconcileWalletIntegration(actor: AuthenticatedMember): Promise<ReconciliationReportDto> {
    const issues: ReconciliationIssueDto[] = [];
    const pendingIssues: ReconciliationIssueDto[] = [];
    let checked = 0;
    let batches = 0;
    let interrupted: string | null = null;

    const payoutByReference = new Map<string, PayoutView>();
    const creditByReference = new Map<string, CreditView>();
    const creditCounts = new Map<string, number>();
    const settlementRefs = new Set<string>();
    const entitlementByReference = new Map<string, EntitlementView>();
    const payoutEntitlementTotals = new Map<string, number>();

    // Every scan streams a cursor in bounded batches; an interruption is
    // recorded and the report is marked truncated instead of failing.
    const scan = async <T>(
      label: string,
      cursor: AsyncIterable<T>,
      onBatch: (batch: T[]) => void | Promise<void>,
    ): Promise<void> => {
      try {
        batches += await streamInBatches(cursor, RECONCILIATION_BATCH_SIZE, onBatch);
      } catch (error) {
        interrupted = interrupted ?? `${label}_SCAN_INTERRUPTED:${(error as Error).name}`;
        this.logger.warn(`Wallet-integration reconciliation ${label.toLowerCase()} scan interrupted: ${(error as Error).message}`);
      }
    };

    // Pass 1 — payouts (compact cross-reference view).
    await scan(
      'PAYOUT',
      this.payoutModel
        .find(
          {},
          { reference: 1, memberId: 1, currency: 1, amountMinor: 1, distributionEntitlementReferences: 1 },
        )
        .sort({ _id: 1 })
        .batchSize(RECONCILIATION_BATCH_SIZE)
        .cursor(),
      (streamBatch) => {
        for (const payout of streamBatch) {
          payoutByReference.set(payout.reference, {
            reference: payout.reference,
            memberId: payout.memberId,
            currency: payout.currency,
            amountMinor: payout.amountMinor,
            distributionEntitlementReferences: payout.distributionEntitlementReferences ?? [],
          });
        }
      },
    );

    // Pass 2 — distribution wallet credits.
    await scan(
      'WALLET_CREDIT',
      this.walletTransactionModel
        .find(
          { type: WalletTransactionType.InvestmentDistributionCredit },
          { reference: 1, sourceReference: 1, amountMinor: 1, currency: 1, memberId: 1 },
        )
        .sort({ _id: 1 })
        .batchSize(RECONCILIATION_BATCH_SIZE)
        .cursor(),
      (streamBatch) => {
        for (const tx of streamBatch) {
          checked += 1;
          creditCounts.set(tx.sourceReference, (creditCounts.get(tx.sourceReference) ?? 0) + 1);
          creditByReference.set(tx.reference, {
            reference: tx.reference,
            sourceReference: tx.sourceReference,
            amountMinor: tx.amountMinor,
            currency: tx.currency,
            memberId: tx.memberId,
          });
        }
      },
    );

    // Pass 3 — payout settlement ledger entries.
    await scan(
      'PAYOUT_SETTLEMENT',
      this.walletTransactionModel
        .find({ type: WalletTransactionType.PayoutSettlement }, { sourceReference: 1 })
        .sort({ _id: 1 })
        .batchSize(RECONCILIATION_BATCH_SIZE)
        .cursor(),
      (streamBatch) => {
        for (const tx of streamBatch) {
          settlementRefs.add(tx.sourceReference);
        }
      },
    );

    // Pass 4 — entitlements and their credit / payout / settlement links.
    await scan(
      'ENTITLEMENT',
      this.entitlementModel
        .find(
          {},
          {
            reference: 1,
            amountMinor: 1,
            currency: 1,
            memberId: 1,
            status: 1,
            walletTransactionReference: 1,
            payoutReference: 1,
          },
        )
        .sort({ _id: 1 })
        .batchSize(RECONCILIATION_BATCH_SIZE)
        .cursor(),
      (streamBatch) => {
        for (const ent of streamBatch) {
          checked += 1;
          entitlementByReference.set(ent.reference, {
            reference: ent.reference,
            amountMinor: ent.amountMinor,
            currency: ent.currency,
            memberId: ent.memberId,
            status: ent.status as EntitlementStatus,
            walletTransactionReference: ent.walletTransactionReference ?? null,
            payoutReference: ent.payoutReference ?? null,
          });
          const isCredited =
            ent.status === EntitlementStatus.Credited || ent.status === EntitlementStatus.Settled;
          if (isCredited) {
            if (!ent.walletTransactionReference) {
              pendingIssues.push({
                code: 'ENTITLEMENT_MISSING_WALLET_CREDIT',
                reference: ent.reference,
                detail: `Entitlement is ${ent.status} without a wallet transaction reference`,
              });
            } else {
              const credit = creditByReference.get(ent.walletTransactionReference);
              if (!credit || credit.sourceReference !== ent.reference) {
                pendingIssues.push({
                  code: 'ENTITLEMENT_MISSING_WALLET_CREDIT',
                  reference: ent.reference,
                  detail: `Entitlement wallet transaction ${ent.walletTransactionReference} does not exist as an investment distribution credit`,
                });
              }
            }
          } else if (ent.walletTransactionReference) {
            pendingIssues.push({
              code: 'UNEXPECTED_WALLET_CREDIT_LINK',
              reference: ent.reference,
              detail: `Entitlement is ${ent.status} but references wallet transaction ${ent.walletTransactionReference}`,
            });
          }
          if (ent.status === EntitlementStatus.Settled) {
            if (!ent.payoutReference) {
              pendingIssues.push({
                code: 'SETTLED_ENTITLEMENT_MISSING_PAYOUT',
                reference: ent.reference,
                detail: 'Settled entitlement has no payout reference',
              });
            } else {
              const payout = payoutByReference.get(ent.payoutReference);
              if (!payout) {
                pendingIssues.push({
                  code: 'SETTLED_ENTITLEMENT_MISSING_PAYOUT',
                  reference: ent.reference,
                  detail: `Payout ${ent.payoutReference} does not exist`,
                });
              } else {
                if (payout.memberId !== ent.memberId || payout.currency !== ent.currency) {
                  pendingIssues.push({
                    code: 'PAYOUT_ENTITLEMENT_MISMATCH',
                    reference: ent.reference,
                    detail: `Payout ${payout.reference} does not match entitlement member or currency`,
                  });
                }
                if (!payout.distributionEntitlementReferences.includes(ent.reference)) {
                  pendingIssues.push({
                    code: 'PAYOUT_ENTITLEMENT_MISMATCH',
                    reference: ent.reference,
                    detail: `Payout ${payout.reference} does not list entitlement ${ent.reference}`,
                  });
                }
                if (!settlementRefs.has(payout.reference)) {
                  pendingIssues.push({
                    code: 'PAYOUT_NOT_SETTLED_IN_LEDGER',
                    reference: payout.reference,
                    detail: `Payout ${payout.reference} has no PAYOUT_SETTLEMENT ledger entry`,
                  });
                }
                payoutEntitlementTotals.set(
                  payout.reference,
                  (payoutEntitlementTotals.get(payout.reference) ?? 0) + ent.amountMinor,
                );
              }
            }
          } else if (ent.payoutReference) {
            pendingIssues.push({
              code: 'ENTITLEMENT_PAYOUT_STATUS_MISMATCH',
              reference: ent.reference,
              detail: `Entitlement references payout ${ent.payoutReference} but status is ${ent.status}`,
            });
          }
        }
      },
    );

    // Cross-record findings are published only for a complete scan: an
    // interrupted report never asserts a definitive mismatch.
    if (!interrupted) {
      issues.push(...pendingIssues);
      for (const [reference, count] of creditCounts) {
        if (count > 1) {
          issues.push({ code: 'DUPLICATE_WALLET_CREDIT', reference, detail: `Entitlement ${reference} has ${count} wallet credits` });
        }
      }
      for (const credit of creditByReference.values()) {
        const ent = entitlementByReference.get(credit.sourceReference);
        if (!ent) {
          issues.push({
            code: 'WALLET_CREDIT_WITHOUT_ENTITLEMENT',
            reference: credit.reference,
            detail: `Wallet credit ${credit.reference} has no matching distribution entitlement`,
          });
          continue;
        }
        if (
          ent.amountMinor !== credit.amountMinor ||
          ent.currency !== credit.currency ||
          ent.memberId !== credit.memberId ||
          ent.walletTransactionReference !== credit.reference
        ) {
          issues.push({
            code: 'WALLET_CREDIT_MISMATCH',
            reference: ent.reference,
            detail: `Wallet credit ${credit.reference} does not match entitlement amount, currency, member or reference link`,
          });
        }
      }
      for (const payout of payoutByReference.values()) {
        checked += 1;
        for (const reference of payout.distributionEntitlementReferences) {
          const ent = entitlementByReference.get(reference);
          if (!ent || ent.payoutReference !== payout.reference) {
            issues.push({
              code: 'PAYOUT_ENTITLEMENT_MISMATCH',
              reference: payout.reference,
              detail: `Payout lists entitlement ${reference} that does not point back to the payout`,
            });
          }
        }
        const total = payoutEntitlementTotals.get(payout.reference) ?? 0;
        if (total > payout.amountMinor) {
          issues.push({
            code: 'PAYOUT_AMOUNT_MISMATCH',
            reference: payout.reference,
            detail: `Entitlements settled by payout total ${total}, exceeding payout amount ${payout.amountMinor}`,
          });
        }
      }
    }
    return this.report(actor, 'wallet-integration', checked, issues, interrupted, batches);
  }
}