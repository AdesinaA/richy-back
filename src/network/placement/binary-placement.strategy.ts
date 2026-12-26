import type { PlacementMethod } from '../enums/placement-method.enum';
import type { PlacementSide } from '../enums/placement-side.enum';

/** DI token for the active spillover strategy. */
export const BINARY_PLACEMENT_STRATEGY = 'BINARY_PLACEMENT_STRATEGY';

/** A member already placed in the binary tree. */
export interface PlacedNode {
  /** Internal MongoDB id as a string. */
  internalId: string;
  /** Public member id. */
  publicId: string;
  /** Absolute binary tree depth (root = 0). */
  depth: number;
  /** Materialised binary ancestry, root first, ending with the parent. */
  ancestors: string[];
}

/** Read-only view of the binary tree used by placement strategies. */
export interface BinaryTreeReader {
  /** Occupied immediate children of a member (or of the tree root). */
  getChildren(parentInternalId: string): Promise<{ left: PlacedNode | null; right: PlacedNode | null }>;
}

export interface PlacementRequest {
  /** The sponsor whose structure the new member is placed into. */
  sponsor: { internalId: string; publicId: string };
  /** The sponsor's own placement, or `null` when the sponsor is a binary root. */
  sponsorPlacement: PlacedNode | null;
  /** Preferred starting branch. Never a placement instruction on its own. */
  preferredSide: PlacementSide;
}

export interface PlacementDecision {
  parent: { internalId: string; publicId: string };
  side: PlacementSide;
  method: PlacementMethod;
  /** Absolute depth the placed member will occupy. */
  depth: number;
  /** Materialised binary ancestry for the placed member (root first, parent last). */
  ancestors: string[];
}

/**
 * Placement strategy port. The engine calls `selectPosition` with a fresh view
 * of the tree and writes the resulting decision; the strategy itself never
 * writes. Swapping the spillover policy means providing another implementation
 * of this interface — no changes to the enrolment or placement services.
 */
export interface BinaryPlacementStrategy {
  readonly name: string;
  /**
   * Returns the first available position for the request, or `null` when no
   * position can be offered within the strategy's bounds.
   */
  selectPosition(request: PlacementRequest, reader: BinaryTreeReader): Promise<PlacementDecision | null>;
}