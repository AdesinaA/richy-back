import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../audit/audit.module';
import { GlobalEliteAdminController } from './global-elite-admin.controller';
import { GlobalEliteApplicationsService } from './global-elite-applications.service';
import { GlobalEliteDocumentsService } from './global-elite-documents.service';
import { GlobalEliteProgressService } from './global-elite-progress.service';
import { GlobalEliteProjectsService } from './global-elite-projects.service';
import { GlobalEliteController } from './global-elite.controller';
import {
  GlobalEliteApplication,
  GlobalEliteApplicationSchema,
} from './schemas/global-elite-application.schema';
import {
  GlobalEliteDocument,
  GlobalEliteDocumentSchema,
} from './schemas/global-elite-document.schema';
import {
  GlobalEliteProgressReport,
  GlobalEliteProgressReportSchema,
} from './schemas/global-elite-progress-report.schema';
import {
  GlobalEliteProject,
  GlobalEliteProjectSchema,
} from './schemas/global-elite-project.schema';

/**
 * Phase 9 — Richkris Global Elite. A fully independent construction-focused
 * offering with its own collections, DTOs, services and endpoints. It imports
 * only the audit module and never touches Property/Land Network, Phase 5–8
 * accounting, commissions or wallets.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: GlobalEliteProject.name, schema: GlobalEliteProjectSchema },
      { name: GlobalEliteApplication.name, schema: GlobalEliteApplicationSchema },
      { name: GlobalEliteDocument.name, schema: GlobalEliteDocumentSchema },
      { name: GlobalEliteProgressReport.name, schema: GlobalEliteProgressReportSchema },
    ]),
    AuditModule,
  ],
  controllers: [GlobalEliteAdminController, GlobalEliteController],
  providers: [
    GlobalEliteProjectsService,
    GlobalEliteApplicationsService,
    GlobalEliteDocumentsService,
    GlobalEliteProgressService,
  ],
  exports: [GlobalEliteProjectsService, GlobalEliteApplicationsService],
})
export class GlobalEliteModule {}