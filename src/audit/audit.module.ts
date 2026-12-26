import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditAdminController } from './audit-admin.controller';
import { AuditQueryService } from './audit-query.service';
import { AuditService } from './audit.service';
import {
  FinancialAuditEvent,
  FinancialAuditEventSchema,
} from './schemas/financial-audit-event.schema';

/**
 * Global audit module: log-only + persisted financial audit trail.
 *
 * Registered once and exported globally so every financial service can record
 * events without importing the module explicitly. The controller is the
 * read-only administrative query surface.
 */
@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: FinancialAuditEvent.name, schema: FinancialAuditEventSchema },
    ]),
  ],
  controllers: [AuditAdminController],
  providers: [AuditService, AuditQueryService],
  exports: [AuditService, AuditQueryService],
})
export class AuditModule {}