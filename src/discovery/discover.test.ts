import { describe, expect, it, vi } from 'vitest';

import { DiscoveryError, discoverRepository, PAGE_SIZE } from './discover.js';
import {
  type Artifact,
  type BranchHead,
  branchKey,
  type GitHubReadApi,
  type Page,
  type PullRequest,
  type WorkflowRun,
} from './types.js';

const artifact = (id: number, overrides: Partial<Artifact> = {}): Artifact => ({
  id,
  name: `artifact-${String(id)}`,
  sizeInBytes: 10,
  expired: false,
  createdAt: '2026-01-01T00:00:00Z',
  expiresAt: '2026-04-01T00:00:00Z',
  run: { runId: id, headRepositoryId: 1, headBranch: 'main', headSha: 'abc' },
  ...overrides,
});

const run = (
  id: number,
  overrides: Partial<WorkflowRun> = {},
): WorkflowRun => ({
  id,
  workflowId: 7,
  runNumber: id,
  runAttempt: 1,
  headBranch: 'main',
  headSha: 'abc',
  headRepositoryId: 1,
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  createdAt: '2026-01-01T00:00:00Z',
  pullRequestNumbers: [],
  ...overrides,
});

const branch = (name: string): BranchHead => ({ name, headSha: `${name}-sha` });

const pull = (number: number): PullRequest => ({
  number,
  headRef: `pr-${String(number)}`,
  headSha: `pr-${String(number)}-sha`,
  headRepositoryId: 2,
  mergeCommitSha: `merge-${String(number)}`,
});

/** Serves `items` in pages, reporting `totalCount` (defaulting to the real length). */
function paged<T>(items: T[], totalCount: number | null = items.length) {
  return vi.fn((page: number, perPage: number): Promise<Page<T>> =>
    Promise.resolve({
      items: items.slice((page - 1) * perPage, page * perPage),
      totalCount,
    }),
  );
}

function fakeApi(overrides: Partial<GitHubReadApi> = {}): GitHubReadApi {
  return {
    getRepository: () =>
      Promise.resolve({ id: 1, owner: 'octo', name: 'table' }),
    listArtifacts: paged([artifact(1)]),
    listBranches: paged([branch('main')], null),
    listOpenPullRequests: paged([pull(5)], null),
    listWorkflowRuns: paged([run(1)]),
    getWorkflowRun: () => Promise.resolve(undefined),
    ...overrides,
  };
}

// Some failures are not Error instances, and discovery must cope with them.
function rejectWith(reason: unknown): Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(reason);
}

