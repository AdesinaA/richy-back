import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../audit/audit.module';
import { InvestmentsModule } from '../investments/investments.module';
import { Investment, InvestmentSchema } from '../investments/schemas/investment.schema';
import { MembersModule } from '../members/members.module';
import { NetworkModule } from '../network/network.module';
import { Payment, PaymentSchema } from '../payments/schemas/payment.schema';
import { WalletsModule } from '../wallets/wallets.module';
import { CommissionCalculationService } from './commission-calculation.service';
import { CommissionEventsService } from './commission-events.service';
import { CommissionRulesService } from './commission-rules.service';
import { CommissionsAdminController } from './commissions-admin.controller';
import { CommissionsService } from './commissions.service';
import { InvestmentApprovalsService } from './investment-approvals.service';
import { InvestmentCyclesService } from './investment-cycles.service';
import { CommissionRule, CommissionRuleSchema } from './schemas/commission-rule.schema';
import { CommissionReversal, CommissionReversalSchema } from './schemas/commission-reversal.schema';
import { CommissionEvent, CommissionEventSchema } from './schemas/commission-event.schema';
import { Commission, CommissionSchema } from './schemas/commission.schema';
import { InvestmentApproval, InvestmentApprovalSchema } from './schemas/investment-approval.schema';
import { InvestmentCycle, InvestmentCycleSchema } from './schemas/investment-cycle.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: InvestmentCycle.name, schema: InvestmentCycleSchema },
      { name: InvestmentApproval.name, schema: InvestmentApprovalSchema },
      { name: CommissionRule.name, schema: CommissionRuleSchema },
      { name: Commission.name, schema: CommissionSchema },
      { name: CommissionReversal.name, schema: CommissionReversalSchema },
      { name: CommissionEvent.name, schema: CommissionEventSchema },
      { name: Investment.name, schema: InvestmentSchema },
      // Read-only access to the Phase 4 payment record for verification checks.
      { name: Payment.name, schema: PaymentSchema },
    ]),
    AuditModule,
    MembersModule,
    NetworkModule,
    InvestmentsModule,
  WalletsModule,
  ],
  controllers: [CommissionsAdminController],
  providers: [
    InvestmentCyclesService,
    CommissionRulesService,
    CommissionCalculationService,
    InvestmentApprovalsService,
    CommissionsService,
    CommissionEventsService,
  ],
  exports: [
    InvestmentCyclesService,
    CommissionRulesService,
    CommissionCalculationService,
    InvestmentApprovalsService,
    CommissionsService,
  ],
})
export class CommissionsModule {}