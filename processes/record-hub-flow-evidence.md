# Record Hub and canvas flow evidence

Hub CI records matching journeys independently. After the full Hub CI workflow completes, a trusted publisher adds successful, exact-head screenshots and videos to eligible pull requests as separate GitHub pull request Artifacts, one per journey. Each is named **`Journey evidence CI - <journey-id>`** so its attachments stay within GitHub's 50-attachment limit. GitHub explains [pull request Artifacts](https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/adding-artifacts-to-a-pull-request). The separate **Journey evidence CI** status reports publication and does not gate the other checks. Artifacts are attached to the PR, not rendered inline in a comment. Fork and Dependabot pull requests are not eligible. Agents should also try to [add the videos inline](#add-journey-videos-inline-best-effort); the Artifacts remain the fallback. For an on-demand recording, use the journey requested and publish only when asked. See [Recorded flows](../hub/docs/testing-and-operations.md#recorded-hub-flows) for prerequisites and limits.

## Automatic PR Artifacts

The publisher starts only after Hub CI completes, so its Artifact may appear later than the other checks. It publishes only when the Journey evidence job and media upload succeeded, an unexpired media bundle exists for that run attempt, and an open same-repository pull request still has the recorded head. It rechecks each pull request before publishing each journey and stops if the pull request closed or its head changed.

The publisher runs trusted code from the repository's default branch. It does not run code from the pull request or execute downloaded media. It validates the run and media files, but does not judge what the screenshots show; reviewers should inspect the Artifact. A failed publication gets a failing **Journey evidence CI** status; it does not cancel or change the result of Hub CI's other checks. Rerunning Hub CI creates a new run attempt and media bundle.

Each pull request Artifact is associated with the exact commit and can be opened from the pull request's Artifacts area. Use the Journey evidence run's Actions artifact as the download fallback when a journey's PR Artifact is missing. Reviewers can still inspect the screenshots and videos there; the publisher does not create an inline comment.

## Select journeys for a pull request

From the repository root, compare the intended PR base and head commits:

```sh
node scripts/detect-hub-ci-changes/index.ts "$BASE_SHA" "$HEAD_SHA" --include-journeys
```

Set both variables to full commit SHAs. If the PR does not exist yet, use the clean commit you intend to publish as its head. Record each selected journey from that commit. Report uncovered paths separately; an empty selection needs no recording, and a selector error is not an empty selection.

## 1. Write the flow

Reuse a registered journey in `hub/test/flows/` or write a `.flow.ts` there for the requested journey. Do not commit an on-demand flow unless asked. For permanent CI coverage, add a matching `.coverage.json` sidecar with the journey ID and root-relative paths that affect it. Use a trailing slash for a directory; paths without one match only that exact file. The selector reads these files from the exact PR head. Changes to a flow or its sidecar select that journey; changes to shared recorder inputs select all registered journeys. Include the production paths the behavior depends on, including shared inputs where they affect the journey.

Call `recordFlow` with a journey ID and title. Drive the real UI, assert the outcome, and call `checkpoint` after each meaningful state. Use `step` to caption the next action. Pass `"top"` as its second argument when the default bottom caption would cover a control. Use `pause` once a state is ready, `click` for mouse actions, and `press` only for deliberate keyboard behavior. Assert outcomes and accessible names, not decorative styling. Do not add arbitrary waits.

By default `recordFlow` starts a disposable local Hub and passes its URL:

```ts
import { it } from "vitest"

import { recordFlow } from "./record-flow"

it("records the requested Hub journey", async () => {
  await recordFlow({ id: "JOURNEY", title: "TITLE" }, async ({ page, url, checkpoint, step, pause, click }) => {
    await page.goto(url)
    const signIn = page.getByRole("button", { name: "Sign in as local developer", exact: true })
    await step("Sign in to Hub")
    await pause()
    await click(signIn)
    // Drive the journey, assert its outcome, then:
    await checkpoint("outcome", "Describe the verified outcome")
  })
})
```

To record the canvas, pass an environment that starts the packaged canvas server against a synthetic prototype page:

```ts
import { withCanvasServer } from "../../script/canvas-browser-harness/index.mjs"

await recordFlow(
  { id: "JOURNEY", title: "TITLE" },
  async ({ page, context, url, checkpoint }) => {
    // Fulfil the canvas's Hub requests with context.route(...), then:
    await page.goto(url)
  },
  (record) =>
    withCanvasServer({ name: "Prototype", prototypeHtml: "<!doctype html>..." }, (fixture) =>
      record({ url: fixture.canvas.url, artifactDirectory: fixture.workspace }),
    ),
)
```

