import { Global, Module } from '@nestjs/common';
import { MonitoringService } from './monitoring.service';

/**
 * Global module exposing the error monitoring hook (Phase 10.3, M-8) to the
 * exception filter and any other consumer. An APM adapter is registered by
 * adding a provider for `ERROR_MONITORING_SINKS` (see `monitoring.service.ts`).
 */
@Global()
@Module({
  providers: [MonitoringService],
  exports: [MonitoringService],
})
export class MonitoringModule {}