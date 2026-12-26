/**
 * Relationship documents are append-only: an `ACTIVE` record is the current
 * relationship, `SUPERSEDED` records are retained as immutable audit history.
 * Ordinary member operations never change either field.
 */
export enum RelationshipStatus {
  Active = 'ACTIVE',
  Superseded = 'SUPERSEDED',
}