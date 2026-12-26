import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import { Model, Types } from 'mongoose';
import {
  RefreshSession,
  RefreshSessionDocument,
  SessionRevokeReason,
} from './schemas/refresh-session.schema';

export type RotationOutcome =
  | { kind: 'rotated'; memberId: string; sessionId: string; familyId: string }
  | { kind: 'unknown' }
  | { kind: 'reuse'; memberId: string; familyId: string }
  | { kind: 'expired'; memberId: string };

export interface CreateSessionInput {
  memberId: string;
  tokenHash: string;
  expiresAt: Date;
  familyId?: string;
  userAgentHash?: string | null;
}

/**
 * Persistence and lifecycle of refresh-token sessions. Only token hashes are
 * stored; rotation revokes the presented session and issues a successor in the
 * same family, and reuse of an already rotated/revoked token revokes the whole
 * family.
 */
@Injectable()
export class SessionsService {
  constructor(
    @InjectModel(RefreshSession.name) private readonly sessionModel: Model<RefreshSessionDocument>,
  ) {}

  async create(input: CreateSessionInput): Promise<RefreshSessionDocument> {
    return this.sessionModel.create({
      memberId: new Types.ObjectId(input.memberId),
      tokenHash: input.tokenHash,
      familyId: input.familyId ?? randomUUID(),
      expiresAt: input.expiresAt,
      revokedAt: null,
      revokedReason: null,
      replacedBySessionId: null,
      lastUsedAt: null,
      userAgentHash: input.userAgentHash ?? null,
    });
  }

  async rotate(input: {
    presentedTokenHash: string;
    nextTokenHash: string;
    nextExpiresAt: Date;
  }): Promise<RotationOutcome> {
    const session = await this.sessionModel.findOne({ tokenHash: input.presentedTokenHash }).exec();
    if (!session) {
      return { kind: 'unknown' };
    }

    const memberId = session.memberId.toString();
    const now = new Date();

    if (session.revokedAt) {
      await this.revokeFamily(session.familyId, SessionRevokeReason.ReuseDetected);
      return { kind: 'reuse', memberId, familyId: session.familyId };
    }

    if (session.expiresAt.getTime() <= now.getTime()) {
      await this.sessionModel
        .updateOne({ _id: session._id, revokedAt: null }, { $set: { revokedAt: now, revokedReason: SessionRevokeReason.Expired } })
        .exec();
      return { kind: 'expired', memberId };
    }

    // Claim the session atomically: a concurrent refresh with the same token
    // loses this update and is treated as reuse.
    const claim = await this.sessionModel
      .updateOne(
        { _id: session._id, revokedAt: null },
        {
          $set: {
            revokedAt: now,
            revokedReason: SessionRevokeReason.Rotated,
            lastUsedAt: now,
          },
        },
      )
      .exec();

    if (claim.modifiedCount === 0) {
      await this.revokeFamily(session.familyId, SessionRevokeReason.ReuseDetected);
      return { kind: 'reuse', memberId, familyId: session.familyId };
    }

    const successor = await this.create({
      memberId,
      tokenHash: input.nextTokenHash,
      expiresAt: input.nextExpiresAt,
      familyId: session.familyId,
    });
    await this.sessionModel
      .updateOne({ _id: session._id }, { $set: { replacedBySessionId: successor._id } })
      .exec();

    return {
      kind: 'rotated',
      memberId,
      sessionId: successor._id.toString(),
      familyId: session.familyId,
    };
  }

  /** Revokes the session a refresh token belongs to (logout). Idempotent. */
  async revokeByTokenHash(tokenHash: string, reason: SessionRevokeReason): Promise<boolean> {
    const result = await this.sessionModel
      .updateOne(
        { tokenHash, revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: reason, lastUsedAt: new Date() } },
      )
      .exec();
    return result.modifiedCount > 0;
  }

  async revokeBySessionId(memberId: string, sessionId: string, reason: SessionRevokeReason): Promise<boolean> {
    if (!Types.ObjectId.isValid(sessionId)) {
      return false;
    }
    const result = await this.sessionModel
      .updateOne(
        { _id: new Types.ObjectId(sessionId), memberId: new Types.ObjectId(memberId), revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: reason, lastUsedAt: new Date() } },
      )
      .exec();
    return result.modifiedCount > 0;
  }

  async revokeFamily(familyId: string, reason: SessionRevokeReason): Promise<number> {
    const result = await this.sessionModel
      .updateMany(
        { familyId, revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: reason } },
      )
      .exec();
    return result.modifiedCount;
  }

  async revokeAllForMember(memberId: string, reason: SessionRevokeReason): Promise<number> {
    const result = await this.sessionModel
      .updateMany(
        { memberId: new Types.ObjectId(memberId), revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: reason } },
      )
      .exec();
    return result.modifiedCount;
  }

  async countActiveForMember(memberId: string): Promise<number> {
    return this.sessionModel
      .countDocuments({
        memberId: new Types.ObjectId(memberId),
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      })
      .exec();
  }

  /** True when the session exists, is not revoked and has not expired. */
  async isSessionActive(memberId: string, sessionId: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(sessionId)) {
      return false;
    }
    const count = await this.sessionModel
      .countDocuments({
        _id: new Types.ObjectId(sessionId),
        memberId: new Types.ObjectId(memberId),
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      })
      .exec();
    return count > 0;
  }
}