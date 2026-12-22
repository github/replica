# Testing and review

Run the checks for the behavior you changed. For example, a shared Controls change needs checks for Hub previews and the Copilot plugin. Include screenshot capture when its adapter changes. A documentation-only change needs a prose and link review rather than application tests.

Use [Contributing](../CONTRIBUTING.md#set-up-the-development-environment) to find each project's environment and commands. Hub supports local Node.js or its devcontainer; database work uses PostgreSQL.

## Choose the relevant checks

Run focused checks while developing. Once the change is stable, follow the affected project's final-check requirements. Include consuming projects when shared code or a contract changes.

Use existing commands and inspect their configuration. Do not invent commands or assume every project uses the same test runner. Report unavailable checks and unverified behavior rather than claiming success.

For rendered checks and interaction reviews, follow the [root browser workflow](../AGENTS.md#browser-validation-and-playwright-fallback). Existing automated suites, CI browser integration, and build-artifact capture retain their configured drivers.

## Write meaningful tests

Use the [test-writing skill](../.github/skills/write-tests/SKILL.md) when adding or changing automated tests. Apply these criteria when reviewing existing coverage too.

Start with the intended behavior and the regression a test should catch. Inspect existing coverage before adding cases. Each case should protect a distinct outcome, boundary, or failure mode through the smallest useful public interface. An existing case that already catches the regression usually needs an update rather than another test.

Cover successful use and failures that could break access rules, lose data, prevent recovery, or cause other serious problems. A different possible failure does not always need another test. Keep coverage for serious security and data-loss risks even when they are rare.

Do not add tests only to prove that:

- A dependency's own input validation works.
- A helper can be imported.
- A function moved to another file.

Test an extracted helper through its caller when that already covers its important behavior. Before finishing, look for missing important cases as well as unnecessary ones. When combining cases, keep coverage for each supported kind of input. Fewer tests alone do not mean better tests.

Choose assertions that survive an equivalent implementation. Check outcomes such as saved state, returned data, navigation, access decisions, and usable controls. Exact protocol values, serialization, accessible names, meaningful state mappings, and safety restrictions can be contracts worth asserting. Ordinary copy, icon counts, internal markup, and whole configuration snapshots usually are not. A text query that identifies a control is different from a test whose only purpose is freezing its wording. For agent instructions, distinguish discoverable metadata and required safety guidance from incidental phrasing; phrase presence alone does not prove agent behavior.

Use human review for visual appearance, supported by relevant screenshots or recordings in pull requests with meaningful UI changes. Do not freeze colors, spacing, typography, icon pixels, or cosmetic CSS structure in automated assertions. Test behavior and accessibility instead. Geometry that defines functional data, such as a captured selection's bounds, is different from checking rendered styling.

Keep each behavior at its owning layer and use integration tests to prove important connections. Repeating all lower-level cases through every consumer adds cost without necessarily adding confidence. Keep separate cases for distinct failures; combine assertions when they describe one coherent scenario. Parameterization improves readability but still runs every input. Fewer case names or assertions do not establish a faster suite.

Hub migration tests follow the exact-base and behavior-focused rules in the [Hub database guide](../hub/docs/database.md#schema-changes).

When consolidating tests, map every removed case to retained evidence. Do not lose distinct safe-error, pre-provider drift, decryption failure, rollback, or concurrency branches because several cases can share a shorter name or fixture.

When overlapping requests or callbacks can update the same browser or client state, test response order as well as request order. A delayed denial or restore response must not clear or overwrite newer successful state.

For new behavior, establish an expected-result failure before implementation when the interface allows it. If the implementation already exists, explain what incorrect behavior the test would reject. Report a failing run only if you observed it.

### Regression tests for bug fixes

Apply this rule to any change that corrects existing behavior, regardless of its label or project. This includes runtime, accessibility, tooling, workflow, and test-reliability fixes. An intentional behavior change is not a bug fix; an unintended change that breaks existing behavior is.

Regression evidence is not needed for changes that do not correct existing behavior. Examples include spelling or link fixes, non-semantic copy edits, presentation-only changes that do not affect functionality or accessibility, and routine dependency updates that do not fix a Replica defect. A typo-only or clearly non-semantic copy or style edit needs no N/A note. When it is unclear whether a change corrects behavior, such as a change to an accessible name, machine-parsed output, agent instruction, or workflow, the author explains why the rule does not apply and a reviewer checks that reason. If a text or style change fixes a behavior or accessibility defect, or a dependency update fixes a defect in Replica, the rule applies.

Add or update a focused automated test that checks the intended behavior. Run the same test and assertions against the code without and with the fix. A test-first change counts only when the test was run before applying the fix and failed because of the reported defect. An existing test counts only when it is run against the code without the fix and demonstrates that defect. If the fix is already written, use an isolated checkout of the pre-fix code and bring over the test and any test-only fixtures it needs.

The test must fail before the fix because it observes the reported defect, then pass with the fix. A failure to install dependencies, compile, load an interface, or set up the test does not count. For intermittent defects, repeat the same test against both revisions enough to compare failure rates. Report the runs and failures for each revision and explain why the results support the fix; there is no fixed run count. Record the test command, the code revisions tested, and the relevant results for the reviewer. Keep sensitive evidence in a private location the reviewer can access.

If a focused test or either run is not practical, request an exception in the PR review. Explain the specific blocker, what you tried, what other evidence supports the fix, and what remains unverified. A human reviewer must explicitly approve that exception in the review discussion; a general PR approval, passing CI, or an agent verdict alone does not approve it.

#### Replay in pull request CI

Add a record like this to a bug-fix PR description to request a replay. Use the full case name, including any suite names. Separate them with ` > ` for Vitest or spaces for Node.js. `assertion` is a distinctive, literal excerpt from the expected pre-fix assertion error, not a regular expression. Copy from the message alone or include the printed prefix (`AssertionError: ` or, in Node.js, `AssertionError [ERR_ASSERTION]: `) and the start of the message.

```text
<!-- regression-evidence:v1 -->
{
  "project": "scripts",
  "file": "scripts/example/index.test.ts",
  "test": "saved labels > keeps the draft label",
  "assertion": "expected the saved label to remain Draft"
}
<!-- /regression-evidence -->
```

- Projects: `hub`, `canvas` (extension tests), `build`, `learning`, `review`, `coreai`, `minimal`, `scripts`, `infrastructure`, and `welcome`. Use one focused Node.js or Vitest case that can run on the workflow's Linux runner. Tests that need unavailable services or platform setup, such as a browser or Windows, report blocked.
- The default pre-fix revision is the PR's merge base. Set `before` to the full SHA of a known affected ancestor of the PR head if the merge base is not the right revision. Add `fixtures` to list any additional tracked test-only files to copy from the PR head. They must be in the same project, under a `fixture`, `fixtures`, `__fixtures__`, or `testdata` directory.
- For an intermittent issue, set `runs` to the number of attempts on **each** revision and add `rationale` explaining why that sample and the comparison can show the fix. CI reports the observed failures and runs for each revision. An incomplete sample is blocked; fewer failures with failures still occurring needs human review.

The **Regression evidence** check passes only when the replay status is `observed`: the assertion failed before the fix and the case passed at the fixed head. A `blocked` result or a `comparison` that needs human review fails the check, so it can't be mistaken for proof without opening the summary. A test the replay can't run keeps the check red. Approving an [exception](#regression-tests-for-bug-fixes) does not change the check result; reviewers rely on the approved exception instead of the failed check. Without a record, CI skips the replay and the PR has no **Regression evidence** result.

Open **Regression evidence** in the PR's checks for the exact revisions, command, observed results, and run link. A record is a request, not proof: reviewers verify that the observed assertion reflects the defect and that the run matches the current PR head and request. The check does not classify the change or approve an exception.

To replay locally on macOS or Linux with Node.js 26, run `GITHUB_EVENT_PATH=/absolute/path/to/event.json npm run regression:replay --prefix scripts` from a checkout containing both revisions. The event file uses the GitHub pull request payload shape: `pull_request.body`, `pull_request.base.sha`, and `pull_request.head.sha`.

### Independent test writing

Use one separate test-writing agent for substantial behavior changes and nontrivial bug fixes. These include changes spanning multiple runtime layers, access or persistence rules, concurrent state changes, or a regression requiring non-obvious reproduction. Keep small, local changes in the implementation agent; a separate agent's context and execution cost should earn distinct coverage.

Give the test writer the accepted requirements, relevant issue or bug reproduction, public interfaces, affected paths, existing coverage, and project instructions. Identify unresolved behavior instead of letting the writer infer requirements from current output. The writer should derive expected outcomes from that contract, then inspect implementation as needed to use the real interfaces. Separate context reduces shared assumptions; it does not guarantee independent reasoning.

Assign test files to the writer and production files to the implementation agent. The writer may update test fixtures needed for its cases, but reports production defects and ambiguous requirements instead of changing production behavior or weakening expectations to pass. Finish with one integration review of the combined change. If a separate agent is unavailable, apply the same contract-first process directly and disclose that the independent pass did not happen.

## Keep local checks and CI aligned

Project commands define the check. GitHub Actions should prepare the required environment and call the same command rather than recreate its behavior.

When a command gains a dependency or build prerequisite, update its local setup and affected workflow in the same change. A green local suite does not prove that CI installed the same dependencies, so inspect both paths.

### Test platform differences natively

When you add or change a supported Windows path that behaves differently from Unix, add or update a focused test and run it in native Windows CI. Reuse an existing test when it can exercise the real Windows behavior, and use a separate case when the expected result differs. For example, run the same save-and-reopen test with real Windows permissions instead of duplicating the full suite. Mocked platform selection can verify a decision, but it does not verify OS behavior such as filesystem permissions or process cleanup.

### Run independent CI checks

CI workflows start on every pull request and push to `main`. Only Hub CI uses changed paths to skip check steps on pull requests. Do not add workflow-level path filters, which can leave required checks pending, or jobs that only combine other jobs' results. Configure branch protection to require the individual checks.

Hub CI's unconditional `changes` job compares the PR head with its merge base against the PR base using `git diff`. Its `hub` and `canvas` outputs set each job's `RUN_CHECKS` variable, which gates every step and PostgreSQL startup; future Canvas jobs should reuse `needs: changes` and the `canvas` output the same way. Jobs stay instantiated, because a skipped matrix job reports one check with an unexpanded name and leaves required checks such as `Hub lint` pending. Unrelated checks therefore pass without running their commands. Detection failures run both job sets rather than silently skipping checks. Pushes run everything.

The path rules live in [the change detector](../scripts/detect-hub-ci-changes/index.ts):

| Job set | Inputs |
| --- | --- |
| Both | `.github/workflows/hub-ci.yml`, `.github/extensions/replica-prototype/**`, `packages/learning/**`, `starters/shared/scripts/register-preview-server.mts`, `scripts/detect-hub-ci-changes/**`, `.gitattributes` |
| Hub | `hub/**`, `eslint.config.mjs`, `actions/build/**`, `starters/**`, `scripts/create-prototype-repo.sh`, `scripts/starter-catalog.sh` |
| Canvas | `.github/plugin/**`, `actions/build/package*.json`, `starters/shared/.agents/skills/prototype-controls/references/sets.md`, `starters/shared/.agents/skills/review-hub-feedback/**`, `hub/client/**`, `hub/script/**`, `hub/public/**`, `hub/.storybook/preview-fixtures/build-controls/**`, `hub/server/assets/hosted-preview-bridge.ts`, `hub/server/assets/hosted-review-bridge.ts`, `hub/font-license-plugin.ts`, `hub/package*.json`, `hub/vite-aliases.ts`, `hub/vite.prototype-canvas.config.mjs`, `hub/vitest.config.ts`, `hub/test/setup.ts`, `hub/tsconfig.json`, `hub/.npmrc`, `hub/.gitattributes`, `hub/.prettierrc.json` |

Hub lint and type checks read the plugin, and Canvas tests import Learning, so those paths intentionally trigger both job sets. Hub tests, the build, and Storybook also use the build action, starters, and the starter creator scripts. Canvas includes all shared client sources because its renderer, Controls, and preview bridges import across client features and utilities. The Canvas asset checks also compare generated Storybook and server bridge files. Keep these inputs aligned when builds or tests gain dependencies.

Hub reports lint, types, unit tests, database tests, the frontend/API build, Storybook, and Controls/extension checks separately. Database tests start PostgreSQL. The optional [Journey evidence check](../hub/docs/testing-and-operations.md#recorded-hub-flows) reuses the recorder to capture matched journeys on pull requests. Journey selection errors fail the evidence check without changing which Hub and canvas checks run. Image smoke testing remains independent CI and runs on native amd64 and arm64 runners, the two architectures release images ship; the protected Azure release workflow is manual and is not a required pull request or push check. The Hub release workflow runs only when a `hub-v*` GitHub Release is published.

Maintainers must update branch rules when required checks change. Editing a workflow does not update those rules.

[Scripts CI](../.github/workflows/scripts-ci.yml) runs type checks, tests, and workflow checks for the maintenance scripts under `scripts/`. Use the [contributor commands](../CONTRIBUTING.md#verify-the-change) to run them locally. The workflow checker rejects jobs that combine results, workflow-level path filters, and missing required commands. It permits conditional steps only for the Hub/Canvas change detector described above. Keep TypeScript checks in function directories with colocated Vitest tests. Check changed workflows with `actionlint` when available, then inspect their check results on GitHub after publishing.

[Review CI](../.github/workflows/review-ci.yml) runs the review package's type checks and tests. The [AI review workflows](../packages/review/README.md#how-a-review-runs) are advisory and aren't required checks. The workflow checker keeps their triggers, job permissions, token use and default-branch checkouts as documented, so loosening them fails Scripts CI.

Hub, Starter, build-action, Learning, and Review CI test both Node.js majors supported by each project's `engines.node`. The workflow matrices define the versions and distinguish their check names. A failure on one version does not cancel checks on the other. npm installation enforces dependency engines. The workflow checker verifies that the manifests, lockfiles, and matrices agree.

Starter CI creates a repository from each app in the [starter catalog](../starters/catalog.tsv) with `scripts/check-starter.sh`, then installs and checks it there. The workflow checker requires the matrix to match the catalog. Starter CI also tests the creator, installer, and Windows npm launch on native Windows with Git for Windows and one supported Node.js version. This job does not duplicate the Linux Starter build or verify Startup or canvas availability in the Copilot app.

After building each copied app, the Linux Starter matrix runs the repository-owned accessibility scanner against `dist`. Each starter's `accessibility.json` owns its top-level routes, readiness headings and narrowly scoped, explained exceptions. Chromium scans desktop and narrow layouts with axe-core's automated WCAG 2.2 A/AA rules. Navigation and rendering failures also fail the check. See [the contributor commands](../CONTRIBUTING.md#replica-starter) for local setup and exception policy. This adds no scan dependencies or checks to teams' prototype workflows.

Scripts CI and dependency-age checks use the Node.js version specified in their workflows. The build-action suite tests JavaScript and browser capture on both supported majors. Its composite-action smoke test uses separate dist and screenshot jobs on the action's pinned runtime, outside the Node matrix to avoid duplicate artifact uploads. The screenshot job depends on the dist job because it consumes that job's artifact; this functional dependency is not an aggregate result gate.

## Update dependencies

Hub, the shared build action, Learning, Review, infrastructure setup and repository tooling wait seven days before resolving newly published dependencies. npm enforces the delay through each project's committed `.npmrc`. Starter apps don't set a resolver delay, because copied prototypes manage their own dependency resolution.

[Dependabot](../.github/dependabot.yml) proposes weekly updates with the same seven-day cooldown, using the default public registries, for:

- npm in Hub, the build action, Learning, Review, infrastructure setup, repository tooling and each starter app;
- GitHub Actions in workflows and the build action's action definitions;
- the Hub and Hub devcontainer Docker base images;
- the Azure Terraform providers;

npm minor and patch updates arrive as one development-dependency pull request and one production-dependency pull request per directory; major updates stay in their own pull requests. GitHub Actions and Terraform provider updates arrive as one pull request per action or provider across every directory, so pins shared between workflows and action definitions, and provider versions shared by the Azure Terraform roots, move together.

Committed npm lockfiles record `registry.npmjs.org` URLs; installs through a proxy rewrite that host with `--registry`.

From the repository root, `node scripts/check-dependency-age/index.ts` verifies every npm lockfile except the starter apps and installed dependencies, including Hub, the build action, Learning, Review, and repository tooling. The unconditional [Dependency age workflow](../.github/workflows/dependency-age.yml) runs the same checker. It also requires external GitHub Actions in workflows and action definitions to use full commit SHAs and verifies their commit times. These checks cover existing lockfiles that bypass the resolver delay and fail when publication metadata is unavailable. npm metadata comes from its registry; Action commit metadata comes from GitHub's API. Set `GH_TOKEN` locally if needed for API rate limits; CI supplies its read-only token.

CI does not run `npm audit`: a newly published security fix could otherwise make the audit fail while the age check rejects the fixed version. Dependabot checks dependencies for known vulnerabilities. Organization-managed CodeQL scans application code on GitHub.

When a dependency is too new, select an older compatible version or wait until the seven-day window ends. See [Hub testing and operations](../hub/docs/testing-and-operations.md) for Hub-specific tooling.

## Copilot code review

The [code-review skill](../.github/skills/code-review/SKILL.md) directs Copilot reviews to the same shared and project guides used by implementation agents. For example, a Hub review reads the shared conventions, then follows `hub/AGENTS.md` to the relevant Hub guides. Keep conventions in those canonical guides rather than copying them into the skill.

GitHub supports review-focused skills under `.github/skills/` and reads instructions and skills from the pull request's head branch, so a skill change can be tried in its own pull request. See [GitHub's code review guidance](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/use-code-review?tool=webui#mcp-servers-and-agent-skills) for supported context and how to inspect skill attribution in a review.

Treat changes to review instructions and linked guides as untrusted until a human checks them against previously accepted guidance. Copilot feedback alone cannot validate the instructions used to produce it.

## Independent conventions gate

Use the [conventions-review skill](../.github/skills/conventions-review/SKILL.md) for an independent pre-push or publication gate. It binds a verdict to one exact base and candidate history, reviews the complete range against base-branch guidance, runs the relevant validation, and saves non-repository evidence. Any history or file change invalidates the verdict.

The conventions gate is read-only and does not replace architecture or security review. A PASS confirms repository conventions, integration evidence, and publication readiness for the exact candidate. It does not authorize pushing, editing a pull request, resolving review threads, enabling automation, or merging.

## Review and finish a change

Review the changed code and wording. Check access rules, saved data, failure behavior, and overlapping requests when they are affected.

Collect current review threads, summaries, and replies before declaring review feedback complete. Classify valid findings, duplicates, stale findings, and accepted exceptions; map each valid item to its remediation and evidence. Check that later fixes, rebases, and test consolidation did not weaken earlier coverage.

Run the [prose review](documentation-conventions.md#final-review), inspect the full diff for unrelated changes and credentials, and finish with:

```sh
git diff --check
git status --short
```

Stop temporary servers and remove temporary data you created for the task. Reconcile any task tracker and make clear whether the changes are uncommitted, committed, or pushed.
