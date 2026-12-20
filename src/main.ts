import * as core from '@actions/core';
import * as github from '@actions/github';

import { describeDecisions } from './debug.js';
import { discoverRepository } from './discovery/discover.js';
import { createGitHubReadApi } from './discovery/github.js';
import { planRetention } from './retention/retention.js';

export interface Inputs {
  debug: boolean;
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
    debug: core.getBooleanInput('debug'),
    dryRun: core.getBooleanInput('dry-run'),
    token: core.getInput('token', { required: true }),
  };
}

export async function run(): Promise<void> {
  try {
    const { debug, dryRun, token } = readInputs();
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

    const plan = planRetention(state);
    core.info(
      `${String(plan.retained.artifacts)} artifacts will stay on the table; ${String(plan.eligible.artifacts)} (${String(plan.eligible.bytes)} bytes) are eligible to disappear.`,
    );

    if (debug || core.isDebug()) {
      core.startGroup('Artifact decisions');
      for (const line of describeDecisions(plan.decisions)) core.info(line);
      core.endGroup();
    }

    const outputs: Record<(typeof OUTPUT_NAMES)[number], number> = {
      'artifacts-discovered': plan.discovered.artifacts,
      'artifacts-retained': plan.retained.artifacts,
      'artifacts-eligible': plan.eligible.artifacts,
      'artifacts-deleted': 0,
      'bytes-reclaimable': plan.eligible.bytes,
      'bytes-reclaimed': 0,
    };
    for (const name of OUTPUT_NAMES) core.setOutput(name, outputs[name]);
  } catch (error) {
    core.setFailed(error instanceof Error ? error : String(error));
  }
}
