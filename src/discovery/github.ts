import type { getOctokit } from '@actions/github';

import { type RetryOptions, withRetry } from './retry.js';
import type {
  Artifact,
  BranchHead,
  GitHubReadApi,
  Page,
  PullRequest,
  Repository,
  WorkflowRun,
} from './types.js';

export type Octokit = ReturnType<typeof getOctokit>;

/**
 * Adapts Octokit to the read-only API used by discovery. Only GET endpoints
 * are referenced here, so discovery cannot change anything on GitHub.
 */
export function createGitHubReadApi(
  octokit: Octokit,
  repository: Pick<Repository, 'owner' | 'name'>,
  retryOptions?: RetryOptions,
): GitHubReadApi {
  const { owner, name: repo } = repository;
  const retry = <T>(operation: () => Promise<T>) =>
    withRetry(operation, retryOptions);

  return {
    async getRepository() {
      const { data } = await retry(() =>
        octokit.rest.repos.get({ owner, repo }),
      );
      return { id: data.id, owner, name: repo };
    },

    async listArtifacts(page, perPage) {
      const { data } = await retry(() =>
        octokit.rest.actions.listArtifactsForRepo({
          owner,
          repo,
          page,
          per_page: perPage,
        }),
      );
      return {
        items: data.artifacts.map((artifact): Artifact => ({
          id: artifact.id,
          name: artifact.name,
          sizeInBytes: artifact.size_in_bytes,
          expired: artifact.expired,
          createdAt: artifact.created_at,
          expiresAt: artifact.expires_at,
          run:
            artifact.workflow_run?.id === undefined
              ? null
              : {
                  runId: artifact.workflow_run.id,
                  headRepositoryId:
                    artifact.workflow_run.head_repository_id ?? null,
                  headBranch: artifact.workflow_run.head_branch ?? null,
                  headSha: artifact.workflow_run.head_sha ?? null,
                },
        })),
        totalCount: data.total_count,
      };
    },

    async listBranches(page, perPage) {
      const { data } = await retry(() =>
        octokit.rest.repos.listBranches({
          owner,
          repo,
          page,
          per_page: perPage,
        }),
      );
      return {
        items: data.map((branch): BranchHead => ({
          name: branch.name,
          headSha: branch.commit.sha,
        })),
        totalCount: null,
      };
    },

    async listOpenPullRequests(page, perPage) {
      const { data } = await retry(() =>
        octokit.rest.pulls.list({
          owner,
          repo,
          state: 'open',
          page,
          per_page: perPage,
        }),
      );
      return {
        items: data.map((pull): PullRequest => ({
          number: pull.number,
          headRef: pull.head.ref,
          headSha: pull.head.sha,
          // GitHub returns null here when the fork has been deleted, despite its typings.
          headRepositoryId:
            (pull.head.repo as { id: number } | null)?.id ?? null,
          mergeCommitSha: pull.merge_commit_sha,
        })),
        totalCount: null,
      };
    },

    async listWorkflowRuns(page, perPage) {
      const { data } = await retry(() =>
        octokit.rest.actions.listWorkflowRunsForRepo({
          owner,
          repo,
          page,
          per_page: perPage,
        }),
      );
      return {
        items: data.workflow_runs.map(toWorkflowRun),
        totalCount: data.total_count,
      } satisfies Page<WorkflowRun>;
    },

    async getWorkflowRun(runId) {
      return retry(async () => {
        try {
          const { data } = await octokit.rest.actions.getWorkflowRun({
            owner,
            repo,
            run_id: runId,
          });
          return toWorkflowRun(data);
        } catch (error) {
          if ((error as { status?: number }).status === 404) return undefined;
          throw error;
        }
      });
    },
  };
}

type RawWorkflowRun = Awaited<
  ReturnType<Octokit['rest']['actions']['getWorkflowRun']>
>['data'];

function toWorkflowRun(run: RawWorkflowRun): WorkflowRun {
  return {
    id: run.id,
    workflowId: run.workflow_id,
    runNumber: run.run_number,
    runAttempt: run.run_attempt ?? 1,
    headBranch: run.head_branch,
    headSha: run.head_sha,
    headRepositoryId: run.head_repository.id,
    event: run.event,
    status: run.status,
    conclusion: run.conclusion,
    createdAt: run.created_at,
    pullRequestNumbers: (run.pull_requests ?? []).map((pull) => pull.number),
  };
}
