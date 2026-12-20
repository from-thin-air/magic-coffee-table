import * as core from '@actions/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { OUTPUT_NAMES, readInputs, run } from './main.js';

vi.mock('@actions/core');

const inputs = (dryRun: boolean | Error, token: string) => {
  vi.mocked(core.getBooleanInput).mockImplementation(() => {
    if (dryRun instanceof Error) throw dryRun;
    return dryRun;
  });
  vi.mocked(core.getInput).mockReturnValue(token);
};

describe('readInputs', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('reads dry-run and token', () => {
    inputs(true, 'abc');
    expect(readInputs()).toEqual({ dryRun: true, token: 'abc' });
    expect(core.getInput).toHaveBeenCalledWith('token', { required: true });
  });
});

describe('run', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('masks the token and sets every output', () => {
    inputs(true, 'abc');
    run();
    expect(core.setSecret).toHaveBeenCalledWith('abc');
    expect(core.setFailed).not.toHaveBeenCalled();
    expect(vi.mocked(core.setOutput).mock.calls.map(([name]) => name)).toEqual(
      OUTPUT_NAMES,
    );
  });

  it('reports live runs', () => {
    inputs(false, 'abc');
    run();
    expect(core.info).toHaveBeenCalledWith('Live run: things may disappear.');
  });

  it('fails the action when inputs are invalid', () => {
    inputs(new Error('bad input'), 'abc');
    run();
    expect(core.setFailed).toHaveBeenCalledWith(new Error('bad input'));
  });

  it('fails the action on non-Error throws', () => {
    vi.mocked(core.getBooleanInput).mockImplementation(() => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw 'nope';
    });
    run();
    expect(core.setFailed).toHaveBeenCalledWith('nope');
  });
});
