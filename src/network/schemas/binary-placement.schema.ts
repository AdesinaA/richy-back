import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { HydratedDocument } from 'mongoose';
import { Member } from '../../members/schemas/member.schema';
import { PlacementMethod } from '../enums/placement-method.enum';
import { PlacementSide } from '../enums/placement-side.enum';
import { RelationshipStatus } from '../enums/relationship-status.enum';

export type BinaryPlacementDocument = HydratedDocument<BinaryPlacement>;

/**
 * Binary placement: one `ACTIVE` document per placed member describing the
 * physical position in the two-branch network. Placement is independent of
 * sponsor genealogy and is assigned by the backend placement engine only.
 */
@Schema({ timestamps: true, collection: 'binary_placements', versionKey: false })
export class BinaryPlacement {
  /** Internal id of the placed member. */
  @Prop({ type: Types.ObjectId, ref: Member.name, required: true })
  memberRef!: Types.ObjectId;

  /** Public member id of the placed member. */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  memberPublicId!: string;

  /** Internal id of the binary placement parent. */
  @Prop({ type: Types.ObjectId, ref: Member.name, required: true })
  parentRef!: Types.ObjectId;

  /** Public member id of the binary placement parent. */
  @Prop({ type: String, required: true, trim: true, maxlength: 32 })
  parentPublicId!: string;

  @Prop({ type: String, enum: Object.values(PlacementSide), required: true })
  side!: PlacementSide;

  @Prop({ type: String, enum: Object.values(PlacementMethod), required: true })
  method!: PlacementMethod;

  /**
   * Materialised binary ancestry, root first, ending with the parent.
   * `ancestors.length === depth` holds for every valid record.
   */
  @Prop({ type: [Types.ObjectId], default: [] })
  ancestors!: Types.ObjectId[];

  /** Binary tree depth of the placed member (1 = direct child of the tree root, …). */
  @Prop({ type: Number, required: true, min: 1 })
  depth!: number;

  @Prop({ type: Date, default: () => new Date(), required: true })
  placedAt!: Date;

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

export const BinaryPlacementSchema = SchemaFactory.createForClass(BinaryPlacement);

// A member can hold exactly one active placement: prevents duplicate placements.
BinaryPlacementSchema.index(
  { memberRef: 1 },
  {
    unique: true,
    partialFilterExpression: { status: RelationshipStatus.Active },
    name: 'uniq_active_placement_member',
  },
);

// At most one active LEFT child and one active RIGHT child per parent. This is
// the database-level capacity guarantee for concurrent registrations.
BinaryPlacementSchema.index(
  { parentRef: 1, side: 1 },
  {
    unique: true,
    partialFilterExpression: { status: RelationshipStatus.Active },
    name: 'uniq_active_placement_slot',
  },
);

// Immediate child lookups (both sides).
BinaryPlacementSchema.index({ parentRef: 1, status: 1 }, { name: 'placement_children' });

// Binary subtree traversal and counts (multikey on the binary ancestor path).
BinaryPlacementSchema.index(
  { ancestors: 1, depth: 1, status: 1 },
  { name: 'placement_subtree' },
);