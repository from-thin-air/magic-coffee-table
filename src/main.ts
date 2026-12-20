import * as core from '@actions/core';
import * as github from '@actions/github';

import { discoverRepository } from './discovery/discover.js';
import { createGitHubReadApi } from './discovery/github.js';

export interface Inputs {
  dryRun: boolean;
  token: string;
}

export const OUTPUT_NAMES = [
  'artifacts-discovered',
  'artifacts-retained',
  'artifacts-eligible',
  'artifacts-deleted',
  'bytes-reclaimable',
  'bytes-reclaimed',
] as const;

export function readInputs(): Inputs {
  return {
    dryRun: core.getBooleanInput('dry-run'),
    token: core.getInput('token', { required: true }),
  };
}

export async function run(): Promise<void> {
  try {
    const { dryRun, token } = readInputs();
    core.setSecret(token);
    core.info(
      dryRun
        ? 'Dry run: nothing will disappear.'
        : 'Live run: things may disappear.',
    );

    const { owner, repo } = github.context.repo;
    const state = await discoverRepository(
      createGitHubReadApi(github.getOctokit(token), { owner, name: repo }),
    );
    core.info(
      `Found ${String(state.artifacts.length)} artifacts, ${String(state.branches.length)} branches, ${String(state.pullRequests.length)} open pull requests and ${String(state.workflowRuns.length)} workflow runs.`,
    );

    for (const name of OUTPUT_NAMES) {
      core.setOutput(
        name,
        name === 'artifacts-discovered' ? state.artifacts.length : 0,
      );
    }
  } catch (error) {
    core.setFailed(error instanceof Error ? error : String(error));
  }
}
