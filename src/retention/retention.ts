import {
  type Artifact,
  type Branch,
  branchKey,
  type PullRequest,
  type RepositoryState,
  type WorkflowRun,
} from '../discovery/types.js';
import {
  assessContinuity,
  isTerminal,
  type RunContinuity,
} from './continuity.js';
import type {
  ArtifactDecision,
  DeleteCode,
  Reason,
  RetainCode,
  RetentionPlan,
  StorageTotals,
} from './types.js';

const short = (sha: string) => sha.slice(0, 7);

function groupBy<T>(items: readonly T[], key: (item: T) => string | null) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    if (k !== null) groups.set(k, [...(groups.get(k) ?? []), item]);
  }
  return groups;
}

const sortKey = (reason: { code: string; message: string }) =>
  `${reason.code}\n${reason.message}`;

const compareReasons = (
  a: { code: string; message: string },
  b: { code: string; message: string },
) => Number(sortKey(a) > sortKey(b)) - Number(sortKey(a) < sortKey(b));

function normalise<Code extends string>(reasons: Reason<Code>[]) {
  const seen = new Set<string>();
  return reasons
    .filter(({ code, message }) => {
      const key = `${code}\n${message}`;
      return !seen.has(key) && seen.add(key);
    })
    .sort(compareReasons);
}

interface Context {
  runs: Map<number, WorkflowRun>;
  continuity: Map<number, RunContinuity>;
  branchesBySha: Map<string, Branch[]>;
  pullsByHeadSha: Map<string, PullRequest[]>;
  pullsByMergeSha: Map<string, PullRequest[]>;
}

/**
 * Decides which artifacts to keep and which are eligible for deletion.
 *
 * A pure, deterministic function of the repository state: an artifact is
 * retained if any criterion protects it, otherwise it is eligible. Anything
 * whose relevance cannot be established is retained.
 */
export function planRetention(state: RepositoryState): RetentionPlan {
  const activeBranches = new Set<string>([
    ...state.branches.map((b) => branchKey(b.repositoryId, b.name)),
    // Pull requests, including ones from forks, make their head branch active.
    ...state.pullRequests.flatMap((pr) =>
      pr.headRepositoryId === null
        ? []
        : [branchKey(pr.headRepositoryId, pr.headRef)],
    ),
  ]);

  const context: Context = {
    runs: new Map(state.workflowRuns.map((run) => [run.id, run])),
    continuity: assessContinuity(state.workflowRuns, activeBranches),
    branchesBySha: groupBy(state.branches, (b) => b.headSha),
    pullsByHeadSha: groupBy(state.pullRequests, (pr) => pr.headSha),
    pullsByMergeSha: groupBy(state.pullRequests, (pr) => pr.mergeCommitSha),
  };

  const unique = new Map(state.artifacts.map((a) => [a.id, a]));
  const decisions = [...unique.values()]
    .sort((a, b) => a.id - b.id)
    .map((artifact) => decide(artifact, context));

  const deletionPlan = decisions.filter((d) => d.outcome === 'delete');
  const totals = (items: ArtifactDecision[]): StorageTotals => ({
    artifacts: items.length,
    bytes: items.reduce((sum, d) => sum + d.artifact.sizeInBytes, 0),
  });

  return {
    decisions,
    deletionPlan,
    discovered: totals(decisions),
    retained: totals(decisions.filter((d) => d.outcome === 'retain')),
    eligible: totals(deletionPlan),
  };
}

function decide(artifact: Artifact, context: Context): ArtifactDecision {
  const retain = (reasons: Reason<RetainCode>[]): ArtifactDecision => ({
    outcome: 'retain',
    artifact,
    reasons: normalise(reasons),
  });

  const reference = artifact.run;
  if (reference === null) {
    return retain([
      {
        code: 'ambiguous-metadata',
        message: 'The artifact has no workflow run reference',
      },
    ]);
  }
  const sha = reference.headSha;
  if (sha === null) {
    return retain([
      {
        code: 'ambiguous-metadata',
        message: `Workflow run ${String(reference.runId)} has no head commit on the artifact`,
      },
    ]);
  }

  // Criterion 2: branch heads, judged from the artifact's own commit.
  const reasons: Reason<RetainCode>[] = [];
  for (const branch of context.branchesBySha.get(sha) ?? []) {
    reasons.push({
      code: 'branch-head',
      message: `Commit ${short(sha)} is the head of branch ${branch.name}`,
    });
  }
  for (const pr of context.pullsByHeadSha.get(sha) ?? []) {
    reasons.push({
      code: 'pull-request-head',
      message: `Commit ${short(sha)} is the head of open pull request #${String(pr.number)}`,
    });
  }
  for (const pr of context.pullsByMergeSha.get(sha) ?? []) {
    reasons.push({
      code: 'pull-request-merge-commit',
      message: `Commit ${short(sha)} is the merge commit of open pull request #${String(pr.number)}`,
    });
  }

  const run = context.runs.get(reference.runId);
  if (run === undefined) {
    reasons.push({
      code: 'unknown-run',
      message: `Workflow run ${String(reference.runId)} could not be found`,
    });
    return retain(reasons);
  }

  // Safety: anything we cannot confidently judge is kept.
  const label = `Workflow run #${String(run.runNumber)} (${String(run.id)})`;
  if (sha !== run.headSha) {
    reasons.push({
      code: 'ambiguous-metadata',
      message: `${label} and its artifact disagree about the head commit`,
    });
  }
  if (run.headBranch === null || run.headRepositoryId === null) {
    reasons.push({
      code: 'ambiguous-metadata',
      message: `${label} has no known head branch or repository`,
    });
    return retain(reasons);
  }
  if (!isTerminal(run)) {
    reasons.push({
      code: 'non-terminal-run',
      message: `${label} has not finished (${run.status ?? 'unknown status'})`,
    });
  }

  // Criterion 1: workflow continuity.
  const continuity = context.continuity.get(run.id);
  if (continuity && continuity.status !== 'superseded') {
    const workflow = `workflow ${String(run.workflowId)} on branch ${continuity.branch}`;
    const messages = {
      'latest-successful-run': `${label} is the latest successful run of ${workflow}`,
      'after-latest-successful-run': `${label} came after the latest successful run of ${workflow}`,
      'never-succeeded': `Workflow ${String(run.workflowId)} has never succeeded on branch ${continuity.branch}`,
    };
    reasons.push({
      code: continuity.status,
      message: messages[continuity.status],
    });
  }

  if (reasons.length > 0) return retain(reasons);

  return {
    outcome: 'delete',
    artifact,
    reasons: normalise<DeleteCode>([
      {
        code: 'not-a-current-head',
        message: `Commit ${short(sha)} is not the head of any branch or open pull request`,
      },
      continuity?.status === 'superseded'
        ? {
            code: 'superseded-by-successful-run',
            message: `${label} was superseded by successful run #${String(continuity.lastSuccess.runNumber)} on branch ${continuity.branch}`,
          }
        : {
            code: 'branch-no-longer-active',
            message: `Branch ${run.headBranch} no longer exists and has no open pull request`,
          },
    ]),
  };
}
