import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../audit/audit.module';
import { MembersModule } from '../members/members.module';
import { NetworkAdminController } from './network-admin.controller';
import { NetworkController } from './network.controller';
import { BINARY_PLACEMENT_STRATEGY } from './placement/binary-placement.strategy';
import { BreadthFirstLeftFirstStrategy } from './placement/breadth-first-left-first.strategy';
import { BinaryPlacement, BinaryPlacementSchema } from './schemas/binary-placement.schema';
import { SponsorLink, SponsorLinkSchema } from './schemas/sponsor-link.schema';
import { BinaryPlacementService } from './services/binary-placement.service';
import { NetworkEnrolmentService } from './services/network-enrolment.service';
import { NetworkQueryService } from './services/network-query.service';
import { SponsorGenealogyService } from './services/sponsor-genealogy.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SponsorLink.name, schema: SponsorLinkSchema },
      { name: BinaryPlacement.name, schema: BinaryPlacementSchema },
    ]),
    MembersModule,
    AuditModule,
  ],
  controllers: [NetworkController, NetworkAdminController],
  providers: [
    SponsorGenealogyService,
    BinaryPlacementService,
    NetworkEnrolmentService,
    NetworkQueryService,
    { provide: BINARY_PLACEMENT_STRATEGY, useClass: BreadthFirstLeftFirstStrategy },
  ],
  exports: [NetworkEnrolmentService, SponsorGenealogyService, BinaryPlacementService],
})
export class NetworkModule {}