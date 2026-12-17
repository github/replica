# Record Hub and canvas flow evidence

When preparing a pull request, put passing journey screenshots and videos inline so reviewers do not need to download them. Hub CI records matching journeys independently. Its **Journey evidence** check is the download fallback, not an inline publisher. For an on-demand recording, use the journey requested and publish only when asked. See [Recorded flows](../hub/docs/testing-and-operations.md#recorded-hub-flows) for prerequisites and limits.

## Select journeys for a pull request

From the repository root, compare the intended PR base and head commits:

```sh
node scripts/detect-hub-ci-changes/index.ts "$BASE_SHA" "$HEAD_SHA" --include-journeys
```

Set both variables to full commit SHAs. If the PR does not exist yet, use the clean commit you intend to publish as its head. Record each selected journey from that commit. Report uncovered paths separately; an empty selection needs no recording, and a selector error is not an empty selection.

## 1. Write the flow

Reuse a registered journey in `hub/test/flows/` or write a `.flow.ts` there for the requested journey. Do not commit an on-demand flow unless asked. For permanent CI coverage, add a matching `.coverage.json` sidecar with the journey ID and root-relative paths that affect it. Use a trailing slash for a directory; paths without one match only that exact file. The selector reads these files from the exact PR head. Changes to a flow or its sidecar select that journey; changes to shared recorder inputs select all registered journeys. Include the production paths the behavior depends on, including shared inputs where they affect the journey.

Call `recordFlow` with a journey ID and title. Drive the real UI, assert the outcome, and call `checkpoint` after each meaningful state. Use `step` to caption the next action, `pause` once a state is ready, `click` for mouse actions, and `press` only for deliberate keyboard behavior. Assert outcomes and accessible names, not decorative styling. Do not add arbitrary waits.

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

`fixture.dispatched` holds prompts the canvas sends to Copilot. A stand-in session captures them; nothing reaches Copilot. A recording can show the prompt, but not Copilot acting on it. Label any on-screen prompt as recording-only.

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

## 4. Attach inline to the pull request

Use only reviewed media from passing journeys. For PR evidence, `run.json` must show a finished, stable run, with the before and after commits matching the PR head and both checkouts clean. Set `FLOW_BASE_SHA` and `FLOW_HEAD_SHA` on the recorder command. Check the target head again before posting; if it moved, record the new head. Include the recorded SHA in the PR text so reviewers can spot stale evidence. Label a dirty run or a different revision as tooling verification, not as evidence for the PR head.

### GitHub-hosted Copilot cloud agent

If your host offers an attachment upload tool, use it for each reviewed PNG and MP4. Put the returned GitHub asset URLs in the PR description you are preparing: use image Markdown with the checkpoint label as alt text, and put each MP4 URL alone in its own paragraph. Use the host's PR publishing tools where supported. Uploading an asset does not put it on the PR; confirm the target PR actually contains every asset URL. If the host can upload but cannot edit the target PR, hand the prepared Markdown and asset URLs to the session or contributor that owns publication. Do not create a second PR to deliver the media. Direct cloud-agent posting to an existing PR is not verified.

### Local or remote Copilot session with a signed-in GitHub CLI

If all selected journeys passed in the **Journey evidence** check for the current PR head, download and extract its media artifact. Inspect the extracted media before posting it. Use the extracted directory containing `run.json` as `RUN`; you do not need to record the journeys again. Otherwise, use a successful on-demand run.

Once the PR is open, prepare the run from `hub/`:

```sh
npm run flows:prepare-upload -- https://github.com/OWNER/REPOSITORY/pull/NUMBER "$RUN"
```

Preparation does not upload. It checks access and the evidence, then writes `comment.md` and `upload.json`. With a GitHub CLI version supporting `--attach`, post from the run directory so the body's relative image paths match the attachments:

```sh
cd "$RUN"
gh pr comment "$PR_URL" --body-file comment.md \
  --attach ./JOURNEY/media/flow.mp4 \
  --attach ./JOURNEY/media/CHECKPOINT.png
```

Attach every file listed in `upload.json`. Videos are appended as standalone URLs so GitHub renders players. Read back the posted comment, check every attachment, and verify playback. Keep the command's exit status and errors: partial uploads can still create a comment. Retry only failed files; never post the whole bundle again blindly.

### Download fallback

If inline publication cannot be completed, link the matching PR head's **Journey evidence** run and say why the inline media is missing. CI records the media but does not publish an inline comment: the Actions token can post links but cannot upload GitHub attachments. Before finishing, confirm the screenshots render and videos play where access permits; report any missing media or unverified playback.

Publish only reviewed synthetic MP4/PNG media. Never attach traces, logs, copied prompt contents, browser storage, or private issue text. Traces can contain temporary session data even when the visible content is synthetic. Public-repository attachments are publicly accessible.
