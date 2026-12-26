import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { InvestmentApproval, InvestmentApprovalSchema } from '../commissions/schemas/investment-approval.schema';
import { Investment, InvestmentSchema } from '../investments/schemas/investment.schema';
import { MembersModule } from '../members/members.module';
import { PayoutRecord, PayoutRecordSchema } from '../wallets/schemas/payout.schema';
import { WalletTransaction, WalletTransactionSchema } from '../wallets/schemas/wallet-transaction.schema';
import { WalletsModule } from '../wallets/wallets.module';
import { AccountingAdminController } from './accounting-admin.controller';
import { AllocationsService } from './allocations.service';
import { BatchesService } from './batches.service';
import { DistributionsAdminController } from './distributions-admin.controller';
import { DistributionsController } from './distributions.controller';
import { EntitlementsService } from './entitlements.service';
import { LedgerService } from './ledger.service';
import { PerformanceService } from './performance.service';
import { PeriodsService } from './periods.service';
import { PoliciesService } from './policies.service';
import { ProjectsService } from './projects.service';
import { ReconciliationService } from './reconciliation.service';
import { AccountingPeriod, AccountingPeriodSchema } from './schemas/accounting-period.schema';
import { DistributionBatch, DistributionBatchSchema } from './schemas/distribution-batch.schema';
import {
  DistributionEntitlement,
  DistributionEntitlementSchema,
} from './schemas/distribution-entitlement.schema';
import { DistributionPolicy, DistributionPolicySchema } from './schemas/distribution-policy.schema';
import { InvestmentAllocation, InvestmentAllocationSchema } from './schemas/investment-allocation.schema';
import { InvestmentProject, InvestmentProjectSchema } from './schemas/investment-project.schema';
import { ProjectFinancialEntry, ProjectFinancialEntrySchema } from './schemas/project-financial-entry.schema';
import {
  ProjectPerformanceSnapshot,
  ProjectPerformanceSnapshotSchema,
} from './schemas/project-performance-snapshot.schema';

/**
 * Phase 8 — investment performance accounting and quarterly distributions.
 * Extends Phase 5/6/7 records without duplicating wallet, payout, investment or
 * commission systems.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: InvestmentProject.name, schema: InvestmentProjectSchema },
      { name: InvestmentAllocation.name, schema: InvestmentAllocationSchema },
      { name: ProjectFinancialEntry.name, schema: ProjectFinancialEntrySchema },
      { name: AccountingPeriod.name, schema: AccountingPeriodSchema },
      { name: ProjectPerformanceSnapshot.name, schema: ProjectPerformanceSnapshotSchema },
      { name: DistributionPolicy.name, schema: DistributionPolicySchema },
      { name: DistributionBatch.name, schema: DistributionBatchSchema },
      { name: DistributionEntitlement.name, schema: DistributionEntitlementSchema },
      // Existing records read for validation and reconciliation.
      { name: Investment.name, schema: InvestmentSchema },
      { name: InvestmentApproval.name, schema: InvestmentApprovalSchema },
      { name: WalletTransaction.name, schema: WalletTransactionSchema },
      { name: PayoutRecord.name, schema: PayoutRecordSchema },
    ]),
    MembersModule,
    WalletsModule,
  ],
  controllers: [AccountingAdminController, DistributionsAdminController, DistributionsController],
  providers: [
    ProjectsService,
    AllocationsService,
    PeriodsService,
    LedgerService,
    PerformanceService,
    PoliciesService,
    BatchesService,
    EntitlementsService,
    ReconciliationService,
  ],
  exports: [EntitlementsService, PerformanceService],
})
export class AccountingModule {}