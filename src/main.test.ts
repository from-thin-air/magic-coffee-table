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

const inputs = (dryRun: boolean | Error, token: string) => {
  vi.mocked(core.getBooleanInput).mockImplementation(() => {
    if (dryRun instanceof Error) throw dryRun;
    return dryRun;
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
  it('reads dry-run and token', () => {
    inputs(true, 'abc');
    expect(readInputs()).toEqual({ dryRun: true, token: 'abc' });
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
    expect(vi.mocked(core.setOutput).mock.calls).toEqual(
      OUTPUT_NAMES.map((name) => [
        name,
        name === 'artifacts-discovered' ? 3 : 0,
      ]),
    );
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
