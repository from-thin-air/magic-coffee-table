import { describe, expect, it } from 'vitest';

import type {
  Artifact,
  Branch,
  PullRequest,
  RepositoryState,
  WorkflowRun,
} from '../discovery/types.js';
import { planRetention } from './retention.js';
import type { ArtifactDecision } from './types.js';

const BASE = 1;
const FORK = 2;

const run = (
  id: number,
  overrides: Partial<WorkflowRun> = {},
): WorkflowRun => ({
  id,
  workflowId: 1,
  runNumber: id,
  runAttempt: 1,
  headBranch: 'feature',
  headSha: `sha${String(id)}`,
  headRepositoryId: BASE,
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  createdAt: '2026-01-01T00:00:00Z',
  pullRequestNumbers: [],
  ...overrides,
});

const failed = (id: number, overrides: Partial<WorkflowRun> = {}) =>
  run(id, { conclusion: 'failure', ...overrides });

/** An artifact whose own metadata agrees with its run. */
const artifactOf = (
  r: WorkflowRun,
  id: number = r.id * 10,
  overrides: Partial<Artifact> = {},
): Artifact => ({
  id,
  name: `artifact-${String(id)}`,
  sizeInBytes: 100,
  expired: false,
  createdAt: null,
  expiresAt: null,
  run: {
    runId: r.id,
    headRepositoryId: r.headRepositoryId,
    headBranch: r.headBranch,
    headSha: r.headSha,
  },
  ...overrides,
});

const branch = (
  name: string,
  headSha = `${name}-head`,
  repositoryId = BASE,
): Branch => ({
  repositoryId,
  name,
  headSha,
});

const pull = (
  number: number,
  overrides: Partial<PullRequest> = {},
): PullRequest => ({
  number,
  headRef: 'feature',
  headSha: `pr${String(number)}-head`,
  headRepositoryId: BASE,
  mergeCommitSha: null,
  ...overrides,
});

/** Builds a state with one artifact per run unless artifacts are given. */
function state(options: {
  runs?: WorkflowRun[];
  artifacts?: Artifact[];
  branches?: Branch[];
  pulls?: PullRequest[];
}): RepositoryState {
  const runs = options.runs ?? [];
  return {
    repository: { id: BASE, owner: 'octo', name: 'table' },
    artifacts: options.artifacts ?? runs.map((r) => artifactOf(r)),
    branches: options.branches ?? [branch('feature')],
    pullRequests: options.pulls ?? [],
    workflowRuns: runs,
  };
}

const outcomes = (decisions: ArtifactDecision[]) =>
  Object.fromEntries(decisions.map((d) => [d.artifact.id, d.outcome]));

const codes = (decision: ArtifactDecision | undefined) =>
  decision?.reasons.map((r) => r.code) ?? [];

const decisionFor = (plan: ReturnType<typeof planRetention>, id: number) =>
  plan.decisions.find((d) => d.artifact.id === id);

describe('an empty repository', () => {
  it('plans nothing', () => {
    expect(planRetention(state({}))).toEqual({
      decisions: [],
      deletionPlan: [],
      discovered: { artifacts: 0, bytes: 0 },
      retained: { artifacts: 0, bytes: 0 },
      eligible: { artifacts: 0, bytes: 0 },
    });
  });
});

