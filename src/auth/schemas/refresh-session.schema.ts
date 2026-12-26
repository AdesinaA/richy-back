import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { SchemaTypes, Types } from 'mongoose';

export type RefreshSessionDocument = import('mongoose').HydratedDocument<RefreshSession>;

export enum SessionRevokeReason {
  Logout = 'LOGOUT',
  Rotated = 'ROTATED',
  ReuseDetected = 'REUSE_DETECTED',
  PasswordReset = 'PASSWORD_RESET',
  AccountBlocked = 'ACCOUNT_BLOCKED',
  Expired = 'EXPIRED',
}

/**
 * One refresh-token session. Rotation revokes the presented session and creates
 * a successor in the same `familyId`; presenting a revoked token again means
 * the family was compromised and every session in it is revoked.
 */
@Schema({ timestamps: true, collection: 'sessions', versionKey: false })
export class RefreshSession {
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Member', required: true })
  memberId!: Types.ObjectId;

  /** Peppered hash of the refresh token; the raw token is never stored. */
  @Prop({ type: String, required: true, select: false })
  tokenHash!: string;

  @Prop({ type: String, required: true })
  familyId!: string;

  @Prop({ type: Date, required: true })
  expiresAt!: Date;

  @Prop({ type: Date, default: null })
  revokedAt!: Date | null;

  @Prop({ type: String, default: null })
  revokedReason!: SessionRevokeReason | null;

  @Prop({ type: SchemaTypes.ObjectId, default: null })
  replacedBySessionId!: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  lastUsedAt!: Date | null;

  @Prop({ type: String, default: null })
  userAgentHash!: string | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const RefreshSessionSchema = SchemaFactory.createForClass(RefreshSession);

RefreshSessionSchema.index({ tokenHash: 1 }, { unique: true, name: 'uniq_tokenHash' });
RefreshSessionSchema.index({ familyId: 1 }, { name: 'familyId' });
RefreshSessionSchema.index({ memberId: 1, revokedAt: 1 }, { name: 'member_active_sessions' });
// Expired sessions are removed by MongoDB; a revoked/active lookup never matches
// an expired document because `expiresAt` is always checked explicitly as well.
RefreshSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'ttl_expiresAt' });