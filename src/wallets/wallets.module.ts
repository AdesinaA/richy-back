import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Commission, CommissionSchema } from '../commissions/schemas/commission.schema';
import {
  DistributionEntitlement,
  DistributionEntitlementSchema,
} from '../accounting/schemas/distribution-entitlement.schema';
import { MembersModule } from '../members/members.module';
import { PayoutsService } from './payouts.service';
import { RewardsAdminController } from './rewards-admin.controller';
import { RewardsController } from './rewards.controller';
import { RewardsService } from './rewards.service';
import { PayoutRequest, PayoutRequestSchema } from './schemas/payout-request.schema';
import { PayoutRecord, PayoutRecordSchema } from './schemas/payout.schema';
import { RewardsAccount, RewardsAccountSchema } from './schemas/rewards-account.schema';
import {
  RewardsTransaction,
  RewardsTransactionSchema,
} from './schemas/rewards-transaction.schema';
import { WalletTransaction, WalletTransactionSchema } from './schemas/wallet-transaction.schema';
import { Wallet, WalletSchema } from './schemas/wallet.schema';
import { WalletsAdminController } from './wallets-admin.controller';
import { WalletsController } from './wallets.controller';
import { WalletsService } from './wallets.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Wallet.name, schema: WalletSchema },
      { name: WalletTransaction.name, schema: WalletTransactionSchema },
      { name: PayoutRecord.name, schema: PayoutRecordSchema },
      { name: PayoutRequest.name, schema: PayoutRequestSchema },
      { name: RewardsAccount.name, schema: RewardsAccountSchema },
      { name: RewardsTransaction.name, schema: RewardsTransactionSchema },
      // Read-only access to APPROVED commissions for payout allocation checks.
      { name: Commission.name, schema: CommissionSchema },
  // Distribution entitlement settlement links (Phase 8).
  { name: DistributionEntitlement.name, schema: DistributionEntitlementSchema },
    ]),
    MembersModule,
  ],
  controllers: [
    WalletsController,
    RewardsController,
    WalletsAdminController,
    RewardsAdminController,
  ],
  providers: [WalletsService, PayoutsService, RewardsService],
  exports: [WalletsService, PayoutsService, RewardsService],
})
export class WalletsModule {}