describe('workflow continuity', () => {
  it('retains the only successful run', () => {
    const plan = planRetention(state({ runs: [run(1)] }));
    expect(codes(plan.decisions[0])).toEqual(['latest-successful-run']);
  });

  it('retains only the latest of consecutive successes', () => {
    const plan = planRetention(state({ runs: [run(1), run(2), run(3)] }));
    expect(outcomes(plan.decisions)).toEqual({
      10: 'delete',
      20: 'delete',
      30: 'retain',
    });
    expect(codes(decisionFor(plan, 10))).toEqual([
      'not-a-current-head',
      'superseded-by-successful-run',
    ]);
    expect(decisionFor(plan, 10)?.reasons[1]?.message).toBe(
      'Workflow run #1 (1) was superseded by successful run #3 on branch feature',
    );
  });

  it('retains the last success and everything after it once failures begin', () => {
    const plan = planRetention(
      state({ runs: [run(1), run(2), failed(3), failed(4)] }),
    );
    expect(outcomes(plan.decisions)).toEqual({
      10: 'delete',
      20: 'retain',
      30: 'retain',
      40: 'retain',
    });
    expect(codes(decisionFor(plan, 20))).toEqual(['latest-successful-run']);
    expect(codes(decisionFor(plan, 40))).toEqual([
      'after-latest-successful-run',
    ]);
  });

  it('releases earlier debugging artifacts once the workflow recovers', () => {
    const plan = planRetention(
      state({ runs: [run(1), failed(2), failed(3), run(4)] }),
    );
    expect(outcomes(plan.decisions)).toEqual({
      10: 'delete',
      20: 'delete',
      30: 'delete',
      40: 'retain',
    });
  });

  it('retains everything while a workflow has never succeeded', () => {
    const plan = planRetention(state({ runs: [failed(1), failed(2)] }));
    expect(outcomes(plan.decisions)).toEqual({ 10: 'retain', 20: 'retain' });
    expect(codes(decisionFor(plan, 10))).toEqual(['never-succeeded']);
    expect(decisionFor(plan, 10)?.reasons[0]?.message).toBe(
      'Workflow 1 has never succeeded on branch feature',
    );
  });

  it.each(['cancelled', 'skipped', 'timed_out', 'neutral', 'startup_failure'])(
    'does not treat a %s run as a success',
    (conclusion) => {
      const after = planRetention(
        state({ runs: [run(1), run(2, { conclusion })] }),
      );
      expect(outcomes(after.decisions)).toEqual({ 10: 'retain', 20: 'retain' });
      expect(codes(decisionFor(after, 20))).toEqual([
        'after-latest-successful-run',
      ]);

      const before = planRetention(
        state({ runs: [run(1, { conclusion }), run(2)] }),
      );
      expect(outcomes(before.decisions)).toEqual({
        10: 'delete',
        20: 'retain',
      });
    },
  );

  it('orders runs by run number, not by ID', () => {
    const plan = planRetention(
      state({ runs: [run(9, { runNumber: 1 }), run(2, { runNumber: 2 })] }),
    );
    expect(outcomes(plan.decisions)).toEqual({ 20: 'retain', 90: 'delete' });
  });

  it('breaks run number ties by ID', () => {
    const plan = planRetention(
      state({ runs: [run(5, { runNumber: 1 }), run(4, { runNumber: 1 })] }),
    );
    expect(outcomes(plan.decisions)).toEqual({ 40: 'delete', 50: 'retain' });
  });

  it('judges each workflow independently on a branch', () => {
    const plan = planRetention(
      state({
        runs: [
          run(1, { workflowId: 1 }),
          failed(2, { workflowId: 1 }),
          run(3, { workflowId: 2 }),
          run(4, { workflowId: 2 }),
        ],
      }),
    );
    expect(outcomes(plan.decisions)).toEqual({
      10: 'retain',
      20: 'retain',
      30: 'delete',
      40: 'retain',
    });
  });

  it('judges each branch independently for the same workflow', () => {
    const plan = planRetention(
      state({
        branches: [branch('feature'), branch('other')],
        runs: [
          run(1),
          run(2, { headBranch: 'other' }),
          run(3, { headBranch: 'other' }),
        ],
      }),
    );
    expect(outcomes(plan.decisions)).toEqual({
      10: 'retain',
      20: 'delete',
      30: 'retain',
    });
  });

  it('keeps every artifact of a retained run', () => {
    const r = run(1);
    const plan = planRetention(
      state({
        runs: [r],
        artifacts: [artifactOf(r, 1), artifactOf(r, 2), artifactOf(r, 3)],
      }),
    );
    expect(plan.retained.artifacts).toBe(3);
  });
});

describe('branch heads', () => {
  it('retains artifacts of a branch head even when continuity would not', () => {
    const plan = planRetention(
      state({
        branches: [branch('feature', 'sha1')],
        runs: [run(1), run(2)],
      }),
    );
    expect(outcomes(plan.decisions)).toEqual({ 10: 'retain', 20: 'retain' });
    expect(codes(decisionFor(plan, 10))).toEqual(['branch-head']);
    expect(decisionFor(plan, 10)?.reasons[0]?.message).toBe(
      'Commit sha1 is the head of branch feature',
    );
  });

  it('retains every workflow’s artifacts on the head commit', () => {
    const plan = planRetention(
      state({
        branches: [branch('feature', 'shared')],
        runs: [
          run(1, { workflowId: 1, headSha: 'shared' }),
          run(2, { workflowId: 1, headSha: 'shared' }),
          run(3, { workflowId: 2, headSha: 'shared' }),
        ],
      }),
    );
    expect(plan.retained.artifacts).toBe(3);
  });

  it('retains the head of a branch that has no runs on it', () => {
    const plan = planRetention(
      state({
        branches: [branch('feature'), branch('main', 'old')],
        runs: [run(1, { headBranch: 'gone', headSha: 'old' })],
      }),
    );
    expect(codes(plan.decisions[0])).toEqual(['branch-head']);
  });

  it('releases artifacts once the branch moves on', () => {
    const plan = planRetention(
      state({
        branches: [branch('feature', 'sha3')],
        runs: [run(1), run(2), run(3)],
      }),
    );
    expect(outcomes(plan.decisions)).toEqual({
      10: 'delete',
      20: 'delete',
      30: 'retain',
    });
  });
});

