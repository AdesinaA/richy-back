/** How a member reached its binary position. */
export enum PlacementMethod {
  /** Placed directly in the sponsor's own binary slot. */
  Direct = 'DIRECT',
  /** Placed in another member's slot because the sponsor's branch was occupied. */
  Spillover = 'SPILLOVER',
}