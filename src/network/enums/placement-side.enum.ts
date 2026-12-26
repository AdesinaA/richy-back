/** Side of the binary tree a member occupies under its placement parent. */
export enum PlacementSide {
  Left = 'LEFT',
  Right = 'RIGHT',
}

export const PLACEMENT_SIDES: PlacementSide[] = [PlacementSide.Left, PlacementSide.Right];

export function oppositeSide(side: PlacementSide): PlacementSide {
  return side === PlacementSide.Left ? PlacementSide.Right : PlacementSide.Left;
}