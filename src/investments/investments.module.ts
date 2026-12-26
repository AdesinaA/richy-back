import { forwardRef, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../audit/audit.module';
import { MembersModule } from '../members/members.module';
import { PaymentsModule } from '../payments/payments.module';
import { InvestmentEventsService } from './investment-events.service';
import { InvestmentPackagesSeeder } from './investment-packages.seeder';
import { InvestmentPackagesService } from './investment-packages.service';
import { InvestmentsAdminController } from './investments-admin.controller';
import { InvestmentsController } from './investments.controller';
import { InvestmentsService } from './investments.service';
import { InvestmentEvent, InvestmentEventSchema } from './schemas/investment-event.schema';
import {
  InvestmentPackage,
  InvestmentPackageSchema,
} from './schemas/investment-package.schema';
import { Investment, InvestmentSchema } from './schemas/investment.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: InvestmentPackage.name, schema: InvestmentPackageSchema },
      { name: Investment.name, schema: InvestmentSchema },
      { name: InvestmentEvent.name, schema: InvestmentEventSchema },
    ]),
    AuditModule,
    MembersModule,
    forwardRef(() => PaymentsModule),
  ],
  controllers: [InvestmentsController, InvestmentsAdminController],
  providers: [
    InvestmentEventsService,
    InvestmentPackagesService,
    InvestmentPackagesSeeder,
    InvestmentsService,
  ],
  exports: [InvestmentPackagesService, InvestmentPackagesSeeder, InvestmentsService],
})
export class InvestmentsModule {}