import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession } from 'mongoose';
import { Model } from 'mongoose';
import {
  CommissionEntityType,
  CommissionEvent,
  CommissionEventDocument,
} from './schemas/commission-event.schema';

export interface CommissionEventInput {
  entityType: CommissionEntityType;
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
 * Append-only audit trail writer for cycles, approvals, commissions and
 * commission rules. Only inserts are exposed.
 */
@Injectable()
export class CommissionEventsService {
  constructor(
    @InjectModel(CommissionEvent.name)
    private readonly eventModel: Model<CommissionEventDocument>,
  ) {}

  async record(input: CommissionEventInput, session?: ClientSession): Promise<void> {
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

  async timeline(entityType: CommissionEntityType, entityId: string): Promise<CommissionEventDocument[]> {
    return this.eventModel
      .find({ entityType, entityId: entityId.trim().toUpperCase() })
      .sort({ at: 1, _id: 1 })
      .exec();
  }
}