describe('deleted branches', () => {
  it('removes continuity protection once the branch is gone', () => {
    const plan = planRetention(
      state({ branches: [branch('main')], runs: [failed(1), failed(2)] }),
    );
    expect(outcomes(plan.decisions)).toEqual({ 10: 'delete', 20: 'delete' });
    expect(decisionFor(plan, 10)?.reasons).toEqual([
      {
        code: 'branch-no-longer-active',
        message: 'Branch feature no longer exists and has no open pull request',
      },
      {
        code: 'not-a-current-head',
        message:
          'Commit sha1 is not the head of any branch or open pull request',
      },
    ]);
  });
});

describe('pull requests', () => {
  it('retains artifacts of an open pull request head', () => {
    const plan = planRetention(
      state({
        branches: [],
        pulls: [pull(7, { headSha: 'sha1' })],
        runs: [run(1, { event: 'pull_request' })],
      }),
    );
    expect(codes(plan.decisions[0])).toContain('pull-request-head');
    expect(
      decisionFor(plan, 10)?.reasons.find((r) => r.code === 'pull-request-head')
        ?.message,
    ).toContain('open pull request #7');
  });

  it('keeps dormant pull requests available', () => {
    const plan = planRetention(
      state({ branches: [], pulls: [pull(7)], runs: [failed(1), failed(2)] }),
    );
    expect(plan.retained.artifacts).toBe(2);
  });

  it('releases superseded commits when the pull request is updated', () => {
    const plan = planRetention(
      state({
        branches: [],
        pulls: [pull(7, { headSha: 'sha3' })],
        runs: [run(1), run(2), run(3)],
      }),
    );
    expect(outcomes(plan.decisions)).toEqual({
      10: 'delete',
      20: 'delete',
      30: 'retain',
    });
  });

  it('treats open pull requests from forks as active branches', () => {
    const plan = planRetention(
      state({
        branches: [],
        pulls: [
          pull(7, { headRepositoryId: FORK, headRef: 'patch-1', headSha: 'x' }),
        ],
        runs: [
          failed(1, { headRepositoryId: FORK, headBranch: 'patch-1' }),
          failed(2, { headRepositoryId: FORK, headBranch: 'patch-1' }),
        ],
      }),
    );
    expect(plan.retained.artifacts).toBe(2);
    expect(codes(plan.decisions[0])).toEqual(['never-succeeded']);
  });

  it('distinguishes identical branch names in different repositories', () => {
    const plan = planRetention(
      state({
        branches: [branch('main', 'x')],
        pulls: [
          pull(7, { headRepositoryId: FORK, headRef: 'main', headSha: 'y' }),
        ],
        runs: [
          run(1, { headBranch: 'main' }),
          run(2, { headBranch: 'main', headRepositoryId: FORK }),
          run(3, { headBranch: 'main' }),
        ],
      }),
    );
    // The fork's success must not supersede the base repository's run 1.
    expect(outcomes(plan.decisions)).toEqual({
      10: 'delete',
      20: 'retain',
      30: 'retain',
    });
  });

  it('does not treat a fork branch as the base branch of the same name', () => {
    const plan = planRetention(
      state({
        branches: [branch('main', 'x')],
        runs: [failed(1, { headBranch: 'main', headRepositoryId: FORK })],
      }),
    );
    expect(plan.decisions[0]?.outcome).toBe('delete');
  });

  it('retains artifacts of runs on a synthetic merge commit', () => {
    const plan = planRetention(
      state({
        branches: [],
        pulls: [pull(7, { headRef: 'other', mergeCommitSha: 'sha1' })],
        runs: [run(1), run(2)],
      }),
    );
    expect(codes(decisionFor(plan, 10))).toEqual(['pull-request-merge-commit']);
    expect(decisionFor(plan, 20)?.outcome).toBe('delete');
  });

  it('releases a merged pull request’s artifacts once its branch is deleted', () => {
    const plan = planRetention(
      state({
        branches: [branch('main')],
        pulls: [],
        runs: [run(1), failed(2)],
      }),
    );
    expect(plan.retained.artifacts).toBe(0);
  });

  it('retains artifacts from a pull request whose fork was deleted', () => {
    const plan = planRetention(
      state({
        branches: [],
        pulls: [pull(7, { headRepositoryId: null, headSha: 'sha1' })],
        runs: [run(1, { headRepositoryId: null })],
      }),
    );
    expect(codes(plan.decisions[0])).toEqual([
      'ambiguous-metadata',
      'pull-request-head',
    ]);
  });
});

