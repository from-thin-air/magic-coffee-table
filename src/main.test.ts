import * as core from '@actions/core';
import * as github from '@actions/github';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DiscoveryError, discoverRepository } from './discovery/discover.js';
import { OUTPUT_NAMES, readInputs, run } from './main.js';
import type { RepositoryState } from './discovery/types.js';

vi.mock('@actions/core');
vi.mock('@actions/github', () => ({
  context: { repo: { owner: 'octo', repo: 'table' } },
  getOctokit: vi.fn(() => ({ rest: {} })),
}));
vi.mock('./discovery/discover.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./discovery/discover.js')>()),
  discoverRepository: vi.fn(),
}));

const state = (artifactCount: number): RepositoryState => ({
  repository: { id: 1, owner: 'octo', name: 'table' },
  artifacts: Array.from({ length: artifactCount }, (_, id) => ({
    id,
    name: 'a',
    sizeInBytes: 1,
    expired: false,
    createdAt: null,
    expiresAt: null,
    run: null,
  })),
  branches: [],
  pullRequests: [],
  workflowRuns: [],
});

const inputs = (dryRun: boolean | Error, token: string, debug = false) => {
  vi.mocked(core.getBooleanInput).mockImplementation((name) => {
    if (dryRun instanceof Error) throw dryRun;
    return name === 'debug' ? debug : dryRun;
  });
  vi.mocked(core.getInput).mockReturnValue(token);
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(github.getOctokit).mockReturnValue({
    rest: {},
  } as unknown as ReturnType<typeof github.getOctokit>);
});

describe('readInputs', () => {
  it('reads debug, dry-run and token', () => {
    inputs(true, 'abc');
    expect(readInputs()).toEqual({
      debug: false,
      dryRun: true,
      token: 'abc',
    });
    expect(core.getInput).toHaveBeenCalledWith('token', { required: true });
  });
});

describe('run', () => {
  it('masks the token, authenticates, discovers and sets every output', async () => {
    inputs(true, 'abc');
    vi.mocked(discoverRepository).mockResolvedValue(state(3));
    await run();
    expect(core.setSecret).toHaveBeenCalledWith('abc');
    expect(github.getOctokit).toHaveBeenCalledWith('abc');
    expect(core.setFailed).not.toHaveBeenCalled();
    expect(Object.fromEntries(vi.mocked(core.setOutput).mock.calls)).toEqual({
      'artifacts-discovered': 3,
      'artifacts-retained': 3,
      'artifacts-eligible': 0,
      'artifacts-deleted': 0,
      'bytes-reclaimable': 0,
      'bytes-reclaimed': 0,
    });
    expect(vi.mocked(core.setOutput).mock.calls.map(([name]) => name)).toEqual(
      OUTPUT_NAMES,
    );
  });

  it('reports what is eligible for deletion without deleting anything', async () => {
    inputs(true, 'abc');
    const base = state(1);
    vi.mocked(discoverRepository).mockResolvedValue({
      ...base,
      artifacts: [
        {
          id: 1,
          name: 'a',
          sizeInBytes: 5,
          expired: false,
          createdAt: null,
          expiresAt: null,
          run: {
            runId: 9,
            headRepositoryId: 1,
            headBranch: 'gone',
            headSha: 'x',
          },
        },
      ],
      workflowRuns: [
        {
          id: 9,
          workflowId: 1,
          runNumber: 1,
          runAttempt: 1,
          headBranch: 'gone',
          headSha: 'x',
          headRepositoryId: 1,
          event: 'push',
          status: 'completed',
          conclusion: 'success',
          createdAt: '2026-01-01T00:00:00Z',
          pullRequestNumbers: [],
        },
      ],
    });
    await run();
    const outputs = Object.fromEntries(vi.mocked(core.setOutput).mock.calls);
    expect(outputs).toMatchObject({
      'artifacts-eligible': 1,
      'bytes-reclaimable': 5,
      'artifacts-deleted': 0,
      'bytes-reclaimed': 0,
    });
  });

  it('lists every artifact decision when the debug input is set', async () => {
    inputs(true, 'abc', true);
    vi.mocked(discoverRepository).mockResolvedValue(state(2));
    await run();
    expect(core.startGroup).toHaveBeenCalledWith('Artifact decisions');
    expect(core.endGroup).toHaveBeenCalled();
    const lines = vi.mocked(core.info).mock.calls.map(([line]) => line);
    expect(lines.filter((line) => line.startsWith('RETAIN #'))).toHaveLength(2);
  });

  it('lists decisions when the runner has debug logging enabled', async () => {
    inputs(true, 'abc');
    vi.mocked(core.isDebug).mockReturnValue(true);
    vi.mocked(discoverRepository).mockResolvedValue(state(1));
    await run();
    expect(core.startGroup).toHaveBeenCalled();
  });

  it('stays quiet about individual artifacts by default', async () => {
    inputs(true, 'abc');
    vi.mocked(discoverRepository).mockResolvedValue(state(1));
    await run();
    expect(core.startGroup).not.toHaveBeenCalled();
  });

  it('reports live runs', async () => {
    inputs(false, 'abc');
    vi.mocked(discoverRepository).mockResolvedValue(state(0));
    await run();
    expect(core.info).toHaveBeenCalledWith('Live run: things may disappear.');
  });

  it('fails the action when inputs are invalid', async () => {
    inputs(new Error('bad input'), 'abc');
    await run();
    expect(core.setFailed).toHaveBeenCalledWith(new Error('bad input'));
    expect(discoverRepository).not.toHaveBeenCalled();
  });

  it('fails the action, setting no outputs, when discovery fails', async () => {
    inputs(false, 'abc');
    const error = new DiscoveryError('incomplete');
    vi.mocked(discoverRepository).mockRejectedValue(error);
    await run();
    expect(core.setFailed).toHaveBeenCalledWith(error);
    expect(core.setOutput).not.toHaveBeenCalled();
  });

  it('fails the action on non-Error throws', async () => {
    vi.mocked(core.getBooleanInput).mockImplementation(() => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw 'nope';
    });
    await run();
    expect(core.setFailed).toHaveBeenCalledWith('nope');
  });
});