describe('discoverRepository', () => {
  it('assembles the repository state', async () => {
    const state = await discoverRepository(fakeApi());
    expect(state).toEqual({
      repository: { id: 1, owner: 'octo', name: 'table' },
      artifacts: [artifact(1)],
      branches: [{ repositoryId: 1, name: 'main', headSha: 'main-sha' }],
      pullRequests: [pull(5)],
      workflowRuns: [run(1)],
    });
  });

  it('follows pagination on every endpoint', async () => {
    const count = PAGE_SIZE * 2 + 5;
    const ids = Array.from({ length: count }, (_, index) => index + 1);
    const listArtifacts = paged(ids.map((id) => artifact(id)));
    const listBranches = paged(
      ids.map((id) => branch(`b${String(id)}`)),
      null,
    );
    const listOpenPullRequests = paged(
      ids.map((id) => pull(id)),
      null,
    );
    const listWorkflowRuns = paged(ids.map((id) => run(id)));

    const state = await discoverRepository(
      fakeApi({
        listArtifacts,
        listBranches,
        listOpenPullRequests,
        listWorkflowRuns,
      }),
    );

    expect(state.artifacts).toHaveLength(count);
    expect(state.branches).toHaveLength(count);
    expect(state.pullRequests).toHaveLength(count);
    expect(state.workflowRuns).toHaveLength(count);
    expect(listArtifacts).toHaveBeenCalledTimes(3);
    expect(listBranches).toHaveBeenLastCalledWith(3, PAGE_SIZE);
  });

  it('requests another page when the last one is exactly full', async () => {
    const full = Array.from({ length: PAGE_SIZE }, (_, i) =>
      branch(`b${String(i)}`),
    );
    const listBranches = paged(full, null);
    const state = await discoverRepository(fakeApi({ listBranches }));
    expect(state.branches).toHaveLength(PAGE_SIZE);
    expect(listBranches).toHaveBeenCalledTimes(2);
  });

  it('excludes expired artifacts but still counts them for completeness', async () => {
    const listArtifacts = paged([artifact(1), artifact(2, { expired: true })]);
    const state = await discoverRepository(fakeApi({ listArtifacts }));
    expect(state.artifacts.map((a) => a.id)).toEqual([1]);
  });

  it('fetches runs that artifacts refer to but the listing omitted', async () => {
    const getWorkflowRun = vi.fn((id: number) => Promise.resolve(run(id)));
    const listArtifacts = paged([
      artifact(1),
      artifact(2),
      artifact(3, {
        run: {
          runId: 2,
          headRepositoryId: 1,
          headBranch: 'main',
          headSha: 'abc',
        },
      }),
      artifact(4, { run: null }),
    ]);
    const state = await discoverRepository(
      fakeApi({ listArtifacts, getWorkflowRun }),
    );
    expect(getWorkflowRun).toHaveBeenCalledOnce();
    expect(getWorkflowRun).toHaveBeenCalledWith(2);
    expect(state.workflowRuns.map((r) => r.id)).toEqual([1, 2]);
  });

  it('leaves out runs that no longer exist', async () => {
    const listArtifacts = paged([artifact(1), artifact(9)]);
    const state = await discoverRepository(fakeApi({ listArtifacts }));
    expect(state.artifacts.map((a) => a.id)).toEqual([1, 9]);
    expect(state.workflowRuns.map((r) => r.id)).toEqual([1]);
  });

  it('identifies branches by repository and name', async () => {
    const state = await discoverRepository(fakeApi());
    const [first] = state.branches;
    expect(branchKey(first?.repositoryId ?? null, first?.name ?? null)).toBe(
      '1:main',
    );
    expect(branchKey(2, 'main')).not.toBe(branchKey(1, 'main'));
    expect(branchKey(null, null)).toBe('null:null');
  });

  describe('refuses incomplete discovery', () => {
    it.each([
      ['artifacts', 'listArtifacts', () => paged([artifact(1)], 2)],
      ['workflow runs', 'listWorkflowRuns', () => paged([run(1)], 3)],
    ] as const)(
      'when the %s total does not match',
      async (description, key, make) => {
        const error = await discoverRepository(
          fakeApi({ [key]: make() }),
        ).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(DiscoveryError);
        expect((error as Error).message).toContain(
          `Incomplete discovery of ${description}`,
        );
      },
    );

    it.each([
      ['artifacts', 'listArtifacts'],
      ['branches', 'listBranches'],
      ['pull requests', 'listOpenPullRequests'],
      ['workflow runs', 'listWorkflowRuns'],
    ] as const)('when %s cannot be listed', async (description, key) => {
      const cause = new Error('HttpError: 500');
      const api = fakeApi({ [key]: () => Promise.reject(cause) });
      const error = await discoverRepository(api).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(DiscoveryError);
      expect((error as Error).message).toBe(
        `Failed to discover ${description}: HttpError: 500`,
      );
      expect((error as Error).cause).toBe(cause);
    });

    it('when a later page fails', async () => {
      const many = Array.from({ length: PAGE_SIZE + 1 }, (_, i) =>
        branch(`b${String(i)}`),
      );
      const first = paged(many, null);
      const listBranches = vi.fn((page: number, perPage: number) =>
        page === 1
          ? first(page, perPage)
          : Promise.reject(new Error('rate limited')),
      );
      await expect(
        discoverRepository(fakeApi({ listBranches })),
      ).rejects.toThrow('Failed to discover branches: rate limited');
    });

    it('when the repository cannot be read', async () => {
      const getRepository = () => Promise.reject(new Error('Bad credentials'));
      await expect(
        discoverRepository(fakeApi({ getRepository })),
      ).rejects.toThrow('Failed to discover the repository: Bad credentials');
    });

    it('when a referenced run cannot be fetched', async () => {
      const listArtifacts = paged([artifact(9)]);
      const getWorkflowRun = () => Promise.reject(new Error('boom'));
      await expect(
        discoverRepository(fakeApi({ listArtifacts, getWorkflowRun })),
      ).rejects.toThrow('Failed to discover workflow run 9: boom');
    });

    it('when entries repeat because the data changed mid-discovery', async () => {
      const artifacts = discoverRepository(
        fakeApi({ listArtifacts: paged([artifact(1), artifact(1)]) }),
      );
      await expect(artifacts).rejects.toThrow(
        'Inconsistent discovery of artifacts',
      );
      const runs = discoverRepository(
        fakeApi({ listWorkflowRuns: paged([run(1), run(1)]) }),
      );
      await expect(runs).rejects.toThrow(
        'Inconsistent discovery of workflow runs',
      );
    });

    it('describes non-Error failures', async () => {
      const listBranches = () => rejectWith('plain string');
      await expect(
        discoverRepository(fakeApi({ listBranches })),
      ).rejects.toThrow('Failed to discover branches: plain string');
      const getRepository = () => rejectWith('nope');
      await expect(
        discoverRepository(fakeApi({ getRepository })),
      ).rejects.toThrow('Failed to discover the repository: nope');
      const getWorkflowRun = () => rejectWith('bad');
      await expect(
        discoverRepository(
          fakeApi({ listArtifacts: paged([artifact(9)]), getWorkflowRun }),
        ),
      ).rejects.toThrow('Failed to discover workflow run 9: bad');
    });
  });
});