describe('workflow reruns', () => {
  it('judges a rerun by its latest attempt', () => {
    const plan = planRetention(
      state({ runs: [run(1, { runAttempt: 3 }), run(2)] }),
    );
    expect(outcomes(plan.decisions)).toEqual({ 10: 'delete', 20: 'retain' });
  });

  it('keeps all artifacts of a run that succeeded on a later attempt', () => {
    const r = run(1, { runAttempt: 2 });
    const plan = planRetention(
      state({ runs: [r], artifacts: [artifactOf(r, 1), artifactOf(r, 2)] }),
    );
    expect(plan.retained.artifacts).toBe(2);
  });

  it('protects a run being rerun and falls back to the previous success', () => {
    const plan = planRetention(
      state({
        runs: [
          run(1),
          run(2),
          run(3, { runAttempt: 2, status: 'in_progress', conclusion: null }),
        ],
      }),
    );
    expect(outcomes(plan.decisions)).toEqual({
      10: 'delete',
      20: 'retain',
      30: 'retain',
    });
    expect(codes(decisionFor(plan, 30))).toEqual([
      'after-latest-successful-run',
      'non-terminal-run',
    ]);
  });
});

describe('safety', () => {
  it.each([
    ['queued', 'queued', null],
    ['in progress', 'in_progress', null],
    ['waiting', 'waiting', null],
    ['requested', 'requested', null],
    ['pending', 'pending', null],
    ['unknown status', null, null],
    ['completed without a conclusion', 'completed', null],
  ])('protects artifacts of a run that is %s', (_name, status, conclusion) => {
    const plan = planRetention(
      state({
        branches: [],
        runs: [run(1, { status, conclusion })],
      }),
    );
    expect(codes(plan.decisions[0])).toEqual(['non-terminal-run']);
  });

  it('protects artifacts whose run cannot be found', () => {
    const plan = planRetention(
      state({ runs: [], artifacts: [artifactOf(run(1))] }),
    );
    expect(codes(plan.decisions[0])).toEqual(['unknown-run']);
    expect(plan.decisions[0]?.reasons[0]?.message).toBe(
      'Workflow run 1 could not be found',
    );
  });

  it('still reports head protection for an unknown run', () => {
    const plan = planRetention(
      state({
        branches: [branch('feature', 'sha1')],
        runs: [],
        artifacts: [artifactOf(run(1))],
      }),
    );
    expect(codes(plan.decisions[0])).toEqual(['branch-head', 'unknown-run']);
  });

  it('protects artifacts without a run reference', () => {
    const plan = planRetention(
      state({ runs: [], artifacts: [artifactOf(run(1), 5, { run: null })] }),
    );
    expect(codes(plan.decisions[0])).toEqual(['ambiguous-metadata']);
  });

  it('protects artifacts without a head commit', () => {
    const r = run(1);
    const reference = artifactOf(r).run;
    const plan = planRetention(
      state({
        runs: [r],
        artifacts: [
          artifactOf(r, 5, {
            run: reference && { ...reference, headSha: null },
          }),
        ],
      }),
    );
    expect(codes(plan.decisions[0])).toEqual(['ambiguous-metadata']);
  });

  it.each([
    ['a branch', { headBranch: null }],
    ['a head repository', { headRepositoryId: null }],
  ])('protects artifacts of runs without %s', (_name, overrides) => {
    const plan = planRetention(state({ runs: [run(1, overrides)] }));
    expect(codes(plan.decisions[0])).toEqual(['ambiguous-metadata']);
  });

  it('protects artifacts that disagree with their run about the commit', () => {
    const r = run(1);
    const reference = artifactOf(r).run;
    const plan = planRetention(
      state({
        runs: [r],
        artifacts: [
          artifactOf(r, 5, {
            run: reference && { ...reference, headSha: 'other' },
          }),
        ],
      }),
    );
    expect(codes(plan.decisions[0])).toContain('ambiguous-metadata');
    expect(plan.decisions[0]?.outcome).toBe('retain');
  });
});

