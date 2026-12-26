import { HttpStatus, Injectable, Inject } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import { setTimeout as sleep } from 'node:timers/promises';
import { AppException } from '../../common/exceptions/app.exception';
import { MemberDocument } from '../../members/schemas/member.schema';
import { PlacementSide } from '../enums/placement-side.enum';
import { RelationshipStatus } from '../enums/relationship-status.enum';
import { isDuplicateKeyError, isPlacementConflictError, isPlacementSlotConflict } from '../network-errors.util';
import {
  BINARY_PLACEMENT_STRATEGY,
  type BinaryPlacementStrategy,
  type BinaryTreeReader,
  type PlacedNode,
  type PlacementDecision,
} from '../placement/binary-placement.strategy';
import { BinaryPlacement, BinaryPlacementDocument } from '../schemas/binary-placement.schema';

export interface PlaceMemberInput {
  member: MemberDocument;
  sponsor: MemberDocument;
  preferredSide: PlacementSide;
  session?: ClientSession;
}

export interface BinaryChildren {
  left: BinaryPlacementDocument | null;
  right: BinaryPlacementDocument | null;
}

export interface BinarySubtree {
  nodes: BinaryPlacementDocument[];
  truncated: boolean;
  maxDepth: number;
}

const MAX_PLACEMENT_ATTEMPTS = 10;

const toObjectId = (value: string): Types.ObjectId | null =>
  Types.ObjectId.isValid(value) ? new Types.ObjectId(value) : null;

/**
 * Binary placement engine. The engine owns the write path: the configured
 * strategy only *selects* a position from a fresh view of the tree and the
 * database uniqueness indexes (`uniq_active_placement_slot`,
 * `uniq_active_placement_member`) arbitrate concurrent claims, so a contested
 * slot is re-planned rather than double-booked.
 */
@Injectable()
export class BinaryPlacementService {
  constructor(
    @InjectModel(BinaryPlacement.name) private readonly placementModel: Model<BinaryPlacementDocument>,
    @Inject(BINARY_PLACEMENT_STRATEGY) private readonly strategy: BinaryPlacementStrategy,
  ) {}

  /** Active placement of a member, or `null` when the member is a binary root / unplaced. */
  async getActivePlacement(memberInternalId: string, session?: ClientSession): Promise<BinaryPlacementDocument | null> {
    const memberRef = toObjectId(memberInternalId);
    if (!memberRef) {
      return null;
    }
    const query = this.placementModel.findOne({ memberRef, status: RelationshipStatus.Active });
    if (session) {
      query.session(session);
    }
    return query.exec();
  }

  /** Immediate binary children of a member. */
  async getChildren(parentInternalId: string, session?: ClientSession): Promise<BinaryChildren> {
    const parentRef = toObjectId(parentInternalId);
    if (!parentRef) {
      return { left: null, right: null };
    }
    const query = this.placementModel.find({ parentRef, status: RelationshipStatus.Active });
    if (session) {
      query.session(session);
    }
    const children = await query.exec();
    return {
      left: children.find((child) => child.side === PlacementSide.Left) ?? null,
      right: children.find((child) => child.side === PlacementSide.Right) ?? null,
    };
  }

