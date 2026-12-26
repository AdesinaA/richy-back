import { forwardRef, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../audit/audit.module';
import { MembersModule } from '../members/members.module';
import { InvestmentsModule } from '../investments/investments.module';
import { NetworkModule } from '../network/network.module';
import { PaymentConfigService } from './payment-config.service';
import { PaymentReconciliationService } from './payment-reconciliation.service';
import { PaymentVerificationService } from './payment-verification.service';
import { PaymentWebhookService } from './payment-webhook.service';
import { PaymentsAdminController } from './payments-admin.controller';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { UnconfiguredPaymentProvider } from './providers/unconfigured-payment.provider';
import { PAYMENT_PROVIDER } from './interfaces/payment-provider.interface';
import { Payment, PaymentSchema } from './schemas/payment.schema';
import { PaymentEvent, PaymentEventSchema } from './schemas/payment-event.schema';

/**
 * Provider-independent payment module. The payment provider is supplied
 * through the `PAYMENT_PROVIDER` token; until a real gateway adapter is
 * approved the unconfigured adapter is bound, which keeps payment
 * confirmation, webhooks and refunds disabled.
 */
@Module({
  imports: [
    ConfigModule,
    MongooseModule.forFeature([
      { name: Payment.name, schema: PaymentSchema },
      { name: PaymentEvent.name, schema: PaymentEventSchema },
    ]),
    AuditModule,
    MembersModule,
    NetworkModule,
 forwardRef(() => InvestmentsModule),
  ],
  controllers: [PaymentsController, PaymentsAdminController],
  providers: [
    PaymentsService,
    PaymentVerificationService,
    PaymentWebhookService,
    PaymentReconciliationService,
    PaymentConfigService,
    { provide: PAYMENT_PROVIDER, useClass: UnconfiguredPaymentProvider },
  ],
  exports: [PaymentsService, PaymentVerificationService, PaymentConfigService, PAYMENT_PROVIDER],
})
export class PaymentsModule {}