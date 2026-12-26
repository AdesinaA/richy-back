import { Module } from '@nestjs/common';
import { PasswordService } from '../auth/password.service';
import { MembersModule } from '../members/members.module';
import { AdminBootstrapService } from './admin-bootstrap.service';

/**
 * Operator-only provisioning module (Phase 10.6, F-4). It registers **no**
 * controller: the service is reachable only from the `bootstrap:admin` CLI, so
 * there is no unauthenticated administrative registration surface.
 */
@Module({
  imports: [MembersModule],
  providers: [PasswordService, AdminBootstrapService],
  exports: [AdminBootstrapService],
})
export class AdminBootstrapModule {}