  /**
   * Plans and persists a placement. Throws typed conflicts for self-placement,
   * cycles, duplicate placement, no available position and contested slots.
   */
  async placeMember(input: PlaceMemberInput): Promise<BinaryPlacementDocument> {
    const decision = await this.computeDecision(input);
    try {
      const [created] = await this.placementModel.create(
        [
          {
            memberRef: input.member._id,
            memberPublicId: input.member.memberId,
            parentRef: new Types.ObjectId(decision.parent.internalId),
            parentPublicId: decision.parent.publicId,
            side: decision.side,
            method: decision.method,
            ancestors: decision.ancestors.map((id) => new Types.ObjectId(id)),
            depth: decision.depth,
            placedAt: new Date(),
            status: RelationshipStatus.Active,
            endedAt: null,
            endedByMemberId: null,
            endReason: null,
          },
        ],
        input.session ? { session: input.session } : {},
      );
      return created;
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        if (isPlacementSlotConflict(error)) {
          throw new AppException(
            'PLACEMENT_CONFLICT',
            'The selected binary position was claimed concurrently',
            HttpStatus.CONFLICT,
          );
        }
        throw new AppException(
          'PLACEMENT_ALREADY_ASSIGNED',
          'This member already has an active binary placement',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  /**
   * Re-plans on contested slots. Only for the non-transactional path: inside a
   * MongoDB transaction the whole enrolment transaction is retried instead.
   */
  async placeMemberWithRetry(input: PlaceMemberInput, attempts: number = MAX_PLACEMENT_ATTEMPTS): Promise<BinaryPlacementDocument> {
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await this.placeMember(input);
      } catch (error) {
        if (attempt < attempts && isPlacementConflictError(error)) {
          await sleep(5 + Math.floor(Math.random() * 20));
          continue;
        }
        throw error;
      }
    }
    throw new AppException(
      'PLACEMENT_CONFLICT',
      'The binary placement could not be completed due to concurrent activity',
      HttpStatus.CONFLICT,
    );
  }

  /** Runs the configured strategy against a fresh view of the tree. */
  private async computeDecision(input: PlaceMemberInput): Promise<PlacementDecision> {
    const memberId = String(input.member._id);
    const sponsorId = String(input.sponsor._id);

    if (memberId === sponsorId) {
      throw new AppException(
        'SELF_PLACEMENT_FORBIDDEN',
        'A member cannot be placed under themselves',
        HttpStatus.CONFLICT,
      );
    }

    const existingPlacement = await this.getActivePlacement(memberId, input.session);
    if (existingPlacement) {
      throw new AppException(
        'PLACEMENT_ALREADY_ASSIGNED',
        'This member already has an active binary placement',
        HttpStatus.CONFLICT,
      );
    }

    const sponsorPlacement = await this.getActivePlacement(sponsorId, input.session);
    const sponsorNode = sponsorPlacement ? this.asPlacedNode(sponsorPlacement) : null;
    if (sponsorNode && (sponsorNode.internalId === memberId || sponsorNode.ancestors.includes(memberId))) {
      throw new AppException(
        'BINARY_PLACEMENT_CYCLE',
        'This placement would create a cycle in the binary tree',
        HttpStatus.CONFLICT,
      );
    }

    const reader: BinaryTreeReader = {
      getChildren: async (parentInternalId: string) => {
        const children = await this.getChildren(parentInternalId, input.session);
        return {
          left: children.left ? this.asPlacedNode(children.left) : null,
          right: children.right ? this.asPlacedNode(children.right) : null,
        };
      },
    };

    const decision = await this.strategy.selectPosition(
      {
        sponsor: { internalId: sponsorId, publicId: input.sponsor.memberId },
        sponsorPlacement: sponsorNode,
        preferredSide: input.preferredSide,
      },
      reader,
    );

    if (!decision) {
      throw new AppException(
        'PLACEMENT_UNAVAILABLE',
        'No binary position is available for this sponsor',
        HttpStatus.CONFLICT,
      );
    }
    // Defence in depth: never accept a decision that would place the member under itself.
    if (decision.parent.internalId === memberId || decision.ancestors.includes(memberId)) {
      throw new AppException(
        'BINARY_PLACEMENT_CYCLE',
        'This placement would create a cycle in the binary tree',
        HttpStatus.CONFLICT,
      );
    }
    return decision;
  }

  private asPlacedNode(doc: BinaryPlacementDocument): PlacedNode {
    return {
      internalId: String(doc.memberRef),
      publicId: doc.memberPublicId,
      depth: doc.depth,
      ancestors: doc.ancestors.map((ancestor) => String(ancestor)),
    };
  }

  /** Number of strict binary descendants of a member (bounded by relative depth). */
  async countDescendants(memberInternalId: string, maxRelativeDepth?: number): Promise<number> {
    const memberRef = toObjectId(memberInternalId);
    if (!memberRef) {
      return 0;
    }
    const filter: Record<string, unknown> = { ancestors: memberRef, status: RelationshipStatus.Active };
    if (maxRelativeDepth !== undefined) {
      const placement = await this.getActivePlacement(memberInternalId);
      const baseDepth = placement?.depth ?? 0;
      filter.depth = { $lte: baseDepth + maxRelativeDepth };
    }
    return this.placementModel.countDocuments(filter).exec();
  }

  /**
   * Level-by-level subtree traversal (one query per level via the children
   * index), bounded by relative depth. Never walks more than `maxRelativeDepth`
   * levels below the member.
   */
  async getSubtree(memberInternalId: string, maxRelativeDepth: number): Promise<BinarySubtree> {
    const rootRef = toObjectId(memberInternalId);
    if (!rootRef || maxRelativeDepth < 1) {
      return { nodes: [], truncated: false, maxDepth: maxRelativeDepth };
    }

    const nodes: BinaryPlacementDocument[] = [];
    let frontier: Types.ObjectId[] = [rootRef];
    let truncated = false;

    for (let level = 1; level <= maxRelativeDepth && frontier.length > 0; level += 1) {
      const found = await this.placementModel
        .find({ parentRef: { $in: frontier }, status: RelationshipStatus.Active })
        .sort({ side: 1, createdAt: 1 })
        .exec();
      if (found.length === 0) {
        break;
      }
      nodes.push(...found);
      const nextFrontier = found.map((node) => node.memberRef);
      if (level === maxRelativeDepth) {
        const deeper = await this.placementModel
          .exists({ parentRef: { $in: nextFrontier }, status: RelationshipStatus.Active })
          .exec();
        truncated = deeper !== null;
        break;
      }
      frontier = nextFrontier;
    }

    return { nodes, truncated, maxDepth: maxRelativeDepth };
  }

  /** Full placement history for a member (active and superseded). */
  async getPlacementHistory(memberInternalId: string): Promise<BinaryPlacementDocument[]> {
    const memberRef = toObjectId(memberInternalId);
    if (!memberRef) {
      return [];
    }
    return this.placementModel.find({ memberRef }).sort({ createdAt: 1 }).exec();
  }

  /** Compensation helper for enrolment rollback on deployments without transactions. */
  async deleteActivePlacementsForMember(memberInternalId: string): Promise<void> {
    const memberRef = toObjectId(memberInternalId);
    if (!memberRef) {
      return;
    }
    await this.placementModel.deleteOne({ memberRef, status: RelationshipStatus.Active }).exec();
  }
}