import type {
  Artifact,
  GitHubReadApi,
  Page,
  RepositoryState,
  WorkflowRun,
} from './types.js';

export const PAGE_SIZE = 100;

/** Thrown when discovery cannot be trusted; deletion must not proceed. */
export class DiscoveryError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'DiscoveryError';
  }
}

async function fetchAll<T>(
  description: string,
  fetchPage: (page: number, perPage: number) => Promise<Page<T>>,
): Promise<T[]> {
  const items: T[] = [];
  let result: Page<T>;
  let page = 1;

  try {
    do {
      result = await fetchPage(page++, PAGE_SIZE);
      items.push(...result.items);
    } while (result.items.length === PAGE_SIZE);
  } catch (error) {
    throw new DiscoveryError(
      `Failed to discover ${description}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  const expectedTotal = result.totalCount;
  if (expectedTotal !== null && items.length !== expectedTotal) {
    throw new DiscoveryError(
      `Incomplete discovery of ${description}: expected ${String(expectedTotal)} but received ${String(items.length)}`,
    );
  }
  return items;
}

function unique<T>(description: string, items: T[], id: (item: T) => number) {
  const ids = new Set(items.map(id));
  if (ids.size !== items.length) {
    throw new DiscoveryError(
      `Inconsistent discovery of ${description}: duplicate entries returned, likely because they changed during discovery`,
    );
  }
}

/**
 * Builds a complete picture of the repository. Any failure or inconsistency
 * throws a DiscoveryError rather than returning partial state.
 */
export async function discoverRepository(
  api: GitHubReadApi,
): Promise<RepositoryState> {
  const repository = await api.getRepository().catch((error: unknown) => {
    throw new DiscoveryError(
      `Failed to discover the repository: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  });

  const allArtifacts = await fetchAll('artifacts', (page, size) =>
    api.listArtifacts(page, size),
  );
  const branchHeads = await fetchAll('branches', (page, size) =>
    api.listBranches(page, size),
  );
  const pullRequests = await fetchAll('pull requests', (page, size) =>
    api.listOpenPullRequests(page, size),
  );
  const listedRuns = await fetchAll('workflow runs', (page, size) =>
    api.listWorkflowRuns(page, size),
  );

  unique('artifacts', allArtifacts, (artifact) => artifact.id);
  unique('workflow runs', listedRuns, (run) => run.id);

  const artifacts = allArtifacts.filter((artifact) => !artifact.expired);
  const workflowRuns = await withMissingRuns(api, artifacts, listedRuns);

  return {
    repository,
    artifacts,
    branches: branchHeads.map((branch) => ({
      ...branch,
      repositoryId: repository.id,
    })),
    pullRequests,
    workflowRuns,
  };
}

/**
 * The run listing can omit runs that artifacts refer to, so fetch those
 * directly. Runs that no longer exist stay absent, which leaves the artifact
 * with unknown relevance for the retention engine to protect.
 */
async function withMissingRuns(
  api: GitHubReadApi,
  artifacts: Artifact[],
  listedRuns: WorkflowRun[],
): Promise<WorkflowRun[]> {
  const known = new Set(listedRuns.map((run) => run.id));
  const missingIds = [
    ...new Set(
      artifacts.flatMap((artifact) =>
        artifact.run && !known.has(artifact.run.runId)
          ? [artifact.run.runId]
          : [],
      ),
    ),
  ];

  const fetched: WorkflowRun[] = [];
  for (const runId of missingIds) {
    try {
      const run = await api.getWorkflowRun(runId);
      if (run) fetched.push(run);
    } catch (error) {
      throw new DiscoveryError(
        `Failed to discover workflow run ${String(runId)}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }
  return [...listedRuns, ...fetched];
}
