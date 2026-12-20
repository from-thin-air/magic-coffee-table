import type { Artifact } from '../discovery/types.js';

/**
 * Why an artifact is retained. Workflow continuity: the first three.
 * Branch heads: the next three. Safety: the last three.
 */
export type RetainCode =
  | 'latest-successful-run'
  | 'after-latest-successful-run'
  | 'never-succeeded'
  | 'branch-head'
  | 'pull-request-head'
  | 'pull-request-merge-commit'
  | 'non-terminal-run'
  | 'unknown-run'
  | 'ambiguous-metadata';

/** Why an artifact is eligible for deletion. */
export type DeleteCode =
  | 'superseded-by-successful-run'
  | 'branch-no-longer-active'
  | 'not-a-current-head';

export interface Reason<Code extends string = RetainCode | DeleteCode> {
  code: Code;
  message: string;
}

export type ArtifactDecision =
  | { outcome: 'retain'; artifact: Artifact; reasons: Reason<RetainCode>[] }
  | { outcome: 'delete'; artifact: Artifact; reasons: Reason<DeleteCode>[] };

export interface StorageTotals {
  artifacts: number;
  bytes: number;
}

export interface RetentionPlan {
  /** Every artifact exactly once, ordered by artifact ID. */
  decisions: ArtifactDecision[];
  /** The decisions to delete, in the same order. */
  deletionPlan: Extract<ArtifactDecision, { outcome: 'delete' }>[];
  discovered: StorageTotals;
  retained: StorageTotals;
  eligible: StorageTotals;
}