describe('combining criteria', () => {
  it('retains with every applicable reason and counts the artifact once', () => {
    const plan = planRetention(
      state({
        branches: [branch('feature', 'sha1')],
        pulls: [pull(7, { headSha: 'sha1' })],
        runs: [run(1)],
        artifacts: [artifactOf(run(1), 5, { sizeInBytes: 250 })],
      }),
    );
    expect(codes(plan.decisions[0])).toEqual([
      'branch-head',
      'latest-successful-run',
      'pull-request-head',
    ]);
    expect(plan.retained).toEqual({ artifacts: 1, bytes: 250 });
    expect(plan.discovered).toEqual({ artifacts: 1, bytes: 250 });
  });

  it('retains if either criterion applies', () => {
    const plan = planRetention(
      state({
        branches: [branch('feature', 'sha1')],
        runs: [run(1), run(2)],
      }),
    );
    expect(codes(decisionFor(plan, 10))).toEqual(['branch-head']);
    expect(codes(decisionFor(plan, 20))).toEqual(['latest-successful-run']);
  });
});

describe('the deletion plan', () => {
  const scenario = () =>
    state({
      branches: [branch('feature', 'sha6'), branch('main', 'm')],
      pulls: [
        pull(7, { headRepositoryId: FORK, headRef: 'p', headSha: 'sha9' }),
      ],
      runs: [
        run(1),
        failed(2),
        run(3),
        run(4, { workflowId: 2 }),
        run(5, { workflowId: 2 }),
        failed(6, { workflowId: 2 }),
        run(7, { headBranch: 'gone' }),
        run(8, { status: 'queued', conclusion: null }),
        run(9, { headRepositoryId: FORK, headBranch: 'p' }),
      ],
    });

  it('is independent of input order', () => {
    const original = scenario();
    const reversed: RepositoryState = {
      ...original,
      artifacts: [...original.artifacts].reverse(),
      branches: [...original.branches].reverse(),
      workflowRuns: [...original.workflowRuns].reverse(),
    };
    expect(planRetention(reversed)).toEqual(planRetention(original));
  });

  it('is stable across repeated planning', () => {
    const input = scenario();
    expect(planRetention(input)).toEqual(planRetention(input));
  });

  it('lists every artifact once in ID order, deletions in the same order', () => {
    const plan = planRetention(scenario());
    const ids = plan.decisions.map((d) => d.artifact.id);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(new Set(ids).size).toBe(ids.length);
    expect(plan.deletionPlan.map((d) => d.artifact.id)).toEqual(
      plan.decisions
        .filter((d) => d.outcome === 'delete')
        .map((d) => d.artifact.id),
    );
    expect(plan.deletionPlan.length).toBeGreaterThan(0);
  });

  it('does not count duplicated artifacts twice', () => {
    const r = run(1);
    const a = artifactOf(r, 5);
    const plan = planRetention(state({ runs: [r], artifacts: [a, a] }));
    expect(plan.discovered).toEqual({ artifacts: 1, bytes: 100 });
  });

  it('adds up retained and reclaimable storage', () => {
    const runs = [run(1), run(2), run(3)];
    const plan = planRetention(
      state({
        runs,
        artifacts: [
          artifactOf(runs[0] as WorkflowRun, 1, { sizeInBytes: 10 }),
          artifactOf(runs[1] as WorkflowRun, 2, { sizeInBytes: 20 }),
          artifactOf(runs[2] as WorkflowRun, 3, { sizeInBytes: 40 }),
        ],
      }),
    );
    expect(plan.discovered).toEqual({ artifacts: 3, bytes: 70 });
    expect(plan.retained).toEqual({ artifacts: 1, bytes: 40 });
    expect(plan.eligible).toEqual({ artifacts: 2, bytes: 30 });
    expect(plan.retained.bytes + plan.eligible.bytes).toBe(
      plan.discovered.bytes,
    );
  });

  it('gives every decision at least one reason', () => {
    for (const decision of planRetention(scenario()).decisions) {
      expect(decision.reasons.length).toBeGreaterThan(0);
    }
  });
});
