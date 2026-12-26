import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession } from 'mongoose';
import { Model } from 'mongoose';
import {
  InvestmentEntityType,
  InvestmentEvent,
  InvestmentEventDocument,
} from './schemas/investment-event.schema';

export interface InvestmentEventInput {
  entityType: InvestmentEntityType;
  entityId: string;
  entityRef?: unknown | null;
  action: string;
  actorMemberId?: string | null;
  actorRole?: string | null;
  previousStatus?: string | null;
  newStatus?: string | null;
  at?: Date;
  metadata?: Record<string, string | number | boolean | null> | null;
}

/**
 * Append-only audit trail writer. Only inserts are exposed: nothing in the
 * codebase can edit or delete a recorded event.
 */
@Injectable()
export class InvestmentEventsService {
  constructor(
    @InjectModel(InvestmentEvent.name) private readonly eventModel: Model<InvestmentEventDocument>,
  ) {}

  async record(input: InvestmentEventInput, session?: ClientSession): Promise<void> {
    await this.eventModel.create(
      [
        {
          entityType: input.entityType,
          entityId: input.entityId,
          entityRef: input.entityRef ?? null,
          action: input.action,
          actorMemberId: input.actorMemberId ?? null,
          actorRole: input.actorRole ?? null,
          previousStatus: input.previousStatus ?? null,
          newStatus: input.newStatus ?? null,
          at: input.at ?? new Date(),
          metadata: input.metadata ?? null,
        },
      ],
      session ? { session } : {},
    );
  }

  async timeline(entityType: InvestmentEntityType, entityId: string): Promise<InvestmentEventDocument[]> {
    return this.eventModel
      .find({ entityType, entityId: entityId.trim().toUpperCase() })
      .sort({ at: 1, _id: 1 })
      .exec();
  }
}