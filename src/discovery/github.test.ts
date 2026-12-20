import { describe, expect, it, vi } from 'vitest';

import { createGitHubReadApi, type Octokit } from './github.js';
import type { RetryOptions } from './retry.js';

type Handler = (params: Record<string, unknown>) => Promise<unknown>;

/** An Octokit stand-in that records every endpoint touched. */
function fakeOctokit(handlers: Record<string, Handler>) {
  const calls: { endpoint: string; params: Record<string, unknown> }[] = [];
  const rest = new Proxy(
    {},
    {
      get: (_target, namespace: string) =>
        new Proxy(
          {},
          {
            get: (_t, method: string) => (params: Record<string, unknown>) => {
              const endpoint = `${namespace}.${method}`;
              calls.push({ endpoint, params });
              const handler = handlers[endpoint];
              if (!handler) throw new Error(`Unexpected call to ${endpoint}`);
              return handler(params);
            },
          },
        ),
    },
  );
  return { octokit: { rest } as unknown as Octokit, calls };
}

const data =
  (value: unknown): Handler =>
  () =>
    Promise.resolve({ data: value });

const rawRun = {
  id: 11,
  workflow_id: 7,
  run_number: 4,
  run_attempt: 2,
  head_branch: 'feature',
  head_sha: 'sha1',
  head_repository: { id: 9 },
  event: 'pull_request',
  status: 'completed',
  conclusion: 'failure',
  created_at: '2026-01-01T00:00:00Z',
  pull_requests: [{ number: 5 }, { number: 6 }],
};

const target = { owner: 'octo', name: 'table' };
const noWait: RetryOptions = {
  maxAttempts: 3,
  baseDelayMs: 1,
  maxDelayMs: 10,
  sleep: () => Promise.resolve(),
  now: () => 0,
};

