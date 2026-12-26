import { Injectable, Optional } from '@nestjs/common';
import { PlacementMethod } from '../enums/placement-method.enum';
import { oppositeSide, PlacementSide } from '../enums/placement-side.enum';
import type {
  BinaryPlacementStrategy,
  BinaryTreeReader,
  PlacedNode,
  PlacementDecision,
  PlacementRequest,
} from './binary-placement.strategy';

/** Upper bound on how far a single placement search may descend. */
export const DEFAULT_MAX_PLACEMENT_DEPTH = 64;

const slotOf = (
  children: { left: PlacedNode | null; right: PlacedNode | null },
  side: PlacementSide,
): PlacedNode | null => (side === PlacementSide.Left ? children.left : children.right);

/**
 * Recommended default spillover policy (pending business approval):
 *
 * 1. Start in the sponsor's preferred branch (LEFT unless a preferred side was
 *    supplied at registration).
 * 2. If the branch slot directly under the sponsor is free, place DIRECT there.
 * 3. Otherwise search that branch breadth-first, inspecting LEFT before RIGHT
 *    at every level, and take the first free slot (recorded as SPILLOVER).
 * 4. Only when the entire preferred branch is full, repeat the breadth-first
 *    search in the opposite branch.
 * 5. Search is bounded by `maxDepth`; `null` is returned when nothing is found.
 */
@Injectable()
export class BreadthFirstLeftFirstStrategy implements BinaryPlacementStrategy {
  readonly name = 'breadth-first-left-first';
  private readonly maxDepth: number;

  constructor(@Optional() maxDepth?: number) {
    this.maxDepth = maxDepth ?? DEFAULT_MAX_PLACEMENT_DEPTH;
  }

  async selectPosition(request: PlacementRequest, reader: BinaryTreeReader): Promise<PlacementDecision | null> {
    const sponsorDepth = request.sponsorPlacement?.depth ?? 0;
    if (sponsorDepth + 1 > this.maxDepth) {
      return null;
    }

    const sponsorAncestors = request.sponsorPlacement?.ancestors ?? [];
    const sponsorChildren = await reader.getChildren(request.sponsor.internalId);
    const branches: PlacementSide[] = [request.preferredSide, oppositeSide(request.preferredSide)];

    for (const branch of branches) {
      const branchRoot = slotOf(sponsorChildren, branch);
      if (!branchRoot) {
        return {
          parent: request.sponsor,
          side: branch,
          method: PlacementMethod.Direct,
          depth: sponsorDepth + 1,
          ancestors: [...sponsorAncestors, request.sponsor.internalId],
        };
      }
      const spillover = await this.searchBranch(branchRoot, reader);
      if (spillover) {
        return spillover;
      }
    }

    return null;
  }

  /** Breadth-first search of one branch, LEFT inspected before RIGHT at each level. */
  private async searchBranch(root: PlacedNode, reader: BinaryTreeReader): Promise<PlacementDecision | null> {
    const queue: PlacedNode[] = [root];
    const visited = new Set<string>([root.internalId]);

    while (queue.length > 0) {
      const node = queue.shift() as PlacedNode;
      if (node.depth + 1 > this.maxDepth) {
        continue;
      }
      const children = await reader.getChildren(node.internalId);
      for (const side of [PlacementSide.Left, PlacementSide.Right]) {
        const child = slotOf(children, side);
        if (!child) {
          return {
            parent: { internalId: node.internalId, publicId: node.publicId },
            side,
            method: PlacementMethod.Spillover,
            depth: node.depth + 1,
            ancestors: [...node.ancestors, node.internalId],
          };
        }
        if (!visited.has(child.internalId)) {
          visited.add(child.internalId);
          queue.push(child);
        }
      }
    }

    return null;
  }
}