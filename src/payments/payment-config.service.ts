import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Server-controlled payment pricing. The registration fee is configured
 * through validated environment variables (`PAYMENT_REGISTRATION_FEE_MINOR`,
 * `PAYMENT_REGISTRATION_FEE_CURRENCY`) with USD 30 (3000 minor units) as the
 * business default. Clients can never submit a price.
 */
@Injectable()
export class PaymentConfigService {
  constructor(private readonly config: ConfigService) {}

  registrationFee(): { amountMinor: number; currency: string } {
    const amountMinor = this.config.getOrThrow<number>('payments.registrationFeeMinor');
    const currency = this.config.getOrThrow<string>('payments.registrationFeeCurrency');
    return { amountMinor, currency: currency.toUpperCase() };
  }

  providerName(): string {
    return this.config.getOrThrow<string>('payments.provider');
  }

 /** True only when a live provider adapter is bound (never in Phase 4/5). */
 providerConfigured(): boolean {
  return this.providerName().toLowerCase() !== 'unconfigured';
 }
}