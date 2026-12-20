# Magic Coffee Table

Trust me.

Sometimes I'll see how far I can push this thing.

Just leave shit everywhere.

Sure enough, the next day it's gone.

Inspired by [The Magic Basket](https://www.youtube.com/watch?v=SqQgDwA0BNU),
a comedy sketch by Troy Kinne.

Intelligent, relevance-based artifact retention for GitHub Actions.

## Motivation

GitHub Actions provides time-based artifact retention. However, the
age of an artifact is not necessarily indicative of its usefulness.

An artifact from a pull request that has been open for several months
may still be required for review, whereas dozens of artifacts generated
yesterday may already be obsolete.

Magic Coffee Table determines which artifacts remain relevant based
on the current state of a repository and its workflows, rather than
relying on arbitrary expiration periods.

It reduces storage consumption without sacrificing useful build
outputs or debugging information.

Leave your artifacts wherever you like. The coffee table will take
care of them.

## Retention policy

An artifact is retained if it satisfies **either** of the following
criteria.

### 1. Workflow continuity

For each workflow on each active branch, retain artifacts associated
with:

- The most recent successful workflow run.
- Every subsequent workflow run, regardless of its conclusion.

If a workflow begins failing, this preserves the artifacts from the
last known successful execution and everything that has happened since.

Once the workflow succeeds again, artifacts from earlier runs become
eligible for deletion.

If a workflow has never succeeded on an active branch, retain its
artifacts until a successful run establishes a baseline.

### 2. Branch heads

Retain all artifacts associated with the current head commit of every
existing branch.

This ensures that the outputs associated with the latest version of
any active branch remain available, including branches associated
with dormant pull requests.

Pull request workflows that execute against synthetic merge commits
must also be accounted for, including pull requests originating from
forks.

### Deletion

Artifacts that satisfy neither retention criterion are eligible for
deletion.

Artifacts associated with deleted branches are no longer protected
by branch-specific workflow continuity.

Open pull requests originating from forks must be treated as active
branches for retention purposes.

Workflow runs, logs, check results, commit statuses, caches and
releases must never be deleted or modified by this action.

GitHub's native artifact expiration policy remains an upper limit
on retention.

## Examples

| Scenario                                      | Behaviour                                                                  |
| --------------------------------------------- | -------------------------------------------------------------------------- |
| Workflow succeeds repeatedly                  | Retain the latest successful run and any branch-head artifacts             |
| Workflow begins failing                       | Retain the last successful run and subsequent runs                         |
| Workflow recovers                             | Earlier debugging artifacts become eligible for deletion                   |
| Workflow has never succeeded                  | Retain all artifacts while the branch remains active                       |
| Pull request remains dormant                  | Current preview artifacts remain available                                 |
| Pull request receives new commits             | Superseded artifacts become eligible for deletion when no longer protected |
| Pull request is merged and its branch deleted | Obsolete branch artifacts become eligible for deletion                     |
| Multiple workflows run on the same commit     | Retain all artifacts associated with the branch head                       |

## Usage

The action is designed to run periodically and requires no
modifications to existing build workflows.

```yaml
name: Magic Coffee Table

on:
  schedule:
    - cron: '23 3 * * *'
  workflow_dispatch:

permissions:
  actions: write
  contents: read
  pull-requests: read

jobs:
  cleanup:
    runs-on: ubuntu-latest
    steps:
      - uses: OWNER/magic-coffee-table@v1
        with:
          dry-run: true
```

Replace `OWNER` with the repository owner's name.

Set `dry-run` to `false` to enable the magic.

### Inputs

| Input     | Description                                                                                      | Default        |
| --------- | ------------------------------------------------------------------------------------------------ | -------------- |
| `debug`   | List every artifact with its dates, verdict and reasons (also enabled by GitHub's debug logging) | `false`        |
| `dry-run` | Report what would disappear without deleting anything                                            | `true`         |
| `token`   | GitHub token used to access the repository                                                       | `github.token` |

### Outputs

| Output                 | Description                               |
| ---------------------- | ----------------------------------------- |
| `artifacts-discovered` | Number of artifacts discovered            |
| `artifacts-retained`   | Number of artifacts retained              |
| `artifacts-eligible`   | Number of artifacts eligible for deletion |
| `artifacts-deleted`    | Number of artifacts successfully deleted  |
| `bytes-reclaimable`    | Storage eligible for reclamation          |
| `bytes-reclaimed`      | Storage successfully reclaimed            |

## Safety

Artifact deletion is irreversible. The action must therefore behave
conservatively.

- Dry-run mode must be enabled by default.
- Never delete artifacts associated with non-terminal workflow runs.
- Never delete an artifact whose relevance cannot be confidently
  established.
- Complete repository discovery before performing any deletion.
- Abort deletion if repository discovery fails or returns incomplete
  information.
- Handle pagination for all relevant GitHub API endpoints.
- Account for forked pull requests, synthetic merge commits and
  workflow reruns.
- Distinguish branches with identical names in different repositories.
- Revalidate relevant repository state before deleting artifacts
  where concurrent changes could affect retention decisions.
- Do not include newly discovered artifacts in an existing deletion
  plan without evaluating their retention eligibility.
- Use the repository-scoped GitHub token without requiring a
  personal access token.

The action must be idempotent and safe to execute repeatedly.

When in doubt, leave it on the coffee table.

## Reporting

Each execution should produce a GitHub Actions job summary containing:

- Total artifacts discovered.
- Total storage occupied.
- Artifacts protected by workflow continuity.
- Artifacts protected by branch-head retention.
- Artifacts protected by safety constraints.
- Artifacts eligible for deletion.
- Artifacts deleted.
- Storage reclaimed, or potentially reclaimable in dry-run mode.
- Remaining artifact storage.
- Warnings and skipped artifacts.

Every retention decision should have an identifiable reason.

An artifact may satisfy multiple retention criteria, but must only
be counted once in aggregate storage and artifact totals.

Reporting should distinguish actual deletion from hypothetical
deletion in dry-run mode.

Storage reclaimed refers to artifact storage removed, not a reduction
in previously accrued GitHub billing usage.

The summary should be informative but playful.

For example:

> You left 37 artifacts on the coffee table.
>
> 36 have mysteriously disappeared.
>
> 798.67 MiB reclaimed.
>
> Nobody knows how.

## Implementation

Implement as a TypeScript GitHub Action using the official GitHub
Actions toolkit.

Separate repository discovery, retention decisions, deletion and
reporting into distinct components.

The retention policy should be implemented as pure, deterministic
functions operating on repository state, independently of the
GitHub API.

Prioritise functional, self-documenting code and comprehensive
automated testing.

Avoid unnecessary abstractions, dependencies and configuration.

## Implementation roadmap

The following checklist tracks implementation progress.

Tasks should only be marked complete once their implementation
and relevant automated tests are complete.

Keep this roadmap up to date as the project evolves.

### Phase 1: Project foundations

- [x] Initialise the TypeScript project.
- [x] Configure TypeScript with strict type checking.
- [x] Configure the official GitHub Actions toolkit.
- [x] Configure linting.
- [x] Configure formatting.
- [x] Configure VSCode to lint and format on save, and to auto-save
      files on focus change.
- [x] Recommend the required VSCode extensions.
- [x] Configure a unit testing framework.
- [x] Configure test coverage reporting.
- [x] Configure JavaScript bundling for action distribution.
- [x] Define the action metadata in `action.yml`.
- [x] Define action inputs and defaults.
- [x] Define action outputs.
- [x] Create the action entry point.
- [x] Configure an appropriate supported Node.js runtime.
- [x] Pin `.nvmrc` to the newest Node.js version supported by the GitHub
      Actions runtime, and use it for development and CI.
- [x] Target that Node.js version in TypeScript and the bundler.
- [x] Create a continuous integration workflow.
- [x] Fail continuous integration when linting or formatting checks fail.
- [x] Add an open-source licence.

### Phase 2: Repository discovery

- [x] Authenticate using the supplied GitHub token.
- [x] Determine the repository from the GitHub Actions context.
- [x] Discover all non-expired repository artifacts.
- [x] Discover all repository branches and their head commits.
- [x] Discover all open pull requests.
- [x] Discover pull request head repositories and commits.
- [x] Discover relevant workflow runs.
- [x] Associate artifacts with their workflow runs.
- [x] Identify workflows by stable workflow IDs.
- [x] Identify branches by repository and branch identity.
- [x] Resolve pull request synthetic merge commit associations.
- [x] Investigate GitHub API behaviour for workflow reruns.
- [x] Investigate GitHub API behaviour for deleted branches.
- [x] Investigate GitHub API behaviour for deleted workflow runs.
- [x] Implement pagination for all applicable API endpoints.
- [x] Handle GitHub API rate limits.
- [x] Handle transient API failures.
- [x] Detect incomplete repository discovery.
- [x] Represent discovered repository state using typed data structures.
- [x] Ensure repository discovery performs no destructive operations.

### Phase 3: Retention engine

- [x] Implement the retention engine as pure functions.
- [x] Group workflow runs by workflow and branch identity.
- [x] Determine a reliable ordering of workflow runs.
- [x] Determine the most recent successful run for each group.
- [x] Protect artifacts from the most recent successful run.
- [x] Protect artifacts from subsequent runs.
- [x] Protect artifacts from workflows that have never succeeded
      on an active branch.
- [x] Protect artifacts associated with current branch heads.
- [x] Protect artifacts associated with current open PR heads.
- [x] Account for synthetic pull request merge commits.
- [x] Account for workflow reruns and run attempts.
- [x] Remove branch-specific protection for deleted branches.
- [x] Protect artifacts associated with non-terminal runs.
- [x] Protect artifacts with missing or ambiguous metadata.
- [x] Combine retention criteria using logical OR.
- [x] Generate identifiable reasons for retention decisions.
- [x] Generate identifiable reasons for deletion eligibility.
- [x] Produce a deterministic deletion plan.
- [x] Calculate retained and reclaimable storage.
- [x] Ensure artifacts satisfying multiple criteria are not
      double-counted.

### Phase 4: Deletion engine

- [ ] Implement dry-run mode.
- [ ] Enable dry-run mode by default.
- [ ] Validate the deletion plan before execution.
- [ ] Prevent deletion following incomplete discovery.
- [ ] Revalidate relevant repository state before deletion.
- [ ] Handle branches changing during execution.
- [ ] Handle workflow runs changing during execution.
- [ ] Handle pull requests changing during execution.
- [ ] Delete eligible artifacts through the GitHub API.
- [ ] Ensure no other GitHub resources can be deleted.
- [ ] Handle artifacts that have already disappeared.
- [ ] Handle deletion failures.
- [ ] Handle partially successful deletion operations.
- [ ] Calculate actual reclaimed storage.
- [ ] Ensure repeated execution is safe and idempotent.

### Phase 5: Reporting

- [ ] Implement structured execution results.
- [ ] Implement GitHub Actions job summaries.
- [ ] Report total discovered artifacts and storage.
- [ ] Report retained artifacts and storage.
- [ ] Report retention reasons.
- [ ] Report deletion eligibility and reclaimable storage.
- [ ] Report successfully deleted artifacts.
- [ ] Report actual reclaimed storage.
- [ ] Report remaining artifact storage.
- [ ] Report warnings and skipped artifacts.
- [ ] Clearly distinguish dry-run results from actual deletion.
- [ ] Populate action outputs.
- [ ] Format storage quantities in human-readable units.
- [ ] Sprinkle a little humour throughout the reporting.
- [ ] Resist the temptation to make the reporting so magical
      that nobody understands what actually happened.

### Phase 6: Retention policy tests

- [ ] Test a repository with no artifacts.
- [ ] Test a single successful workflow run.
- [ ] Test consecutive successful workflow runs.
- [ ] Test a successful run followed by a failure.
- [ ] Test consecutive workflow failures.
- [ ] Test recovery following failures.
- [ ] Test workflows that have never succeeded.
- [ ] Test cancelled workflow runs.
- [ ] Test skipped workflow runs.
- [ ] Test timed-out workflow runs.
- [ ] Test queued and in-progress workflow runs.
- [ ] Test other non-terminal workflow states.
- [ ] Test multiple workflows on the same branch.
- [ ] Test the same workflow on multiple branches.
- [ ] Test multiple artifacts from a single workflow run.
- [ ] Test multiple workflow runs on the same commit.
- [ ] Test retention of current branch-head artifacts.
- [ ] Test branch-head retention independently of workflow continuity.
- [ ] Test active branches without open pull requests.
- [ ] Test deleted branches.
- [ ] Test dormant pull requests.
- [ ] Test updated pull request heads.
- [ ] Test merged pull requests.
- [ ] Test closed but unmerged pull requests.
- [ ] Test forked pull requests.
- [ ] Test identical branch names in different repositories.
- [ ] Test synthetic pull request merge commits.
- [ ] Test workflow reruns.
- [ ] Test workflow reruns with differing conclusions.
- [ ] Test missing artifact metadata.
- [ ] Test ambiguous artifact associations.
- [ ] Test artifacts whose workflow runs cannot be retrieved.
- [ ] Test artifacts satisfying multiple retention criteria.
- [ ] Test deterministic retention decisions.
- [ ] Test retention policy invariants.

### Phase 7: API and integration tests

- [ ] Test paginated artifact discovery.
- [ ] Test paginated branch discovery.
- [ ] Test paginated pull request discovery.
- [ ] Test paginated workflow run discovery.
- [ ] Test API authentication failures.
- [ ] Test insufficient token permissions.
- [ ] Test API rate limiting.
- [ ] Test transient API failures.
- [ ] Test partial repository discovery.
- [ ] Test dry-run execution.
- [ ] Verify dry-run mode never issues deletion requests.
- [ ] Test successful artifact deletion.
- [ ] Test partial deletion failures.
- [ ] Test concurrent artifact deletion.
- [ ] Test concurrent branch changes.
- [ ] Test concurrent pull request changes.
- [ ] Test concurrent workflow execution.
- [ ] Test repeated execution.
- [ ] Test job summary generation.
- [ ] Test action outputs.
- [ ] Test storage accounting.
- [ ] Verify that no non-artifact resources are modified.
- [ ] Run an end-to-end test in a disposable repository.
- [ ] Verify behaviour against real GitHub API responses.

### Phase 8: Automated maintenance

The project should require minimal ongoing manual maintenance.

- [ ] Configure Dependabot for npm dependencies.
- [ ] Configure Dependabot for GitHub Actions dependencies.
- [ ] Configure appropriate dependency update grouping.
- [ ] Configure automated merging of eligible dependency updates.
- [ ] Require successful CI checks before automated merging.
- [ ] Define safeguards for dependency updates requiring review.
- [ ] Automate regeneration of bundled JavaScript when dependencies
      or TypeScript sources change.
- [ ] Verify that bundled JavaScript matches the TypeScript source.
- [ ] Configure automated security scanning.
- [ ] Configure dependency vulnerability monitoring.
- [ ] Establish a process for supported Node.js runtime upgrades.
- [ ] Document the maintenance automation.

### Phase 9: Automated releases

Consumers should be able to reference a floating major-version tag
and automatically receive compatible fixes and improvements.

- [ ] Establish a semantic versioning strategy.
- [ ] Establish a conventional commit or equivalent release strategy.
- [ ] Automate version determination.
- [ ] Automate changelog generation.
- [ ] Automate GitHub release creation.
- [ ] Include bundled JavaScript in released action revisions.
- [ ] Create immutable version-specific release tags.
- [ ] Automatically maintain floating major-version tags.
- [ ] Ensure release tags are only advanced after successful checks.
- [ ] Ensure dependency updates can trigger compatible releases.
- [ ] Prevent breaking changes from silently advancing an existing
      major-version tag.
- [ ] Document the release process.
- [ ] Verify the release workflow end to end.

### Phase 10: Documentation and publication

- [ ] Finalise the README.
- [ ] Verify the link to the original comedy sketch.
- [ ] Document all action inputs.
- [ ] Document all action outputs.
- [ ] Document required GitHub token permissions.
- [ ] Document the retention policy with examples.
- [ ] Document safety guarantees and limitations.
- [ ] Document interactions with GitHub's native artifact expiration.
- [ ] Document interactions with GitHub Actions storage billing.
- [ ] Document dry-run usage.
- [ ] Document scheduled usage.
- [ ] Document manual workflow dispatch usage.
- [ ] Add contributing guidelines.
- [ ] Add a security policy.
- [ ] Configure GitHub Marketplace branding.
- [ ] Publish the first stable release.
- [ ] Publish the action to GitHub Marketplace.

### Phase 11: Dogfooding

- [ ] Configure Magic Coffee Table to manage its own artifacts.
- [ ] Deploy in dry-run mode to the repository that inspired it.
- [ ] Review retention decisions against real workflow history.
- [ ] Enable actual deletion once satisfied with the results.
- [ ] Verify that the expected artifacts remain available.
- [ ] Verify that obsolete artifacts have disappeared.
- [ ] Deploy to additional repositories.
- [ ] Verify that consumers receive compatible updates through `@v1`.
- [ ] Leave some shit everywhere and see how far we can push this thing.
- [ ] Go paddling in a stream.

## Non-goals

The initial release deliberately avoids:

- Arbitrary minimum artifact ages.
- Configurable artifact counts.
- Storage quotas.
- Artifact name matching rules.
- Workflow-specific configuration.
- External databases.
- External infrastructure.
- Deletion of workflow runs or logs.
- Cache management.
- Release asset management.

Additional configuration should only be introduced in response to
demonstrated use cases.

The default behaviour should be useful without configuration.

## Design principles

- Retain artifacts according to relevance, not age.
- Preserve debugging information.
- Prefer retention over deletion when uncertain.
- Require minimal configuration.
- Avoid external infrastructure.
- Automate maintenance.
- Automate releases.
- Solve the problem once, across every repository.
- Make useful things amusing.
- Make amusing things useful.

## How does it work?

Nobody knows.

It's magic.