`fixture.dispatched` holds prompts the canvas sends to Copilot. A stand-in session captures them; nothing reaches Copilot. A recording can show the prompt, but not Copilot acting on it. Label any on-screen prompt as recording-only. To show a Pick & polish result, create an improvement notes store from `fixture.context`, `fixture.session` and `fixture.directory`, then report a result labelled as recording-only through its `results` method, as `hub/test/flows/canvas-pick-and-polish.flow.ts` does.

## 2. Record

Use the [database setup](../hub/docs/testing-and-operations.md#parallel-database-tests) with a disposable PostgreSQL server. From `hub/`:

```sh
npm ci --engine-strict
npm ci --prefix ../packages/learning --engine-strict
npm ci --prefix ../actions/build --ignore-scripts --engine-strict
npx --no-install playwright install chromium
npm run test:flows -- test/flows/JOURNEY.flow.ts
```

For Copilot cloud agent sessions that run on GitHub Actions, [Copilot setup steps](../.github/workflows/copilot-setup-steps.yml) installs these dependencies, Chromium and FFmpeg. It also starts a disposable PostgreSQL server on loopback and sets `TEST_DATABASE_URL` to `postgresql://replica:replica@127.0.0.1:5432/postgres`. GitHub runs this setup for agent sessions only after the file is on the default branch. If the agent's shell does not inherit `TEST_DATABASE_URL`, export that URL before running the flow command. Shell inheritance has not been verified.

[Copilot code review setup](../.github/workflows/copilot-code-review.yml) only checks out the repository, so reviews do not need the recording tools.

Record each journey separately. The command prints the evidence directory. Confirm `run.json` and `journey.json` report success and a stable run. A dirty run is useful for iteration, but is not evidence for an exact clean commit.

## 3. Inspect

Open each MP4 and screenshot and check that it shows the requested behavior and outcome. Interactive inspection follows the [browser workflow](../AGENTS.md#browser-validation-and-playwright-fallback). To investigate a failed run, from `hub/`:

```sh
npx --no-install playwright show-trace .local/flow-evidence/RUN/JOURNEY/diagnostics/trace.zip
```

An interrupted or crashed run may lack finalized video and is not successful evidence. Fix the cause and start a new run; earlier evidence is not overwritten.

If CI fails before the page opens, the journey manifest in the diagnostics download identifies the failed setup stage: target startup, browser launch, or browser setup. See the recording step log for details. Raw failure reports stay out of artifacts.

## 4. Publish on-demand evidence

Use only reviewed media from passing journeys. For exact-head evidence, `run.json` must show a finished, stable run, with the before and after commits matching the PR head and both checkouts clean. Set `FLOW_BASE_SHA` and `FLOW_HEAD_SHA` on the recorder command. Check the target head again before publishing; if it moved, use evidence recorded at the new head. Record again only when a requested recording must show the new head; optional inline media can be skipped instead. Include the recorded SHA in the PR text so reviewers can spot stale evidence. Label a dirty run or a different revision as tooling verification, not as evidence for the PR head.

For a small UI change, create an annotated copy of a reviewed PNG with the [`annotateScreenshot` helper](../hub/docs/storybook.md#ui-changes-and-pull-request-evidence). Keep the original unchanged and attach both images when inline evidence is requested. Do not add derived images to the automatic Journey evidence Artifact.

Automatic CI publication uses PR Artifacts as described above. Agents use the routes below to add inline media; they do not retry an automatic publication or replace its status.

### Add journey videos inline (best effort)

CI cannot add videos inline. When an agent opens or updates a PR with selected journeys and can upload GitHub attachments, it should also make the videos playable inline. Use the passing **Journey evidence** media for the current PR head, or a clean on-demand run at that head, and publish with one of the routes below. Before opening a PR, an agent can attach its own clean recording of the exact commit it publishes.

Treat this as optional. If evidence for the current head is missing or failed, the upload is refused, or the host cannot attach media, skip it. Do not re-record only to add inline media, retry repeatedly, or delay the PR. The PR Artifact remains the record. When the head changes, publish the newer recording or leave older inline media labelled with its recorded SHA.

### Describe each journey

When an agent opens or updates a PR with selected journeys, it describes every journey for reviewers, even when inline media is skipped. Write these notes from the PR's diff and intent, then check them against the reviewed recording:

- **Why:** what the journey covers. This stays the same across PRs.
- **What changed in this PR:** what a person using Hub or the canvas sees differently in this journey, in plain words. Do not list file names. Tie each claim to the recorded checkpoint where it is visible. When the PR changes something the recording doesn't show, say so as "Not shown in this recording". When nothing changes for the user in this journey, for example because a shared file selected it or the PR only adds the recording, say "No visible change in this journey". Describe only what this PR changes; do not present existing behavior or a known issue as a fix.
- **Watch for** (optional): where to look in the video.

For each checkpoint that shows a change, add a before and after pair: record the same journey on the commit the PR branched from and show both screenshots side by side. Confirm both screenshots show the same step with comparable data. Skip the pair when the journey or checkpoint is new in this PR, and say why. A pair lets reviewers see the change themselves instead of trusting the description.

To record the base, use a separate clean checkout of the merge base, install dependencies as in [Record](#2-record), and record each journey that shows a change. Fetch the PR base branch first so the merge base is available:

```sh
BASE_SHA="$(git merge-base "origin/$PR_BASE_BRANCH" "$HEAD_SHA")"
git worktree add --detach "$BASE_CHECKOUT" "$BASE_SHA"
cd "$BASE_CHECKOUT/hub"
npm run test:flows -- test/flows/JOURNEY.flow.ts
```

The base recording uses the base commit's own flow. If the PR changed the flow, check that the paired checkpoints still show the same step. Remove the base checkout after publishing.

The GitHub CLI route below builds the notes and pairs from a notes file. On other routes, write the same notes in the PR description next to the media or the **Journey evidence** link, and use the same pairing rules.

### GitHub-hosted Copilot cloud agent

If your host offers an attachment upload tool and inline media is requested, use it for each reviewed PNG and MP4. Put the returned GitHub asset URLs in the PR description you are preparing: use image Markdown with the checkpoint label as alt text, and put each MP4 URL alone in its own paragraph. Use the host's PR publishing tools where supported. Uploading an asset does not put it on the PR; confirm the target PR actually contains every asset URL. If the host can upload but cannot edit the target PR, hand the prepared Markdown and asset URLs to the session or contributor that owns publication. Do not create a second PR to deliver the media. Direct cloud-agent posting to an existing PR is not verified.

### Local or remote Copilot session with a signed-in GitHub CLI

If all selected journeys passed in the **Journey evidence** check for the current PR head, download and extract its media artifact. Inspect the extracted media before an on-demand publication. Use the extracted directory containing `run.json` as `RUN`; you do not need to record the journeys again. Otherwise, use a successful on-demand run.

Write a notes file that [describes each journey](#describe-each-journey) in the run. Name each change's checkpoint by its ID, the name passed to `checkpoint`:

```json
{
  "manage-review-notifications": {
    "why": "Covers reading and managing review notifications from the Inbox.",
    "changes": [
      {
        "checkpoint": "caught-up",
        "text": "Marking the last notification as read clears the sidebar unread dot right away."
      }
    ],
    "notShown": ["The dot also clears when another browser tab marks the notification read."],
    "watch": "The sidebar dot as the last notification is marked read."
  }
}
```

Use `"changes": []` when the journey shows no visible change. Once the PR is open, prepare the run from `hub/`. Add `--before` with each base recording's run directory when a change has a before and after pair:

```sh
npm run flows:prepare-upload -- https://github.com/OWNER/REPOSITORY/pull/NUMBER "$RUN" \
  --notes "$NOTES" --before "$BASE_RUN"
```

Preparation does not upload. It checks access and the evidence, then writes `comment.md` and `upload.json`. It rejects notes that miss a recorded journey or name a checkpoint the journey didn't record. With `--before`, it requires a clean recording of the exact PR head. It reads the PR's current base and head from GitHub, computes their merge base with `git merge-base`, and rejects any base recording of a different commit. Fetch both commits first. It copies the paired base screenshots into the run's `_base` directory and states in the comment when a change has no before screenshot. With a GitHub CLI version supporting `--attach`, post from the run directory so the body's relative image paths match the attachments:

```sh
cd "$RUN"
gh pr comment "$PR_URL" --body-file comment.md \
  --attach ./JOURNEY/media/flow.mp4 \
  --attach ./JOURNEY/media/CHECKPOINT.png
```

Attach every file listed in `upload.json`. Videos are appended as standalone URLs so GitHub renders players. Read back the posted comment, check every attachment, and verify playback. Keep the command's exit status and errors: partial uploads can still create a comment. Retry only failed files; never post the whole bundle again blindly.

### Download fallback

If an on-demand inline attachment cannot be completed, link the matching PR head's **Journey evidence** run, add the [journey notes](#describe-each-journey) beside it, and say why the inline media is missing. Automatic CI uses PR Artifacts and does not create inline comments; its token cannot upload inline comment attachments. Before finishing, confirm the screenshots render and videos play where access permits; report any missing media or unverified playback.

For on-demand publication, use only reviewed synthetic MP4/PNG media. Automatic CI publishes validated media from successful journeys; PR reviewers should inspect it. Never attach traces, logs, copied prompt contents, browser storage, or private issue text. Traces can contain temporary session data even when the visible content is synthetic. Public-repository attachments are publicly accessible.
