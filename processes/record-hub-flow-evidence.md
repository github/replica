# Record Hub and canvas flow evidence

Hub CI's **Journey evidence** check records matching registered journeys on pull requests. Find the downloadable media and separate failure diagnostics in the check's run summary. Follow this process to record a journey locally or publish reviewed media inline when requested. For the check, prerequisites, and limits, see [Recorded flows](../hub/docs/testing-and-operations.md#recorded-hub-flows).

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

## 4. Publish only when requested

Prepare a successful run for the named public PR from `hub/`:

```sh
npm run flows:prepare-upload -- https://github.com/OWNER/REPOSITORY/pull/NUMBER .local/flow-evidence/RUN
```

Preparation does not upload. It checks access and the evidence, then writes `comment.md` and `upload.json`. With a GitHub CLI version supporting `--attach`, post from the run directory so the body's relative image paths match the attachments:

```sh
cd "$RUN"
gh pr comment "$PR_URL" --body-file comment.md \
  --attach ./JOURNEY/media/flow.mp4 \
  --attach ./JOURNEY/media/CHECKPOINT.png
```

Attach every file listed in `upload.json`. Videos are appended as standalone URLs so GitHub renders players. Read back the posted comment, check every attachment, and verify playback. Keep the command's exit status and errors: partial uploads can still create a comment. Retry only failed files; never post the whole bundle again blindly.

Publish only reviewed synthetic MP4/PNG media. Never attach traces, logs, copied prompt contents, browser storage, or private issue text. Traces can contain temporary session data even when the visible content is synthetic. Public-repository attachments are publicly accessible. Label a recording from another commit or with uncommitted changes as tooling verification, not proof of the target PR's head.
