import * as core from '@actions/core';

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

export function run(): void {
  try {
    const { dryRun, token } = readInputs();
    core.setSecret(token);
    core.info(
      dryRun
        ? 'Dry run: nothing will disappear.'
        : 'Live run: things may disappear.',
    );
    for (const name of OUTPUT_NAMES) {
      core.setOutput(name, 0);
    }
  } catch (error) {
    core.setFailed(error instanceof Error ? error : String(error));
  }
}
