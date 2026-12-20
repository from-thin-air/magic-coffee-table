# Retention engine

`planRetention` (`src/retention/retention.ts`) turns a `RepositoryState` into a
`RetentionPlan`. It is a pure, deterministic function: no API calls, clocks or
randomness, and its output does not depend on the order of its input.

An artifact is **retained if any criterion protects it**, otherwise it is
**eligible for deletion**. Every decision carries identifiable reasons, and
every artifact appears exactly once, so artifacts that satisfy several criteria
are never counted twice.

## Criteria

### Workflow continuity

Runs are grouped by workflow ID and branch identity (repository ID and name).
Only branches that are still active form groups: existing branches, and the
head branches of open pull requests, including those from forks. Within a
group, runs are ordered, and:

- the latest successful run is protected (`latest-successful-run`),
- every later run is protected whatever its conclusion
  (`after-latest-successful-run`),
- if the group has never succeeded, all of it is protected
  (`never-succeeded`).

Earlier runs are eligible (`superseded-by-successful-run`). Runs on branches
that no longer exist have no continuity protection
(`branch-no-longer-active`).

Runs are ordered by run number, with the run ID breaking ties. The run number
is assigned when a run is created and is unchanged by reruns, so, unlike
timestamps, it is not affected by clock skew or by when a run was retried.

Only `success` counts as success. Cancelled, skipped, timed out, neutral and
other conclusions do not.

### Branch heads

An artifact is protected when its commit is the head of an existing branch
(`branch-head`), the head of an open pull request (`pull-request-head`), or the
synthetic merge commit of an open pull request (`pull-request-merge-commit`).
This is judged from the artifact's own commit, so every workflow that ran on
that commit is protected, and it applies independently of workflow continuity.

### Safety

Artifacts whose relevance cannot be established are retained:

- `non-terminal-run`: the run has not completed, or completed with no
  conclusion.
- `unknown-run`: the artifact's run is not in the repository state, for
  example because it was deleted.
- `ambiguous-metadata`: the artifact has no run reference or head commit, the
  run has no head branch or repository (for instance a pull request whose fork
  was deleted), or the artifact and its run disagree about the commit.

## Reruns

A rerun keeps its run ID and run number, and GitHub only exposes the latest
attempt. Artifacts are therefore judged as part of their run using the latest
attempt's conclusion:

- A run that succeeded on a later attempt is a success, and all of its
  artifacts, including any from failed attempts, are kept.
- A run being rerun is in progress and so protected. It is not a success, so
  the previous successful run remains the baseline until the rerun completes.

## Limitations

- Runs triggered by tags or other non-branch refs report the ref name as their
  head branch, which is indistinguishable from a deleted branch, so their
  artifacts are treated as belonging to a deleted branch and become eligible
  unless another criterion protects them. Discovering tags is not yet
  implemented.
