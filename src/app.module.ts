import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule, ThrottlerModuleOptions } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { normalizeIp } from '@nestjs/throttler';
import configuration from './config/configuration';
import { validateEnv } from './config/env.validation';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { MonitoringModule } from './common/monitoring/monitoring.module';
import { RequestIdInterceptor } from './common/interceptors/request-id.interceptor';
import { ResponseEnvelopeInterceptor } from './common/interceptors/response-envelope.interceptor';
import { createValidationPipe } from './common/pipes/validation-pipe.factory';
import { buildLoggerParams } from './common/utils/logger.config';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { AuditModule } from './audit/audit.module';
import { AdminBootstrapModule } from './admin-bootstrap/admin-bootstrap.module';
import { AuthModule } from './auth/auth.module';
import { MembersModule } from './members/members.module';
import { NetworkModule } from './network/network.module';
import { PaymentsModule } from './payments/payments.module';
import { InvestmentsModule } from './investments/investments.module';
import { CommissionsModule } from './commissions/commissions.module';
import { WalletsModule } from './wallets/wallets.module';
import { AccountingModule } from './accounting/accounting.module';
import { GlobalEliteModule } from './global-elite/global-elite.module';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { RolesGuard } from './auth/guards/roles.guard';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      // Tests always drive configuration through process.env, never a local file.
      envFilePath: process.env.NODE_ENV === 'test' ? [] : ['.env.local', '.env'],
      load: [configuration],
      validate: validateEnv,
    }),
    LoggerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => buildLoggerParams(config),
    }),
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
useFactory: (config: ConfigService): ThrottlerModuleOptions => ({
  // Explicit tracker: the resolved client IP only. `req.ip` is computed by
  // Express from the socket address plus the explicitly trusted proxy hops
  // configured through `TRUST_PROXY`; a forwarded header from an untrusted
  // source never changes it.
  getTracker: (req: Record<string, unknown>): string => {
    const ip = typeof req.ip === 'string' ? req.ip : '';
    return normalizeIp(ip) || 'unknown';
  },
  throttlers: [
    {
      ttl: config.getOrThrow<number>('rateLimit.ttlMs'),
      limit: config.getOrThrow<number>('rateLimit.limit'),
    },
  ],
}),
    }),
    DatabaseModule,
  // Error monitoring hook (Phase 10.3, M-8): always-on structured 5xx
  // reporting plus a registry for optional APM adapters.
  MonitoringModule,
    HealthModule,
  // Global audit module: registers the append-only `financial_audit_events`
  // collection and the read-only `/audit/admin` query surface (Phase 10.2).
  AuditModule,
// Operator-only first-administrator provisioning (Phase 10.6, F-4). Registers
// no controller; consumed by the `bootstrap:admin` CLI.
AdminBootstrapModule,
    AuthModule,
    MembersModule,
    NetworkModule,
    PaymentsModule,
 InvestmentsModule,
  CommissionsModule,
  WalletsModule,
  AccountingModule,
  GlobalEliteModule,
  ],
  providers: [
    {
      provide: APP_PIPE,
      useFactory: createValidationPipe,
    },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: RequestIdInterceptor },
    { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
// Application-level throttling (H-1). The tracker is the resolved client IP
// (`req.ip`, honouring `trust proxy` — see `configureApp`), never a raw
// forwarded header. LIMITATION: `@nestjs/throttler`'s default storage is
// in-memory and process-local, so with N instances the effective global rate
// is N × the configured limit and state resets on restart. A shared
// edge/WAF rate-limiting layer is the production control for global limits;
// this layer remains the per-instance backstop (no Redis/BullMQ is used).
{ provide: APP_GUARD, useClass: ThrottlerGuard },
    // Guard order matters: throttling -> authentication -> role authorization.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}