import { branchKey, type WorkflowRun } from '../discovery/types.js';

export function isSuccessful(run: WorkflowRun): boolean {
  return run.status === 'completed' && run.conclusion === 'success';
}

/** A run is only final once it has completed with a recorded conclusion. */
export function isTerminal(run: WorkflowRun): boolean {
  return run.status === 'completed' && run.conclusion !== null;
}

/**
 * Orders runs of one workflow. The run number is assigned at creation and is
 * kept when a run is rerun, so unlike timestamps it is unaffected by reruns
 * and clock skew; the run ID breaks any tie.
 */
export function compareRuns(a: WorkflowRun, b: WorkflowRun): number {
  return a.runNumber - b.runNumber || a.id - b.id;
}

export type RunContinuity =
  | {
      status:
        | 'latest-successful-run'
        | 'after-latest-successful-run'
        | 'never-succeeded';
      branch: string;
    }
  | {
      status: 'superseded';
      branch: string;
      /** The later successful run that made this one redundant. */
      lastSuccess: WorkflowRun;
    };

/**
 * Applies workflow continuity to every run on an active branch. Runs are
 * grouped by workflow ID and branch identity (repository and name). Within a
 * group, the latest successful run and everything after it is protected, or
 * the whole group if it has never succeeded.
 *
 * Runs on other branches, or with unknown branch identity, are absent from the
 * result.
 */
export function assessContinuity(
  runs: readonly WorkflowRun[],
  activeBranches: ReadonlySet<string>,
): Map<number, RunContinuity> {
  const groups = new Map<string, { branch: string; runs: WorkflowRun[] }>();
  for (const run of runs) {
    if (run.headBranch === null || run.headRepositoryId === null) continue;
    if (!activeBranches.has(branchKey(run.headRepositoryId, run.headBranch))) {
      continue;
    }
    const key = `${String(run.workflowId)}|${branchKey(run.headRepositoryId, run.headBranch)}`;
    const group = groups.get(key) ?? { branch: run.headBranch, runs: [] };
    group.runs.push(run);
    groups.set(key, group);
  }

  const result = new Map<number, RunContinuity>();
  for (const { branch, runs: group } of groups.values()) {
    group.sort(compareRuns);
    const lastSuccess = group.findLast(isSuccessful);

    for (const run of group) {
      if (!lastSuccess) {
        result.set(run.id, { status: 'never-succeeded', branch });
      } else if (run === lastSuccess) {
        result.set(run.id, { status: 'latest-successful-run', branch });
      } else if (compareRuns(run, lastSuccess) > 0) {
        result.set(run.id, { status: 'after-latest-successful-run', branch });
      } else {
        result.set(run.id, { status: 'superseded', branch, lastSuccess });
      }
    }
  }
  return result;
}
