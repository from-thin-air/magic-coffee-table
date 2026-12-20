# Repository discovery

Discovery builds a typed `RepositoryState` (`src/discovery/types.ts`) from the
GitHub API. It is strictly read-only: it talks to GitHub through the
`GitHubReadApi` interface, whose Octokit adapter only references `GET`
endpoints. Any failure or inconsistency throws a `DiscoveryError`, so no
partial state is ever returned.

## What is discovered

| Data          | Endpoint                    | Notes                                                      |
| ------------- | --------------------------- | ---------------------------------------------------------- |
| Repository    | `GET /repos/{owner}/{repo}` | Supplies the repository ID used for branch identity        |
| Artifacts     | `GET /actions/artifacts`    | Expired artifacts are dropped after the completeness check |
| Branches      | `GET /branches`             | Name and head SHA                                          |
| Pull requests | `GET /pulls?state=open`     | Head ref, SHA and repository, plus the merge commit        |
| Workflow runs | `GET /actions/runs`         | All runs, since continuity needs the last successful one   |
| Missing runs  | `GET /actions/runs/{id}`    | Only for runs referenced by artifacts but not listed       |

Identity rules:

- Workflows are identified by `workflowId`, which survives renames and moves.
- Branches are identified by repository ID and name (`branchKey`), because a
  fork's branch can share a name with a branch in the base repository.

## Resilience

- **Pagination:** every listing is fetched 100 items at a time until a short
  page is returned.
- **Completeness:** artifacts and workflow runs report `total_count`; a
  mismatch, or duplicate IDs (a sign of changes mid-discovery), aborts.
- **Rate limits:** primary limits wait for `x-ratelimit-reset`, secondary
  limits honour `retry-after`. Waits beyond two minutes fail instead.
- **Transient failures:** 5xx, 408 and network errors retry with exponential
  backoff, up to five attempts. Auth failures, missing permissions and other
  4xx errors fail immediately.

## GitHub API behaviour

Checked against live responses from a busy public repository.

### Workflow reruns

A rerun keeps the same run ID and increments `run_attempt`. The run listing
and `GET /actions/runs/{id}` only show the latest attempt, including its
`conclusion`; earlier attempts are only reachable through
`/runs/{id}/attempts/{n}`. Artifacts record the run ID but not the attempt.

So artifacts can only be attributed to a run, never to an attempt, and a run's
conclusion is that of its latest attempt.

### Deleted branches

Runs for a deleted branch stay in the listing with their original
`head_branch`, while the branch itself disappears from `/branches` (and
`GET /branches/{name}` returns 404). Nothing flags a branch as deleted;
absence from the branch and open pull request lists is the signal.

### Deleted workflow runs

`GET /actions/runs/{id}` returns 404 for a run that does not exist, and
discovery treats that as "run unknown" and leaves the run out of
`workflowRuns`. The artifact keeps its own run reference, so the retention
engine can see it has no matching run and protect it. This holds whether or
not GitHub removes artifacts together with their run, which has not been
verified.

### Pull requests and synthetic merge commits

A `pull_request` run's `head_sha` is the pull request's head commit, not the
synthetic merge commit (`refs/pull/N/merge`) that the workflow checks out. The
run lists its pull requests in `pull_requests`, and the artifact's
`workflow_run.head_sha` is the same head commit. The synthetic merge commit is
exposed as `merge_commit_sha` on the pull request, but is only a best-effort
value that may be null or stale.

The association is therefore: artifact → run (by ID) → pull request (by
`pullRequestNumbers`, or by head SHA and head repository). Pull requests from
forks have a different `headRepositoryId`, and it is null if the fork has been
deleted.
