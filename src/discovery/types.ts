export interface Repository {
  id: number;
  owner: string;
  name: string;
}

/** Fields come from the artifact itself, so they survive deletion of its run. */
export interface ArtifactRunReference {
  runId: number;
  headRepositoryId: number | null;
  headBranch: string | null;
  headSha: string | null;
}

export interface Artifact {
  id: number;
  name: string;
  sizeInBytes: number;
  expired: boolean;
  createdAt: string | null;
  expiresAt: string | null;
  /** Null when GitHub reports no workflow run for the artifact. */
  run: ArtifactRunReference | null;
}

export interface BranchHead {
  name: string;
  headSha: string;
}

/** A branch of the repository being scanned. */
export interface Branch extends BranchHead {
  repositoryId: number;
}

export interface PullRequest {
  number: number;
  headRef: string;
  headSha: string;
  /** Null when the head repository (usually a fork) has been deleted. */
  headRepositoryId: number | null;
  /** The synthetic merge commit at `refs/pull/<number>/merge`, if computed. */
  mergeCommitSha: string | null;
}

export interface WorkflowRun {
  id: number;
  /** Stable across workflow renames and file moves, unlike name or path. */
  workflowId: number;
  runNumber: number;
  /** Only the latest attempt is visible: GitHub reuses the run ID on rerun. */
  runAttempt: number;
  headBranch: string | null;
  headSha: string;
  headRepositoryId: number | null;
  event: string;
  status: string | null;
  conclusion: string | null;
  createdAt: string;
  pullRequestNumbers: number[];
}

/**
 * Everything the retention engine needs to know about a repository.
 * Artifacts are non-expired; a missing run for an artifact means the run
 * could not be found and the artifact's relevance is unknown.
 */
export interface RepositoryState {
  repository: Repository;
  artifacts: Artifact[];
  branches: Branch[];
  pullRequests: PullRequest[];
  workflowRuns: WorkflowRun[];
}

export interface Page<T> {
  items: T[];
  /** Reported by endpoints that provide it, used to detect truncation. */
  totalCount: number | null;
}

/**
 * The read-only view of GitHub that discovery is allowed to use.
 * It deliberately has no way to modify or delete anything.
 */
export interface GitHubReadApi {
  getRepository(): Promise<Repository>;
  listArtifacts(page: number, perPage: number): Promise<Page<Artifact>>;
  listBranches(page: number, perPage: number): Promise<Page<BranchHead>>;
  listOpenPullRequests(
    page: number,
    perPage: number,
  ): Promise<Page<PullRequest>>;
  listWorkflowRuns(page: number, perPage: number): Promise<Page<WorkflowRun>>;
  /** Resolves to undefined when the run no longer exists. */
  getWorkflowRun(runId: number): Promise<WorkflowRun | undefined>;
}

/** Branches are identified by repository as well as name, so forks can reuse names. */
export function branchKey(
  repositoryId: number | null,
  name: string | null,
): string {
  return `${String(repositoryId)}:${String(name)}`;
}
