# Branch exclusions

Branch exclusions are stored in `.github/replica.json` under `hub.excludedBranches`. The Hub
settings page updates this list through a pull request. Merge that pull request to apply the
configuration.

## Save the exclusions

1. In Hub, open the repository's **Settings** and choose **Branch exclusions**.
2. Choose **Edit**, add prefixes such as `fix/` and `chore/`, then choose **Create pull request**.
   Hub opens the new pull request on GitHub.
3. Review and merge the pull request. The saved list changes only after it is merged.

The corresponding configuration looks like this:

```json
{
  "version": 1,
  "hub": {
    "excludedBranches": ["fix/", "chore/"]
  }
}
```

When editing the file manually, preserve its other fields and change only `hub.excludedBranches`.

Hub skips new Build imports for matching branches, even if an older workflow still builds them.
It reads the configuration from the default branch and matches case-sensitive, literal prefixes:
`fix/` matches `fix/header` and `fix/team/header`, but not `fix-header`. A missing file or list
excludes nothing. An unreadable or invalid configuration stops import until it is fixed. Existing
successful Builds and registered prototypes stay available. If exclusion stops an unfinished
import, a newer workflow run or attempt can import the same commit once the branch is eligible
again.

To skip compilation, artifact uploads, and screenshots in GitHub Actions, add the
[Replica branch gate](github-actions-builds.md#skip-build-jobs-for-excluded-branches) to each
selected workflow. GitHub still starts the workflow to run the check. Hub can check whether
selected workflow files exist, but cannot verify that they honor exclusions.

## Exclude branch prefixes from workflow runs

For a workflow that runs on every branch, add the saved prefixes to the `push.branches-ignore`
filter. For example, to exclude `fix/` and `chore/`:

```yaml
on:
  push:
    branches-ignore:
      - "fix/**"
      - "chore/**"
```

GitHub's `fix/**` pattern matches both `fix/name` and nested names such as `fix/team/name`. Keep
these patterns in sync with the prefixes in `.github/replica.json`.

If a workflow already uses `push.branches`, GitHub does not allow `branches` and `branches-ignore`
for the same event. Keep the existing allowlist and add negative patterns instead:

```yaml
on:
  push:
    branches:
      - "**"
      - "!fix/**"
      - "!chore/**"
```

GitHub applies branch patterns in order, so put positive patterns before exclusions. Replace `"**"`
with the workflow's existing positive patterns where needed.
Update every selected top-level workflow that can publish a Build; reusable workflows run through
their caller, so the caller's `push` filter controls whether the run starts. Hub imports only
selected `push` runs.

## Verify the workflow

After merging the settings pull request and updating the workflow:

1. Push a test commit to a branch matching an excluded prefix. With the gate, confirm that only
   the check runs. With a native `push` filter, confirm the workflow does not start. In either
   case, confirm Hub does not import a new Build.
2. Push a test commit to a normal prototype branch and confirm the workflow runs and Hub imports
   its Build.

The Hub page cannot perform this check. Native workflow filters must be maintained separately. See
[GitHub's branch-filter syntax](https://docs.github.com/en/actions/writing-workflows/workflow-syntax-for-github-actions#filtering-for-branch-or-tag-events)
and [Build workflow selection](github-actions-builds.md#select-build-workflows).
