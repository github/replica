# Replica review

`@github/replica-review` reviews pull requests in this repository with two AI reviewers and publishes what they find as a [pull request Artifact](https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/adding-artifacts-to-a-pull-request) named AI review. Reviews are advisory: they never comment, approve or block, and they aren't required checks. A person still reviews every pull request.

During the pilot, only pull requests opened by the people in [`pilotAuthors`](src/resolve-pull-request/index.ts) get reviews. The package isn't published to npm, so run it from a Replica checkout with a Node.js version matching `engines.node` in [package.json](package.json).

## What a review shows

Each review is attached to the commit it reviewed, and appears in the pull request's Artifacts tab. While GitHub's pull request Artifacts are in preview, each viewer turns the feature on to see the tab.

The review starts with a summary for people: what was reviewed, the findings worth a look with their priority, file and lines, and minor findings folded away. No finding is dropped, but one is marked when its lines are outside the diff or its file is outside the repository. The review data that follows records every finding, the reviewer version, the guides the reviewers had, model, reasoning effort, time and AI credits, so reviews can be collected and compared later.

## How a review runs

```mermaid
flowchart LR
  A["Pull request opens, gets a push,<br>leaves draft or changes base"] --> B["Request workflow<br>no permissions"]
  B --> C["Resolve<br>reads pull requests"]
  C --> D["Review<br>calls Copilot, reads files"]
  D --> E["Publish<br>no Copilot"]
  E --> F["AI review Artifact"]
```

1. [ai-review-request.yml](../../.github/workflows/ai-review-request.yml) runs on the pull request with no permissions and does nothing else. It exists because no other workflow runs when a pull request leaves draft or changes its base branch. Edits to the title or description skip it, so they don't start a review.
2. When it finishes, [ai-review.yml](../../.github/workflows/ai-review.yml) starts from the default branch. Its resolve job stops for forks, Dependabot and Copilot's coding agent, then finds the open, ready pull request whose head is the requested commit.
3. The review job fetches the pull request's two commits as data and never installs or runs them. Each reviewer gets a copy of the head without symlinks and can only view, search and list files. The job keeps the review and session transcripts as a workflow artifact for 90 days.
4. The publish job can't call Copilot. It removes anything that looks like a credential, checks that the pull request is still open, ready, at the reviewed commit and on the same base branch, and publishes the review.

The workflows use their own short-lived token, so there's no secret to manage. AI credits are billed to the organization. A newer push or base branch change cancels an older run for the same pull request. A run fails only when something goes wrong or a reviewer runs out of time.

The workflow, this package, its reviewers and settings, and the repository's rule guides come from the default branch, so a pull request's edits to them apply only after it merges. Each reviewer gets the AGENTS.md guides at the repository root and in each changed file's folder and its parents as instructions. In the reviewer's copy of the head, those guides and the [guides that set Replica's rules](src/read-instructions/index.ts), such as CONTRIBUTING.md and docs/coding-conventions.md, have the default branch's text. A guide the default branch doesn't have is removed, so a pull request can't add one to its own review. The pull request's edits to these guides still show in the diff. Every other file is the pull request's version, like the code under review. That includes guides that describe how the product works, such as Hub's database and Storybook guides, since a change updates them along with its code. Rules inside those guides are the pull request's version too, and the diff shows any edits to them. The reviewers don't load instructions, MCP servers, extensions, hooks, skills or language servers from the pull request's files.

## Reviewers and settings

| File                                           | What it sets                                                                                                 |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [reviewers/config.json](reviewers/config.json) | Model, reasoning effort, removed system prompt sections, time limit, and the reviewers on the panel          |
| [reviewers/prompt.md](reviewers/prompt.md)     | The review request each reviewer gets, with the change's diff                                                |
| [reviewers/replica/](reviewers/replica/)       | A copy of Replica's code review skill, and an adapter that fits it to a read-only review                     |
| [reviewers/codex/](reviewers/codex/)           | OpenAI Codex's review rubric under the Apache License 2.0, and an adapter that fits it to a read-only review |

The prompt, methods and settings were tuned and measured together. A change to any of them can change what reviews catch, so change them only with a new measurement. Each reviewer's SOURCE.md names the upstream file and commit its method copies.

Every review records its reviewer version: the last commit that changed the reviewers, the source that runs reviews, or the package lock. Tests and the code that picks, presents and publishes reviews don't count. Reviews with different reviewer versions come from different reviewers, so compare them separately. The version ends in `+changes` when the checkout has uncommitted edits to those files, and it needs the checkout's full Git history.

Every review also records the guides the reviewers had: their paths, a SHA-256 hash of their paths and text, and the commit they came from when their folder is the top of a Git checkout. That commit ends in `+changes` when a guide differs from it. Reviews with different guides can differ even when their reviewer versions match.

## Review a change yourself

A local review uses your Copilot access and spends AI credits. It reads `REVIEW_GITHUB_TOKEN`, or the token `gh auth token` prints.

```sh
cd <replica-checkout>/packages/review
npm ci
cd ../..
node packages/review/src/review-pull-request/index.ts --base "$(git merge-base origin/main HEAD)" --head HEAD --output "$(mktemp -d)"
```

The command writes review.md, review.json and a `transcripts/` folder to the output folder, and prints where. Pass `--help` for its other options.

The reviewers get their AGENTS.md and rule guides from the checkout the command runs from, so a branch that changes them is reviewed with its own. To use the default branch's, as the workflow does, pass `--guides` with a checkout of it, such as one made by `git worktree add --detach <folder> origin/main`.

## Test it

[Contributing](../../CONTRIBUTING.md#replica-review) lists the commands. With `REVIEW_GITHUB_TOKEN` set, `npm test` also starts a real Copilot session over a change full of traps. It checks that the reviewers load none of the change's guides, MCP servers, extensions, hooks or language servers, and it spends a few AI credits.