describe('createGitHubReadApi', () => {
  it('reads the repository ID', async () => {
    const { octokit, calls } = fakeOctokit({ 'repos.get': data({ id: 42 }) });
    const api = createGitHubReadApi(octokit, target);
    await expect(api.getRepository()).resolves.toEqual({
      id: 42,
      owner: 'octo',
      name: 'table',
    });
    expect(calls[0]?.params).toEqual({ owner: 'octo', repo: 'table' });
  });

  it('maps artifacts and their run references', async () => {
    const { octokit, calls } = fakeOctokit({
      'actions.listArtifactsForRepo': data({
        total_count: 3,
        artifacts: [
          {
            id: 1,
            name: 'report',
            size_in_bytes: 99,
            expired: false,
            created_at: 'c',
            expires_at: 'e',
            workflow_run: {
              id: 11,
              head_repository_id: 9,
              head_branch: 'feature',
              head_sha: 'sha1',
            },
          },
          {
            id: 2,
            name: 'sparse',
            size_in_bytes: 1,
            expired: true,
            created_at: null,
            expires_at: null,
            workflow_run: { id: 12 },
          },
          {
            id: 3,
            name: 'orphan',
            size_in_bytes: 1,
            expired: false,
            created_at: null,
            expires_at: null,
          },
        ],
      }),
    });
    const page = await createGitHubReadApi(octokit, target).listArtifacts(
      2,
      50,
    );
    expect(calls[0]?.params).toMatchObject({ page: 2, per_page: 50 });
    expect(page.totalCount).toBe(3);
    expect(page.items).toEqual([
      {
        id: 1,
        name: 'report',
        sizeInBytes: 99,
        expired: false,
        createdAt: 'c',
        expiresAt: 'e',
        run: {
          runId: 11,
          headRepositoryId: 9,
          headBranch: 'feature',
          headSha: 'sha1',
        },
      },
      {
        id: 2,
        name: 'sparse',
        sizeInBytes: 1,
        expired: true,
        createdAt: null,
        expiresAt: null,
        run: {
          runId: 12,
          headRepositoryId: null,
          headBranch: null,
          headSha: null,
        },
      },
      {
        id: 3,
        name: 'orphan',
        sizeInBytes: 1,
        expired: false,
        createdAt: null,
        expiresAt: null,
        run: null,
      },
    ]);
  });

  it('maps branches', async () => {
    const { octokit } = fakeOctokit({
      'repos.listBranches': data([{ name: 'main', commit: { sha: 'abc' } }]),
    });
    const page = await createGitHubReadApi(octokit, target).listBranches(
      1,
      100,
    );
    expect(page).toEqual({
      items: [{ name: 'main', headSha: 'abc' }],
      totalCount: null,
    });
  });

  it('maps open pull requests, including ones whose fork was deleted', async () => {
    const { octokit, calls } = fakeOctokit({
      'pulls.list': data([
        {
          number: 5,
          head: { ref: 'fix', sha: 's5', repo: { id: 9 } },
          merge_commit_sha: 'm5',
        },
        {
          number: 6,
          head: { ref: 'gone', sha: 's6', repo: null },
          merge_commit_sha: null,
        },
      ]),
    });
    const page = await createGitHubReadApi(
      octokit,
      target,
    ).listOpenPullRequests(1, 100);
    expect(calls[0]?.params).toMatchObject({ state: 'open' });
    expect(page.items).toEqual([
      {
        number: 5,
        headRef: 'fix',
        headSha: 's5',
        headRepositoryId: 9,
        mergeCommitSha: 'm5',
      },
      {
        number: 6,
        headRef: 'gone',
        headSha: 's6',
        headRepositoryId: null,
        mergeCommitSha: null,
      },
    ]);
  });

  it('maps workflow runs', async () => {
    const { octokit } = fakeOctokit({
      'actions.listWorkflowRunsForRepo': data({
        total_count: 2,
        workflow_runs: [
          rawRun,
          { ...rawRun, id: 12, run_attempt: undefined, pull_requests: null },
        ],
      }),
    });
    const page = await createGitHubReadApi(octokit, target).listWorkflowRuns(
      1,
      100,
    );
    expect(page.totalCount).toBe(2);
    expect(page.items[0]).toEqual({
      id: 11,
      workflowId: 7,
      runNumber: 4,
      runAttempt: 2,
      headBranch: 'feature',
      headSha: 'sha1',
      headRepositoryId: 9,
      event: 'pull_request',
      status: 'completed',
      conclusion: 'failure',
      createdAt: '2026-01-01T00:00:00Z',
      pullRequestNumbers: [5, 6],
    });
    expect(page.items[1]).toMatchObject({
      id: 12,
      runAttempt: 1,
      pullRequestNumbers: [],
    });
  });

  describe('getWorkflowRun', () => {
    it('returns the run', async () => {
      const { octokit, calls } = fakeOctokit({
        'actions.getWorkflowRun': data(rawRun),
      });
      const run = await createGitHubReadApi(octokit, target).getWorkflowRun(11);
      expect(run?.id).toBe(11);
      expect(calls[0]?.params).toMatchObject({ run_id: 11 });
    });

    it('returns undefined when the run no longer exists', async () => {
      const notFound = () =>
        Promise.reject(Object.assign(new Error('Not Found'), { status: 404 }));
      const { octokit, calls } = fakeOctokit({
        'actions.getWorkflowRun': notFound,
      });
      await expect(
        createGitHubReadApi(octokit, target, noWait).getWorkflowRun(1),
      ).resolves.toBeUndefined();
      expect(calls).toHaveLength(1);
    });

    it('rethrows other failures', async () => {
      const denied = () =>
        Promise.reject(Object.assign(new Error('Forbidden'), { status: 403 }));
      const { octokit } = fakeOctokit({ 'actions.getWorkflowRun': denied });
      await expect(
        createGitHubReadApi(octokit, target, noWait).getWorkflowRun(1),
      ).rejects.toThrow('Forbidden');
    });
  });

  it('retries transient failures', async () => {
    const flaky = vi
      .fn<Handler>()
      .mockRejectedValueOnce(
        Object.assign(new Error('Bad Gateway'), { status: 502 }),
      )
      .mockResolvedValue({ data: [] });
    const { octokit } = fakeOctokit({ 'repos.listBranches': flaky });
    const page = await createGitHubReadApi(
      octokit,
      target,
      noWait,
    ).listBranches(1, 100);
    expect(page.items).toEqual([]);
    expect(flaky).toHaveBeenCalledTimes(2);
  });

  it('only ever calls read-only endpoints', async () => {
    const { octokit, calls } = fakeOctokit({
      'repos.get': data({ id: 1 }),
      'actions.listArtifactsForRepo': data({ total_count: 0, artifacts: [] }),
      'repos.listBranches': data([]),
      'pulls.list': data([]),
      'actions.listWorkflowRunsForRepo': data({
        total_count: 0,
        workflow_runs: [],
      }),
      'actions.getWorkflowRun': data(rawRun),
    });
    const api = createGitHubReadApi(octokit, target);
    await api.getRepository();
    await api.listArtifacts(1, 100);
    await api.listBranches(1, 100);
    await api.listOpenPullRequests(1, 100);
    await api.listWorkflowRuns(1, 100);
    await api.getWorkflowRun(11);
    expect(calls).toHaveLength(6);
    for (const { endpoint } of calls) {
      expect(endpoint).toMatch(
        /^[a-z]+\.(get|list)[A-Z]|^pulls\.list$|^repos\.get$/,
      );
    }
  });
});
