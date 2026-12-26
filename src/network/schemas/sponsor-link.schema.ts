import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { Member } from '../../members/schemas/member.schema';
import { RelationshipStatus } from '../enums/relationship-status.enum';

export type SponsorLinkDocument = HydratedDocument<SponsorLink>;

/**
 * Sponsor genealogy: one `ACTIVE` document per sponsored member recording who
 * personally referred them. The document is created once at enrolment and is
 * immutable under ordinary member operations; `SUPERSEDED` records exist only
 * for an explicit, audited administrative correction (not part of this phase).
 *
 * Only relationship data and public identifiers are stored here — no member
 * profile fields are duplicated.
 */
@Schema({ timestamps: true, collection: 'sponsor_links', versionKey: false })
export class SponsorLink {
  /** Internal id of the referred member. */
  @Prop({ type: Types.ObjectId, ref: Member.name, required: true })
  memberRef!: Types.ObjectId;

  /** Public member id of the referred member (safe to expose). */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  memberPublicId!: string;

  /** Internal id of the direct sponsor. */
  @Prop({ type: Types.ObjectId, ref: Member.name, required: true })
  sponsorRef!: Types.ObjectId;

  /** Public member id of the direct sponsor (safe to expose). */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  sponsorPublicId!: string;

  /** Snapshot of the sponsor's referral code at enrolment time. */
  @Prop({ type: String, required: true, trim: true, uppercase: true, maxlength: 32 })
  sponsorCode!: string;

  /**
   * Materialised sponsor ancestry, root first, ending with the direct sponsor.
   * `ancestors.length === depth` holds for every valid record.
   */
  @Prop({ type: [Types.ObjectId], default: [] })
  ancestors!: Types.ObjectId[];

  /** Sponsor generation of the member: 1 = direct referral, 2 = second generation, … */
  @Prop({ type: Number, required: true, min: 1 })
  depth!: number;

  @Prop({
    type: String,
    enum: Object.values(RelationshipStatus),
    default: RelationshipStatus.Active,
    required: true,
  })
  status!: RelationshipStatus;

  @Prop({ type: Date, default: null })
  endedAt!: Date | null;

  @Prop({ type: String, trim: true, maxlength: 64, default: null })
  endedByMemberId!: string | null;

  @Prop({ type: String, trim: true, maxlength: 500, default: null })
  endReason!: string | null;

  createdAt?: Date;
  updatedAt?: Date;
}

export const SponsorLinkSchema = SchemaFactory.createForClass(SponsorLink);

// One active sponsor per member: prevents duplicate relationships and makes the
// relationship immutable for ordinary operations.
SponsorLinkSchema.index(
  { memberRef: 1 },
  {
    unique: true,
    partialFilterExpression: { status: RelationshipStatus.Active },
    name: 'uniq_active_sponsor_member',
  },
);

// Direct referral listings (paginated, oldest first).
SponsorLinkSchema.index(
  { sponsorRef: 1, status: 1, createdAt: 1 },
  { name: 'sponsor_direct_referrals' },
);

// Descendant queries and generation counts (multikey on the ancestor path).
SponsorLinkSchema.index(
  { ancestors: 1, depth: 1, status: 1 },
  { name: 'sponsor_descendants' },
);